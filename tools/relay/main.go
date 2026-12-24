// Local integration fixture based on Indigo cmd/relay/testing/runner.go.
// Use httptest to keep the relay on loopback. The PDS runs independently.
//
// The first line of input is the account's DID document. The relay then
// forwards two commits. With -returns, the account comes back after them on
// the server that the second line of input describes.
//
// With -plc, the relay starts without a server and takes no input. It prints the
// address for crawl requests and for an account's latest commit, follows the
// server called -name when one asks for it, finds accounts in that PLC directory
// and prints each event it forwards.
package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	comatproto "github.com/bluesky-social/indigo/api/atproto"
	"github.com/bluesky-social/indigo/atproto/identity"
	"github.com/bluesky-social/indigo/atproto/syntax"
	"github.com/bluesky-social/indigo/cmd/relay/relay"
	"github.com/bluesky-social/indigo/cmd/relay/stream"
	"github.com/bluesky-social/indigo/cmd/relay/stream/eventmgr"
	"github.com/bluesky-social/indigo/cmd/relay/stream/persist/diskpersist"
	harness "github.com/bluesky-social/indigo/cmd/relay/testing"
	"github.com/bluesky-social/indigo/util/cliutil"
)

func check(err error) {
	if err != nil {
		log.Fatal(err)
	}
}

// Check that an identity's server has this name, then substitute its local
// address.
func relocate(ident *identity.Identity, name, host string) error {
	if ident.PDSEndpoint() != "https://"+name {
		return fmt.Errorf("unexpected server: %s", ident.PDSEndpoint())
	}
	ident.Services["atproto_pds"] = identity.ServiceEndpoint{Type: "AtprotoPersonalDataServer", URL: "http://" + host}
	return nil
}

func parse(doc identity.DIDDocument, did, name, host string) identity.Identity {
	ident := identity.ParseIdentity(&doc)
	if ident.DID.String() != did {
		log.Fatal("unexpected local identity")
	}
	check(relocate(&ident, name, host))
	return ident
}

// A PLC directory whose accounts are all on the server under test.
type directory struct {
	identity.Directory
	name, host string
}

func (d directory) LookupDID(ctx context.Context, did syntax.DID) (*identity.Identity, error) {
	ident, err := d.Directory.LookupDID(ctx, did)
	if err != nil {
		return nil, err
	}
	return ident, relocate(ident, d.name, d.host)
}

// Answer a crawl request with the steps of Indigo's own handler, which only
// takes servers on public addresses.
func crawl(r *relay.Relay, name, host string, req *http.Request) error {
	var body comatproto.SyncRequestCrawl_Input
	if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
		return err
	}
	hostname, noSSL, err := relay.ParseHostname(body.Hostname)
	if err != nil {
		return err
	}
	if noSSL || hostname != name {
		return fmt.Errorf("unexpected host: %s", body.Hostname)
	}
	if err := r.HostChecker.CheckHost(req.Context(), "http://"+host); err != nil {
		return err
	}
	return r.SubscribeToHost(req.Context(), host, true, true)
}

// The newest commit that the relay has, as Indigo's own handler gives it.
func latest(r *relay.Relay, req *http.Request) (*comatproto.SyncGetLatestCommit_Output, error) {
	did, err := syntax.ParseDID(req.URL.Query().Get("did"))
	if err != nil {
		return nil, err
	}
	account, err := r.GetAccount(req.Context(), did)
	if err != nil {
		return nil, err
	}
	repo, err := r.GetAccountRepo(req.Context(), account.UID)
	if err != nil {
		return nil, err
	}
	return &comatproto.SyncGetLatestCommit_Output{Cid: repo.CommitCID, Rev: repo.Rev}, nil
}

func describe(evt *stream.XRPCStreamEvent) string {
	switch {
	case evt.RepoCommit != nil:
		return fmt.Sprintln("commit", evt.RepoCommit.Commit.String(), evt.RepoCommit.Rev)
	case evt.RepoSync != nil:
		return fmt.Sprintln("sync", evt.RepoSync.Rev)
	case evt.RepoIdentity != nil:
		return fmt.Sprintln("identity")
	case evt.RepoAccount != nil:
		return fmt.Sprintln("account", evt.RepoAccount.Active)
	}
	return fmt.Sprintln("unexpected event")
}

func main() {
	ca := flag.String("ca", "", "certificate of an HTTPS server")
	did := flag.String("did", "did:web:repository.test", "the account's DID")
	name := flag.String("name", "repository.test", "the server's public name")
	plc := flag.String("plc", "", "address of a PLC directory")
	returns := flag.Bool("returns", false, "wait for the account to come back")
	flag.Parse()
	port, state := flag.Arg(0), flag.Arg(1)
	ready := make(chan struct{})
	var once sync.Once
	var target atomic.Pointer[url.URL]
	target.Store(&url.URL{Scheme: "http", Host: "127.0.0.1:" + port})
	proxy := &httputil.ReverseProxy{
		Rewrite: func(req *httputil.ProxyRequest) {
			req.SetURL(target.Load())
			req.Out.Host = *name
		},
		ModifyResponse: func(resp *http.Response) error {
			if resp.StatusCode == 101 {
				once.Do(func() { close(ready) })
			}
			return nil
		},
	}
	if *ca != "" {
		cert, err := os.ReadFile(*ca)
		check(err)
		roots := x509.NewCertPool()
		if !roots.AppendCertsFromPEM(cert) {
			log.Fatal("test certificate missing")
		}
		target.Store(&url.URL{Scheme: "https", Host: "127.0.0.1:" + port})
		proxy.Transport = &http.Transport{TLSClientConfig: &tls.Config{
			ServerName: *name, RootCAs: roots, MinVersion: tls.VersionTLS12,
		}}
	}
	// New connections wait here while the account is away.
	var away sync.RWMutex
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		away.RLock()
		away.RUnlock()
		proxy.ServeHTTP(w, req)
	}))
	defer upstream.Close()
	host := "localhost:" + strings.TrimPrefix(upstream.URL, "http://127.0.0.1:")
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	input := json.NewDecoder(os.Stdin)
	known := identity.NewMockDirectory()
	var network identity.Directory = known
	if *plc != "" {
		network = directory{&identity.BaseDirectory{PLCURL: *plc, SkipHandleVerification: true}, *name, host}
	} else {
		var doc identity.DIDDocument
		check(input.Decode(&doc))
		known.Insert(parse(doc, *did, *name, host))
	}
	// The relay keeps an identity until an #identity event clears it.
	dir := identity.NewCacheDirectory(network, 0, 0, time.Minute, time.Minute)
	db, err := cliutil.SetupDatabase("sqlite://:memory:", 40)
	check(err)
	disk, err := diskpersist.NewDiskPersistence(state, "", db, diskpersist.DefaultDiskPersistOptions())
	check(err)
	cfg := relay.DefaultRelayConfig()
	cfg.LenientSyncValidation = false
	cfg.SkipAccountHostCheck = false
	r, err := relay.NewRelay(db, eventmgr.NewEventManager(disk), dir, cfg)
	check(err)
	disk.SetUidSource(r)
	downstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		check(r.HandleSubscribeRepos(w, req, nil, "127.0.0.1"))
	}))
	defer downstream.Close()
	c := harness.NewConsumer("ws" + strings.TrimPrefix(downstream.URL, "http"))
	c.Timeout = 10 * time.Second
	if *plc != "" {
		c.Timeout = time.Minute
	}
	check(c.Connect(ctx, -1))
	defer c.Shutdown()
	for len(r.ListConsumers()) == 0 {
		check(ctx.Err())
		time.Sleep(5 * time.Millisecond)
	}
	if *plc != "" {
		r.HostChecker = &relay.HostClient{Client: http.DefaultClient, UserAgent: cfg.UserAgent}
		routes := http.NewServeMux()
		routes.HandleFunc("POST /xrpc/com.atproto.sync.requestCrawl", func(w http.ResponseWriter, req *http.Request) {
			if err := crawl(r, *name, host, req); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
			}
		})
		routes.HandleFunc("GET /xrpc/com.atproto.sync.getLatestCommit", func(w http.ResponseWriter, req *http.Request) {
			commit, err := latest(r, req)
			if err != nil {
				http.Error(w, err.Error(), http.StatusNotFound)
				return
			}
			check(json.NewEncoder(w).Encode(commit))
		})
		requests := httptest.NewServer(routes)
		defer requests.Close()
		fmt.Println(requests.URL)
	} else {
		check(r.SubscribeToHost(ctx, host, true, true))
	}
	select {
	case <-ctx.Done():
		check(ctx.Err())
	case <-ready:
		fmt.Println("subscribed")
	}
	if *plc != "" {
		for seen := 1; ; seen++ {
			events, err := c.ConsumeEvents(seen)
			check(err)
			fmt.Print(describe(events[seen-1]))
		}
	}
	events, err := c.ConsumeEvents(2)
	check(err)
	seen := describe(events[0]) + describe(events[1])
	if !*returns {
		fmt.Print(seen)
		return
	}
	away.Lock()
	fmt.Print(seen)
	var back struct {
		Port     string               `json:"port"`
		Document identity.DIDDocument `json:"document"`
	}
	check(input.Decode(&back))
	target.Store(&url.URL{Scheme: "http", Host: "127.0.0.1:" + back.Port})
	known.Insert(parse(back.Document, *did, *name, host))
	away.Unlock()
	_, err = c.ConsumeEvents(6)
	// Print what arrived even if something is missing.
	events, _ = c.ConsumeEvents(c.Count())
	for _, evt := range events[2:] {
		fmt.Print(describe(evt))
	}
	check(err)
}

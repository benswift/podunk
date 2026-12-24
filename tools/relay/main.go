// Local integration fixture based on Indigo cmd/relay/testing/runner.go.
// Use httptest to keep the relay on loopback. The PDS runs independently.
//
// The first line of input is the account's DID document. The relay then
// forwards two commits. With -returns, the account comes back after them on
// the server that the second line of input describes.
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

	"github.com/bluesky-social/indigo/atproto/identity"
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

func parse(doc identity.DIDDocument, did, host string) identity.Identity {
	ident := identity.ParseIdentity(&doc)
	if ident.DID.String() != did || ident.PDSEndpoint() != "https://repository.test" {
		log.Fatal("unexpected local identity")
	}
	// Substitute only the transport address in the isolated directory.
	ident.Services["atproto_pds"] = identity.ServiceEndpoint{Type: "AtprotoPersonalDataServer", URL: "http://" + host}
	return ident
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
	returns := flag.Bool("returns", false, "wait for the account to come back")
	flag.Parse()
	port, state := flag.Arg(0), flag.Arg(1)
	ready := make(chan struct{})
	var once sync.Once
	var target atomic.Pointer[url.URL]
	target.Store(&url.URL{Scheme: "http", Host: "127.0.0.1:" + port})
	proxy := &httputil.ReverseProxy{
		Rewrite: func(req *httputil.ProxyRequest) { req.SetURL(target.Load()) },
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
			ServerName: "repository.test", RootCAs: roots, MinVersion: tls.VersionTLS12,
		}}
		proxy.Rewrite = func(req *httputil.ProxyRequest) {
			req.SetURL(target.Load())
			req.Out.Host = "repository.test"
		}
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
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	input := json.NewDecoder(os.Stdin)
	var doc identity.DIDDocument
	check(input.Decode(&doc))
	// The relay keeps an identity until an #identity event clears it.
	network := identity.NewMockDirectory()
	network.Insert(parse(doc, *did, host))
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
	check(c.Connect(ctx, -1))
	defer c.Shutdown()
	for len(r.ListConsumers()) == 0 {
		check(ctx.Err())
		time.Sleep(5 * time.Millisecond)
	}
	check(r.SubscribeToHost(ctx, host, true, true))
	select {
	case <-ctx.Done():
		check(ctx.Err())
	case <-ready:
		fmt.Println("subscribed")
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
	network.Insert(parse(back.Document, *did, host))
	away.Unlock()
	_, err = c.ConsumeEvents(6)
	// Print what arrived even if something is missing.
	events, _ = c.ConsumeEvents(c.Count())
	for _, evt := range events[2:] {
		fmt.Print(describe(evt))
	}
	check(err)
}

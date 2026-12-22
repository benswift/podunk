// Local integration fixture based on Indigo cmd/relay/testing/runner.go.
// Use httptest to keep the relay on loopback. The PDS runs independently.
package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/bluesky-social/indigo/atproto/identity"
	"github.com/bluesky-social/indigo/cmd/relay/relay"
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

func main() {
	port, err := strconv.ParseUint(os.Args[1], 10, 16)
	check(err)
	target, err := url.Parse(fmt.Sprintf("http://127.0.0.1:%d", port))
	check(err)
	ready := make(chan struct{})
	var once sync.Once
	proxy := httputil.NewSingleHostReverseProxy(target)
	if len(os.Args) == 4 {
		cert, err := os.ReadFile(os.Args[3])
		check(err)
		roots := x509.NewCertPool()
		if !roots.AppendCertsFromPEM(cert) {
			log.Fatal("test certificate missing")
		}
		target.Scheme = "https"
		proxy.Transport = &http.Transport{TLSClientConfig: &tls.Config{
			ServerName: "repository.test", RootCAs: roots, MinVersion: tls.VersionTLS12,
		}}
		direct := proxy.Director
		proxy.Director = func(req *http.Request) {
			direct(req)
			req.Host = "repository.test"
		}
	}
	proxy.ModifyResponse = func(resp *http.Response) error {
		if resp.StatusCode == 101 {
			once.Do(func() { close(ready) })
		}
		return nil
	}
	upstream := httptest.NewServer(proxy)
	defer upstream.Close()
	host := "localhost:" + strings.TrimPrefix(upstream.URL, "http://127.0.0.1:")
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	var doc identity.DIDDocument
	check(json.NewDecoder(os.Stdin).Decode(&doc))
	ident := identity.ParseIdentity(&doc)
	if ident.DID.String() != "did:web:repository.test" || ident.PDSEndpoint() != "https://repository.test" {
		log.Fatal("unexpected local identity")
	}
	// Substitute only the transport address in the isolated directory.
	ident.Services["atproto_pds"] = identity.ServiceEndpoint{Type: "AtprotoPersonalDataServer", URL: "http://" + host}
	dir := identity.NewMockDirectory()
	dir.Insert(ident)
	db, err := cliutil.SetupDatabase("sqlite://:memory:", 40)
	check(err)
	disk, err := diskpersist.NewDiskPersistence(os.Args[2], "", db, diskpersist.DefaultDiskPersistOptions())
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
	for _, evt := range events {
		if evt.RepoCommit == nil || evt.RepoCommit.Repo != ident.DID.String() {
			log.Fatal("unexpected event")
		}
		fmt.Println("commit", evt.RepoCommit.Commit.String(), evt.RepoCommit.Rev)
	}
}

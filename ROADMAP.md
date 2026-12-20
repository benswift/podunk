# Roadmap

- [x] 0. Build and run native Cinch on Linux x86_64 with mise.
- [x] 0. Run JSON, in-memory HTTP and SQLite rollback probes.
- [ ] 0. Probe network IO, binary codecs, concurrency, proofs and ARM Linux/macOS.
- [x] 1. Pin fixtures, inventory six categories and distinguish assertion failures from runner errors.
- [ ] 1. Extend differential tests, enforce reasons for inapplicable cases and build isolated HTTP and WebSocket scenarios.
- [x] 2. Validate and render record keys and TIDs.
- [x] 2. Parse and render DIDs, handles and AT identifiers.
- [x] 2. Parse repository paths and strict public AT URIs without fragments.
- [ ] 2. Resolve the NSID fixture conflict recorded in CONFORMANCE.md. Check normalisation and fragment support.
- [x] 3. Parse and generate canonical raw and DAG-CBOR content addresses from supplied bytes.
- [x] 3. Check the upstream data-model cases and compare encoded CBOR and CIDs with TypeScript.
- [ ] 3. Decode canonical CBOR, harden JSON limits, handle CAR files and test general CID syntax.
- [ ] 4. Verify MST roots across mutations and test signed repository exchange in both directions.
- [ ] 5. Add SQLite migrations, blob lifecycle, rollback and restart tests.
- [ ] 6. Generate Lexicon bindings and track XRPC endpoint compatibility.
- [ ] 7. Exercise local account, session, OAuth and write workflows against both servers.
- [ ] 8. Verify identity resolution, subscriptions, relay sync, proxying and migration in isolation.
- [ ] 9. Review secrets, limits, backups, deployment, performance and security.

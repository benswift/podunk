# Conformance

[Official interop fixtures](https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b)

One case per JSON array element or non-comment, non-empty text line. The manifest uses zero-based JSON indices and one-based line numbers. Lexicon catalogues and the MST generator support the tests. Example key heights come from the levels encoded by the upstream generator.

| Component | Total | PASS | FAIL | UNSUPPORTED | INAPPLICABLE | ERROR |
|---|---:|---:|---:|---:|---:|---:|
| crypto | 12 | 0 | 0 | 12 | 0 | 0 |
| data-model | 20 | 20 | 0 | 0 | 0 | 0 |
| firehose | 6 | 0 | 0 | 6 | 0 | 0 |
| lexicon | 63 | 0 | 0 | 63 | 0 | 0 |
| mst | 178 | 178 | 0 | 0 | 0 | 0 |
| syntax | 536 | 380 | 1 | 155 | 0 | 0 |
| Total | 815 | 578 | 1 | 236 | 0 | 0 |

syntax/nsid_syntax_valid.txt line 4 marks a 283-character authority as valid. The [NSID specification](https://atproto.com/specs/nsid) limits it to 253. Cinch rejects it. The pinned TypeScript validator accepts it. The upstream result remains FAIL.

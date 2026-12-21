# Conformance

[Official interop fixtures](https://github.com/bluesky-social/atproto-interop-tests/tree/056e5741bb330757205d6b16db5266fffcae937b)

One case per JSON array element or non-comment, non-empty text line. The manifest uses zero-based JSON indices and one-based line numbers. Lexicon catalogues and the MST generator support the tests. Example key heights come from the levels encoded by the upstream generator.

| Component | Total | PASS | FAIL | UNSUPPORTED | INAPPLICABLE | ERROR |
|---|---:|---:|---:|---:|---:|---:|
| crypto | 12 | 6 | 0 | 6 | 0 | 0 |
| data-model | 20 | 20 | 0 | 0 | 0 | 0 |
| firehose | 6 | 0 | 0 | 6 | 0 | 0 |
| lexicon | 63 | 63 | 0 | 0 | 0 | 0 |
| mst | 178 | 178 | 0 | 0 | 0 | 0 |
| syntax | 536 | 535 | 1 | 0 | 0 | 0 |
| Total | 815 | 802 | 1 | 12 | 0 | 0 |

## Cases requiring review

- FAIL `syntax/nsid_syntax_valid.txt:4`

## Specification discrepancies

NSID valid line 4 has a 283-character authority. The [NSID specification](https://atproto.com/specs/nsid) limits it to 253. The pinned TypeScript validator checks total and label lengths only.
The [MST history comparison](docs/specs/README.md#empty-tree-regression) found different roots in @atproto/repo 0.13.0 after deleting the last key and inserting a lower-layer key. Fresh TypeScript trees agree with Cinch.

## Coverage by fixture

| File | Total | PASS | FAIL | UNSUPPORTED | INAPPLICABLE | ERROR |
|---|---:|---:|---:|---:|---:|---:|
| [crypto/signature-fixtures.json](vendor/interop/crypto/signature-fixtures.json) | 6 | 6 | 0 | 0 | 0 | 0 |
| [crypto/w3c_didkey_K256.json](vendor/interop/crypto/w3c_didkey_K256.json) | 5 | 0 | 0 | 5 | 0 | 0 |
| [crypto/w3c_didkey_P256.json](vendor/interop/crypto/w3c_didkey_P256.json) | 1 | 0 | 0 | 1 | 0 | 0 |
| [data-model/data-model-fixtures.json](vendor/interop/data-model/data-model-fixtures.json) | 3 | 3 | 0 | 0 | 0 | 0 |
| [data-model/data-model-invalid.json](vendor/interop/data-model/data-model-invalid.json) | 12 | 12 | 0 | 0 | 0 | 0 |
| [data-model/data-model-valid.json](vendor/interop/data-model/data-model-valid.json) | 5 | 5 | 0 | 0 | 0 | 0 |
| [firehose/commit-proof-fixtures.json](vendor/interop/firehose/commit-proof-fixtures.json) | 6 | 0 | 0 | 6 | 0 | 0 |
| [lexicon/lexicon-invalid.json](vendor/interop/lexicon/lexicon-invalid.json) | 7 | 7 | 0 | 0 | 0 | 0 |
| [lexicon/lexicon-valid.json](vendor/interop/lexicon/lexicon-valid.json) | 3 | 3 | 0 | 0 | 0 | 0 |
| [lexicon/record-data-invalid.json](vendor/interop/lexicon/record-data-invalid.json) | 50 | 50 | 0 | 0 | 0 | 0 |
| [lexicon/record-data-valid.json](vendor/interop/lexicon/record-data-valid.json) | 3 | 3 | 0 | 0 | 0 | 0 |
| [mst/common_prefix.json](vendor/interop/mst/common_prefix.json) | 13 | 13 | 0 | 0 | 0 | 0 |
| [mst/example_keys.txt](vendor/interop/mst/example_keys.txt) | 156 | 156 | 0 | 0 | 0 | 0 |
| [mst/key_heights.json](vendor/interop/mst/key_heights.json) | 9 | 9 | 0 | 0 | 0 | 0 |
| [syntax/atidentifier_syntax_invalid.txt](vendor/interop/syntax/atidentifier_syntax_invalid.txt) | 22 | 22 | 0 | 0 | 0 | 0 |
| [syntax/atidentifier_syntax_valid.txt](vendor/interop/syntax/atidentifier_syntax_valid.txt) | 11 | 11 | 0 | 0 | 0 | 0 |
| [syntax/aturi_syntax_invalid.txt](vendor/interop/syntax/aturi_syntax_invalid.txt) | 72 | 72 | 0 | 0 | 0 | 0 |
| [syntax/aturi_syntax_valid.txt](vendor/interop/syntax/aturi_syntax_valid.txt) | 23 | 23 | 0 | 0 | 0 | 0 |
| [syntax/cid_syntax_invalid.txt](vendor/interop/syntax/cid_syntax_invalid.txt) | 10 | 10 | 0 | 0 | 0 | 0 |
| [syntax/cid_syntax_valid.txt](vendor/interop/syntax/cid_syntax_valid.txt) | 8 | 8 | 0 | 0 | 0 | 0 |
| [syntax/datetime_parse_invalid.txt](vendor/interop/syntax/datetime_parse_invalid.txt) | 7 | 7 | 0 | 0 | 0 | 0 |
| [syntax/datetime_syntax_invalid.txt](vendor/interop/syntax/datetime_syntax_invalid.txt) | 45 | 45 | 0 | 0 | 0 | 0 |
| [syntax/datetime_syntax_valid.txt](vendor/interop/syntax/datetime_syntax_valid.txt) | 35 | 35 | 0 | 0 | 0 | 0 |
| [syntax/did_syntax_invalid.txt](vendor/interop/syntax/did_syntax_invalid.txt) | 18 | 18 | 0 | 0 | 0 | 0 |
| [syntax/did_syntax_valid.txt](vendor/interop/syntax/did_syntax_valid.txt) | 24 | 24 | 0 | 0 | 0 | 0 |
| [syntax/handle_syntax_invalid.txt](vendor/interop/syntax/handle_syntax_invalid.txt) | 48 | 48 | 0 | 0 | 0 | 0 |
| [syntax/handle_syntax_valid.txt](vendor/interop/syntax/handle_syntax_valid.txt) | 71 | 71 | 0 | 0 | 0 | 0 |
| [syntax/language_parse_invalid.txt](vendor/interop/syntax/language_parse_invalid.txt) | 4 | 4 | 0 | 0 | 0 | 0 |
| [syntax/language_syntax_invalid.txt](vendor/interop/syntax/language_syntax_invalid.txt) | 7 | 7 | 0 | 0 | 0 | 0 |
| [syntax/language_syntax_valid.txt](vendor/interop/syntax/language_syntax_valid.txt) | 18 | 18 | 0 | 0 | 0 | 0 |
| [syntax/nsid_syntax_invalid.txt](vendor/interop/syntax/nsid_syntax_invalid.txt) | 27 | 27 | 0 | 0 | 0 | 0 |
| [syntax/nsid_syntax_valid.txt](vendor/interop/syntax/nsid_syntax_valid.txt) | 25 | 24 | 1 | 0 | 0 | 0 |
| [syntax/recordkey_syntax_invalid.txt](vendor/interop/syntax/recordkey_syntax_invalid.txt) | 11 | 11 | 0 | 0 | 0 | 0 |
| [syntax/recordkey_syntax_valid.txt](vendor/interop/syntax/recordkey_syntax_valid.txt) | 16 | 16 | 0 | 0 | 0 | 0 |
| [syntax/tid_syntax_invalid.txt](vendor/interop/syntax/tid_syntax_invalid.txt) | 9 | 9 | 0 | 0 | 0 | 0 |
| [syntax/tid_syntax_valid.txt](vendor/interop/syntax/tid_syntax_valid.txt) | 4 | 4 | 0 | 0 | 0 | 0 |
| [syntax/uri_syntax_invalid.txt](vendor/interop/syntax/uri_syntax_invalid.txt) | 12 | 12 | 0 | 0 | 0 | 0 |
| [syntax/uri_syntax_valid.txt](vendor/interop/syntax/uri_syntax_valid.txt) | 9 | 9 | 0 | 0 | 0 | 0 |

The totals cover the pinned fixture suite. [Reference comparisons](docs/specs/README.md) and [HTTP scenarios](docs/specs/endpoints.md) run separately.

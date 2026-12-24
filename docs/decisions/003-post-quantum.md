# Sign the complete CAR separately

The [AT Protocol cryptography specification](https://atproto.com/specs/cryptography)
defines P-256 and secp256k1 repository signatures. Keep the P-256 commit
intact so a standard client can import it. Sign the exact bytes of each
complete local CAR, including that commit, with a separate ML-DSA-65 key.
Changing the block order also invalidates this signature.

Use pure [ML-DSA-65](https://csrc.nist.gov/pubs/fips/204/final) with the
ASCII context `cinch-pds/car-v1` (the original project name, kept so that
existing signatures verify) and 32 fresh random bytes per signature.
Cinch's crypto/ml-dsa derives the key from a 32-byte seed. The public key
is a raw 1,952-byte FIPS 204 encoding. Pin it independently of the backup.

The SQLite value in `head_v1.archive` contains a 3,309-byte detached
signature followed by the CAR. The existing 4 MiB limit applies to the
combined value. The conditional update compares the entire previous value.
The server verifies both signatures on load. Only an explicit offline
upgrade can add a signature to an existing classical snapshot.

The standard getRepo response contains just the CAR. The local extension
`GET /local/archive.mldsa65` returns just the signature. If a write lands
between requests, verification can fail. Fetch both again. Keep the latest
trusted revision separately if you need to detect replay of an older,
correctly signed backup.

## Trust boundaries

- Standard clients and relays still authenticate the commit with P-256.
- The offline verifier checks the detached signature against a supplied
  public key. It does not resolve a DID or validate the repository structure.
- The server trusts the account directory. An attacker able to replace the
  key files can replace that local trust anchor. Keep a separate public key
  copy for independent verification.
- Secure mode restricts TLS 1.3 key exchange to X25519MLKEM768. The local
  self-signed certificate uses a separate classical P-256 key. Plain HTTP
  remains available in local mode for loopback tests.
- These tests establish interoperability with OpenSSL 3.5 and the TypeScript
  repository reader. We have no independent security audit of Cinch's
  implementation or assurance of private key erasure from process memory.

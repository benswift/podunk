import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory


class AttestationTests(unittest.TestCase):
    def test_openssl_to_cinch(self) -> None:
        with TemporaryDirectory() as tmp:
            directory = Path(tmp)
            key = directory / "private.pem"
            public = directory / "public"
            msg = directory / "message"
            sig = directory / "signature"

            def openssl(*args: str | Path) -> bytes:
                return subprocess.check_output(["openssl", *args], timeout=10)

            openssl("genpkey", "-algorithm", "ML-DSA-65", "-out", key)
            encoded = openssl("pkey", "-in", key, "-pubout", "-outform", "DER")
            public.write_bytes(encoded[-1952:])
            msg.write_bytes(b"detached signature test")
            for context, status in [("cinch-pds/car-v1", 0), ("other", 1)]:
                openssl(
                    "pkeyutl",
                    "-sign",
                    "-inkey",
                    key,
                    "-rawin",
                    "-in",
                    msg,
                    "-pkeyopt",
                    f"context-string:{context}",
                    "-out",
                    sig,
                )
                result = subprocess.run(
                    [".work/pq", "verify", public, msg, sig], timeout=5, check=False
                )
                self.assertEqual(result.returncode, status)

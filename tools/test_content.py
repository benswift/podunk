import base64
import hashlib
import json
import random
import subprocess
import unittest

from conformance import ROOT


def invoke(kind: str, text: str) -> bytes:
    return subprocess.check_output([".work/syntax", kind, text], timeout=3)


def expected(header: bytes, block: bytes) -> str:
    return "b" + base64.b32encode(
        header + hashlib.sha256(block).digest()
    ).decode().lower().rstrip("=")


class Content(unittest.TestCase):
    def test_reference_blocks(self) -> None:
        for item in json.loads(
            (ROOT / "data-model/data-model-fixtures.json").read_bytes()
        ):
            with self.subTest(cid=item["cid"]):
                encoded = item["cbor_base64"]
                block = base64.b64decode(encoded + "===")
                self.assertEqual(
                    json.loads(invoke("decode", base64.b64encode(block).decode())),
                    item["json"],
                )
                self.assertEqual(expected(bytes([1, 113, 18, 32]), block), item["cid"])
                self.assertEqual(
                    invoke("cbor-id", base64.b64encode(block).decode()),
                    item["cid"].encode(),
                )
                self.assertEqual(
                    invoke("link", item["cid"]), b"valid:" + item["cid"].encode()
                )

    def test_random_binary(self) -> None:
        rng = random.Random(4020)
        for size in (0, 1, 55, 56, 63, 64, 65, 1024, 8192):
            block = rng.randbytes(size)
            for command, codec in [("raw-id", 85), ("cbor-id", 113)]:
                with self.subTest(size=size, codec=codec):
                    cid = expected(bytes([1, codec, 18, 32]), block)
                    self.assertEqual(
                        invoke(command, base64.b64encode(block).decode()), cid.encode()
                    )
                    self.assertEqual(invoke("link", cid), b"valid:" + cid.encode())

    def test_base64_spellings(self) -> None:
        # The data model makes padding optional. A valid Lexicon fixture uses
        # "123", whose last bits are not zero.
        plain = invoke("cbor", '{"b":{"$bytes":"aGk"}}')
        for text in ["aGk=", "aGl", "aGl="]:
            with self.subTest(text=text):
                self.assertEqual(
                    invoke("cbor", json.dumps({"b": {"$bytes": text}})), plain
                )
        self.assertEqual(invoke("model", '{"b":{"$bytes":"123"}}'), b"valid")
        for text in ["a", "=", "aGk==", "aGk=aGk=", "aG-_", "aG k", "aGk\n", "\raGk"]:
            with self.subTest(text=text):
                self.assertEqual(
                    invoke("model", json.dumps({"b": {"$bytes": text}})), b"invalid"
                )

    def test_reject_invalid_links(self) -> None:
        cid = expected(bytes([1, 85, 18, 32]), b"")
        for invalid in [
            cid.upper(),
            cid + "=",
            cid[1:],
            cid[:-1] + "b",
            expected(bytes([1, 112, 18, 32]), b""),
            expected(bytes([0, 85, 18, 32]), b""),
        ]:
            self.assertEqual(invoke("link", invalid), b"invalid")

    def test_malformed_cbor(self) -> None:
        for invalid in [
            "",
            "a0ff",
            "a16161",
            "a161611801",
            "a16161ff",
            "a1616161ff",
            "a2616101616102",
            "a2616201616102",
            "bf616101ff",
            "a10100",
            "a16161fa3f800000",
            "a161611b8000000000000000",
            "a16161d82a4100",
            "a161615bffffffffffffffff",
            "a16161" + "81" * 70 + "00",
        ]:
            with self.subTest(invalid=invalid):
                self.assertEqual(
                    invoke("decode", base64.b64encode(bytes.fromhex(invalid)).decode()),
                    b"invalid",
                )

    def test_signed_edges(self) -> None:
        for n in [-(2**63), 2**63 - 1]:
            text = json.dumps({"n": n})
            self.assertEqual(
                json.loads(invoke("decode", invoke("cbor", text).decode())), {"n": n}
            )
        for n in [-(2**63) - 1, 2**63]:
            self.assertEqual(invoke("model", json.dumps({"n": n})), b"invalid")

    def test_corrupt_archive(self) -> None:
        archive = base64.b64decode(invoke("tree-car", "{}"), validate=True)
        for damaged in [
            archive[:-1],
            archive + b"\x00",
            archive[:-1] + bytes([archive[-1] ^ 1]),
            b"\x80" * 12,
            bytes([archive[0] | 128, 0]) + archive[1:],
            archive[: archive[0] + 1],
        ]:
            with self.subTest(damaged=damaged):
                self.assertEqual(
                    invoke("car-root", base64.b64encode(damaged).decode()), b"invalid"
                )

    def test_tree_requires_more_than_valid_hashes(self) -> None:
        empty = base64.b64decode(invoke("tree-car", "{}"))
        duplicate = empty + empty[empty[0] + 1 :]
        encoded = base64.b64encode(duplicate).decode()
        self.assertEqual(invoke("car-root", encoded), invoke("root", "{}"))
        self.assertEqual(invoke("restore", encoded), b"invalid")

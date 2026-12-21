import json
import random
import subprocess
import unittest

from conformance import ROOT, proof_case


class CoveringProof(unittest.TestCase):
    def test_sparse_edits(self) -> None:
        fixtures = json.loads(
            (ROOT / "firehose/commit-proof-fixtures.json").read_bytes()
        )
        leaf = fixtures[0]["leafValue"]
        keys = [f"app.example.record/{i:04}" for i in range(128)]
        rng = random.Random(4020)
        rng.shuffle(keys)
        for count in (1, 2, 3):
            with self.subTest(count=count):
                before = keys[:100]
                adds = keys[100 : 100 + count]
                dels = keys[: 3 - count]
                after = before[len(dels) :] + adds
                roots = json.loads(
                    subprocess.check_output(
                        ["node", "tools/reference/trees.mjs"],
                        input=json.dumps(
                            [dict.fromkeys(items, leaf) for items in (before, after)]
                        ).encode(),
                        timeout=10,
                    )
                )
                case = {
                    "keys": before,
                    "adds": adds,
                    "dels": dels,
                    "leafValue": leaf,
                    "rootBeforeCommit": roots[0],
                    "rootAfterCommit": roots[1],
                    "blocksInProof": [],
                }
                self.assertEqual(proof_case(case), "PASS")

    def test_reject_empty_or_invalid_keys(self) -> None:
        for keys in ([], ["missing-slash"], [True]):
            request = json.dumps({"index": {}, "keys": keys})
            self.assertEqual(
                subprocess.check_output([".work/syntax", "proof", request], timeout=5),
                b"invalid",
            )

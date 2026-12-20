import unittest

from conformance import ROOT, classify


class Syntax(unittest.TestCase):
    def test_authority_boundary(self) -> None:
        for size in (253, 254):
            authority = ".".join(["a" * 63] * 3 + ["b" * (size - 192)])
            self.assertEqual(len(authority), size)
            for kind, text in [
                ("nsid", authority + ".x"),
                ("path", authority + ".x/self"),
                ("aturi", "at://abc.test/" + authority + ".x/self"),
            ]:
                with self.subTest(kind=kind, size=size):
                    self.assertEqual(classify(kind, text, size <= 253), "PASS")

    def test_spec_discrepancy(self) -> None:
        path = ROOT / "syntax/nsid_syntax_valid.txt"
        value = path.read_text().splitlines()[3]
        self.assertEqual(len(value.rsplit(".", 1)[0]), 283)
        self.assertEqual(classify("nsid", value, False), "PASS")

    def test_empty_inputs(self) -> None:
        for kind in (
            "recordkey",
            "tid",
            "handle",
            "did",
            "atidentifier",
            "nsid",
            "path",
            "aturi",
        ):
            with self.subTest(kind=kind):
                self.assertEqual(classify(kind, "", False), "PASS")

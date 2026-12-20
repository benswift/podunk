import unittest
from subprocess import CompletedProcess
from unittest.mock import patch

from conformance import SUPPORTED, classify


class Runner(unittest.TestCase):
    def test_unsupported(self) -> None:
        self.assertEqual(classify("unknown", "x", True), "UNSUPPORTED")

    def test_outcomes(self) -> None:
        with (
            patch("conformance.SUPPORTED", SUPPORTED | {"test"}),
            patch("conformance.subprocess.run") as run,
        ):
            for code, response, state in [
                (0, b"valid:x", "PASS"),
                (0, b"invalid", "FAIL"),
                (0, b"", "ERROR"),
                (-11, b"invalid", "ERROR"),
            ]:
                run.return_value = CompletedProcess([], code, response, b"")
                self.assertEqual(classify("test", "x", True), state)

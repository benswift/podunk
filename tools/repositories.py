import json
import subprocess
from typing import Any


def verify(
    archive: dict[str, Any], key: dict[str, Any], owner: str, valid: bool
) -> None:
    result = subprocess.run(
        [
            ".work/verify",
            "repo",
            owner,
            key["algorithm"],
            key["key"],
            key["multibase"],
            archive["car"],
        ],
        capture_output=True,
        check=False,
        timeout=5,
    )
    if result.returncode != (0 if valid else 1) or result.stderr:
        raise SystemExit(
            f"repo {key['algorithm']} ({len(archive['records'])} records) expected valid={valid}, exit {result.returncode}: {result.stderr!r}"
        )
    if valid:
        expected = {name: archive[name] for name in ("did", "root", "rev", "records")}
        if json.loads(result.stdout) != expected:
            raise SystemExit("signed repository did not round-trip")
    elif result.stdout:
        raise SystemExit("rejected archive exposed a snapshot")


examples = json.loads(
    subprocess.check_output(["node", "tools/reference/repo.mjs"], timeout=20)
)
for example in examples:
    verify(example, example, example["did"], True)
    verify(example, example, "did:web:other.test", False)
    alternate = next(
        other for other in examples if other["algorithm"] != example["algorithm"]
    )
    verify(example, alternate, example["did"], False)
print(
    len(examples),
    "signed repositories imported with wrong-owner and wrong-key rejection checks",
)

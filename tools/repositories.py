import base64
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


def sections(car: bytes) -> list[bytes]:
    """Split a CAR into length-prefixed sections, header first."""
    found, pos = [], 0
    while pos < len(car):
        start, size, shift = pos, 0, 0
        while True:
            byte = car[pos]
            pos += 1
            size |= (byte & 127) << shift
            shift += 7
            if byte < 128:
                break
        pos += size
        found.append(car[start:pos])
    assert pos == len(car)
    return found


def with_block(archive: dict[str, Any], section: bytes) -> dict[str, Any]:
    car = base64.b64decode(archive["car"]) + section
    return archive | {"car": base64.b64encode(car).decode()}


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
    blocks = sections(base64.b64decode(example["car"]))[1:]
    records = [block for block in blocks if b"dtext" in block]
    others = [block for block in blocks if b"dtext" not in block]
    assert len(records) == len(example["records"]) and len(others) >= 2
    # A repeated record is redundant. A repeated commit or tree node is not
    # part of any record path, and neither is a block from another repository.
    for block in records:
        verify(with_block(example, block), example, example["did"], True)
    for block in others:
        verify(with_block(example, block), example, example["did"], False)
    foreign = sections(base64.b64decode(alternate["car"]))[1]
    verify(with_block(example, foreign), example, example["did"], False)
print("Repeated records accepted. Repeated nodes and unrelated blocks rejected")
print(
    len(examples),
    "signed repositories imported with wrong-owner and wrong-key rejection checks",
)

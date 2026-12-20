import json
import random
import string
import subprocess
import sys

from conformance import classify

rng = random.Random(4020)
cases: list[tuple[str, str]] = []
for kind, alphabet, sizes in [
    ("recordkey", string.ascii_letters + string.digits + ".-_:~", [1, 2, 3, 511, 512]),
    ("tid", "234567" + string.ascii_lowercase, [13]),
]:
    for _ in range(40):
        text = "".join(rng.choices(alphabet, k=rng.choice(sizes)))
        if kind == "tid":
            text = rng.choice(alphabet[:16]) + text[1:]
        if text in {".", ".."}:
            continue
        pos = rng.randrange(len(text))
        cases.extend(
            [(kind, text), (kind, text[:pos] + rng.choice("/?# é\n") + text[pos + 1 :])]
        )

for _ in range(40):
    label = "".join(rng.choices(string.ascii_letters, k=rng.randint(1, 63)))
    for kind, text in [
        ("did", "did:web:" + label),
        ("handle", label + ".test"),
        ("nsid", "org." + label + ".record"),
        ("path", "org." + label + ".record/self"),
        ("aturi", "at://example.com/org." + label + ".record/self"),
        ("atidentifier", rng.choice([label + ".test", "did:web:" + label])),
    ]:
        cases.extend([(kind, text), (kind, text + "/")])

for i in range(1, 29):
    for kind, text in [
        ("datetime", f"2024-02-{i:02}T12:34:56." + ("9" * i) + "Z"),
        ("language", f"en-GB-x-test-{i}"),
        ("uri", f"https://example.test/{i}?q=ok"),
    ]:
        cases.extend([(kind, text), (kind, text + " ")])

expected = [i % 2 == 0 for i in range(len(cases))]
if sys.argv[1] == "differential":
    expected = json.loads(
        subprocess.check_output(
            ["node", "tools/reference/syntax.mjs"], input=json.dumps(cases).encode()
        )
    )
for (kind, text), valid in zip(cases, expected, strict=True):
    status = classify(kind, text, valid)
    if status != "PASS":
        raise SystemExit(f"{status} {kind} {text!r}, expected valid={valid}")
print(len(cases), sys.argv[1], "checks passed")

if sys.argv[1] == "differential":
    values = [
        {
            "z": i,
            "aa": [i, -1 - i, None, True, False],
            "é": {"a": "🚲" * rng.randint(0, 80)},
            "a": "x" * rng.randint(0, 512),
        }
        for i in (0, 1, 23, 24, 255, 256, 65535, 65536, 2**32 - 1, 2**32, 2**53 - 2)
    ]
    values += [
        {
            "z": [rng.randint(-1000000, 1000000) for _ in range(n)],
            "a": {},
            "ab": ["abc"],
        }
        for n in range(30)
    ]
    reference = json.loads(
        subprocess.check_output(
            ["node", "tools/reference/blocks.mjs"], input=json.dumps(values).encode()
        )
    )
    for value, (block, cid) in zip(values, reference, strict=True):
        for doc in (value, dict(reversed(value.items()))):
            encoded = subprocess.check_output(
                [".work/syntax", "cbor", json.dumps(doc, ensure_ascii=False)], timeout=3
            ).decode()
            decoded = json.loads(
                subprocess.check_output([".work/syntax", "decode", block], timeout=3)
            )
            if decoded != doc:
                raise SystemExit(f"decode mismatch for {doc!r}")
            actual = subprocess.check_output(
                [".work/syntax", "cbor-id", encoded], timeout=3
            ).decode()
            if (encoded, actual) != (block, cid):
                raise SystemExit(f"block or CID mismatch for {doc!r}")
    print(len(values) * 2, "CBOR and CID comparisons passed")

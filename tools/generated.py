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

expected = [i % 2 == 0 for i in range(len(cases))]
if sys.argv[1] == "differential":
    expected = json.loads(
        subprocess.check_output(
            ["node", "tools/reference.mjs"], input=json.dumps(cases).encode()
        )
    )
for (kind, text), valid in zip(cases, expected, strict=True):
    status = classify(kind, text, valid)
    if status != "PASS":
        raise SystemExit(f"{status} {kind} {text!r}, expected valid={valid}")
print(len(cases), sys.argv[1], "checks passed")

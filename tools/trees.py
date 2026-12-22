import json
import random
import subprocess

from conformance import ROOT

proofs = json.loads((ROOT / "firehose/commit-proof-fixtures.json").read_bytes())
maps: list[dict[str, str]] = []
expected_roots: list[str | None] = []


def add(records: dict[str, str], root: str | None = None) -> None:
    maps.append(records.copy())
    expected_roots.append(root)


for case in proofs:
    records = dict.fromkeys(case["keys"], case["leafValue"])
    add(records, case["rootBeforeCommit"])
    for deleted in case["dels"]:
        del records[deleted]
    records.update(dict.fromkeys(case["adds"], case["leafValue"]))
    add(records, case["rootAfterCommit"])

# Known maps from TestInteropKnownMaps in Indigo and the TypeScript MST suite.
for suffixes in (
    [],
    ["3jqfcqzm3fo2j"],
    ["3jqfcqzm3fx2j"],
    [
        "3jqfcqzm3fp2j",
        "3jqfcqzm3fr2j",
        "3jqfcqzm3fs2j",
        "3jqfcqzm3ft2j",
        "3jqfcqzm4fc2j",
    ],
):
    add({"com.example.record/" + key: proofs[0]["leafValue"] for key in suffixes})

rng = random.Random(4020)
cids = [case["rootBeforeCommit"] for case in proofs]
for n in [1, 2, 5, 25, 100]:
    entries = [(f"app.example.record/{i}", rng.choice(cids)) for i in range(n)]
    add(dict(entries))
    rng.shuffle(entries)
    add(dict(entries))

roots = json.loads(
    subprocess.check_output(
        ["node", "tools/reference/trees.mjs"],
        input=json.dumps(maps).encode(),
        timeout=30,
    )
)
for records, root, official in zip(maps, roots, expected_roots, strict=True):
    if official is not None and official != root:
        raise SystemExit(f"Upstream mismatch {root} != {official}")
    for order in (records, dict(reversed(records.items()))):
        actual = subprocess.check_output(
            [".work/syntax", "root", json.dumps(order)], timeout=5
        ).decode()
        if actual != root:
            raise SystemExit(f"{order}: {actual} != {root}")
print(len(maps) * 2, "MST root comparisons passed")

archives = [
    subprocess.check_output(
        [".work/syntax", "tree-car", json.dumps(records)], timeout=5
    ).decode()
    for records in maps
]
reference_archives = json.loads(
    subprocess.check_output(
        ["node", "tools/reference/archive.mjs"],
        input=json.dumps(list(zip(maps, archives, strict=True))).encode(),
        timeout=30,
    )
)
for records, root, archive, other in zip(
    maps, roots, archives, reference_archives, strict=True
):
    for payload in (archive, other):
        recovered = json.loads(
            subprocess.check_output([".work/syntax", "restore", payload], timeout=5)
        )
        if records != recovered:
            raise SystemExit(f"record mismatch after restoring {root}")
        restored = subprocess.check_output(
            [".work/syntax", "car-root", payload], timeout=5
        ).decode()
        if restored != root:
            raise SystemExit(f"CAR root {restored} != {root}")
print(len(maps), "CAR block sets and bidirectional tree traversals passed")

keys = [f"app.example.record/{n}" for n in range(20)]
rng.shuffle(keys)
inserts = [["add", key, cids[0]] for key in keys]
updates = [["update", key, cids[1]] for key in keys]
deletes = [["delete", key] for key in reversed(keys)]
edits = inserts + updates + deletes + inserts[::-1] + deletes[::-1]
payload = json.dumps(edits)
expected = json.loads(
    subprocess.check_output(
        ["node", "tools/reference/history.mjs"], input=payload.encode(), timeout=30
    )
)
actual = json.loads(
    subprocess.check_output(
        [".work/syntax", "history", json.dumps({"edits": edits})], timeout=30
    )
)
assert len(actual) == len(edits)
indigo = json.loads(
    subprocess.check_output(
        [".work/indigo-history"], input=payload.encode(), timeout=30
    )
)
assert actual == indigo
print(len(indigo), "incremental Indigo root comparisons passed")
states: list[dict[str, str]] = []
state: dict[str, str] = {}
for action, name, *values in edits:
    if action == "delete":
        del state[name]
    else:
        state[name] = values[0]
    states.append(state.copy())
canonical = json.loads(
    subprocess.check_output(
        ["node", "tools/reference/trees.mjs"],
        input=json.dumps(states).encode(),
        timeout=30,
    )
)
assert actual == canonical
assert actual[19] == actual[79] and actual[59] == actual[99]
assert actual[60:79] == actual[80:99][::-1]
for invalid in [[updates[0]], [deletes[0]], [inserts[0]] * 2, [["delete", "bad"]]]:
    assert (
        subprocess.check_output(
            [".work/syntax", "history", json.dumps({"edits": invalid})], timeout=5
        )
        == b"invalid"
    )
print(len(actual), "fresh-tree comparisons and mutation preconditions passed")

differences = [
    i
    for i, (root, reference) in enumerate(zip(actual, expected, strict=True))
    if root != reference
]
# Edit 59 empties the tree. The bug in docs/specs/README.md then affects every
# root until edit 79 completes the full tree. Anything else is a regression.
if differences != list(range(60, 79)):
    raise SystemExit(f"FAIL unexpected @atproto/repo differences at {differences}")
print(
    f"Known @atproto/repo 0.13.0 discrepancy at edits {differences[0]} to {differences[-1]}. Fresh TypeScript and Indigo trees agree with Cinch."
)

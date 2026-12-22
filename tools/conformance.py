import base64
import json
import subprocess
from collections import Counter
from pathlib import Path

ROOT = Path("vendor/interop")
SUPPORTED = {
    "recordkey",
    "tid",
    "did",
    "handle",
    "nsid",
    "atidentifier",
    "datetime",
    "cid",
    "language",
    "uri",
    "aturi",
    "path",
    "model",
}
STATES = ["PASS", "FAIL", "UNSUPPORTED", "INAPPLICABLE", "ERROR"]


def proof_case(item: dict) -> str:
    index = dict.fromkeys(item["keys"], item["leafValue"])
    try:
        before = subprocess.check_output(
            [".work/syntax", "root", json.dumps(index)], timeout=5, text=True
        )
        if before != item["rootBeforeCommit"]:
            return "FAIL"
        index.update(dict.fromkeys(item["adds"], item["leafValue"]))
        for deleted in item["dels"]:
            del index[deleted]
        request = {"index": index, "keys": item["adds"] + item["dels"]}
        archive = subprocess.check_output(
            [".work/syntax", "proof", json.dumps(request)], timeout=5, text=True
        )
        result = subprocess.check_output(
            ["node", "tools/reference/proof.mjs"],
            input=json.dumps({"fixture": item, "archive": archive}),
            text=True,
            timeout=10,
        )
    except (OSError, ValueError, subprocess.SubprocessError):
        return "ERROR"
    return result if result in ("PASS", "FAIL") else "ERROR"


def didkey_case(item: dict[str, str], curve: str) -> str:
    try:
        point = subprocess.check_output(
            ["node", "tools/reference/didkey.mjs"],
            input=json.dumps(item),
            text=True,
            timeout=3,
        )
        result = subprocess.run(
            [".work/verify", "didkey", curve, item["publicDidKey"], point],
            check=False,
            timeout=3,
            capture_output=True,
        )
    except (ValueError, OSError, subprocess.SubprocessError):
        return "ERROR"
    if result.returncode not in (0, 1) or result.stdout or result.stderr:
        return "ERROR"
    return "PASS" if result.returncode == 0 else "FAIL"


def verify_signature(item: dict[str, str | bool]) -> str:
    args = [
        str(item[key])
        for key in (
            "algorithm",
            "publicKeyDid",
            "publicKeyMultibase",
            "messageBase64",
            "signatureBase64",
        )
    ]
    try:
        result = subprocess.run(
            [".work/verify", *args], timeout=3, check=False, capture_output=True
        )
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return "ERROR"
    if result.returncode not in (0, 1) or result.stderr or result.stdout:
        return "ERROR"
    return "PASS" if (result.returncode == 0) is item["validSignature"] else "FAIL"


def check_number(operation: str, args: list[str], expected: int) -> str:
    try:
        result = subprocess.check_output([".work/syntax", operation, *args], timeout=3)
    except (ValueError, OSError, subprocess.SubprocessError):
        return "ERROR"
    if not result.isdigit():
        return "ERROR"
    return "PASS" if result == str(expected).encode() else "FAIL"


def example_height(line: str) -> str:
    name, _ = line.split("/")
    return check_number("height", [line], int(name[1:]))


def check_block(item: dict[str, object]) -> str:
    text = json.dumps(item["json"], ensure_ascii=False)
    expected = str(item["cbor_base64"])
    try:
        encoded = subprocess.check_output([".work/syntax", "cbor", text], timeout=3)
        actual = base64.b64decode(encoded, validate=True)
        if actual != base64.b64decode(
            expected + "=" * (-len(expected) % 4), validate=True
        ):
            return "FAIL"
        decoded = subprocess.check_output(
            [".work/syntax", "decode", encoded.decode("ascii")], timeout=3
        )
        if decoded == b"invalid" or json.loads(decoded) != item["json"]:
            return "FAIL"
        cid = subprocess.check_output(
            [".work/syntax", "cbor-id", encoded.decode("ascii")], timeout=3
        )
    except (OSError, ValueError, subprocess.SubprocessError):
        return "ERROR"
    return "PASS" if cid == str(item["cid"]).encode() else "FAIL"


def classify(kind: str, value: str, valid: bool) -> str:
    if kind not in SUPPORTED:
        return "UNSUPPORTED"
    try:
        result = subprocess.run(
            [".work/syntax", kind, value], check=False, capture_output=True, timeout=3
        )
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return "ERROR"
    if (
        result.returncode
        or result.stderr
        or result.stdout
        not in (b"invalid", b"valid" if kind == "model" else b"valid:" + value.encode())
    ):
        return "ERROR"
    return "PASS" if result.stdout.startswith(b"valid") == valid else "FAIL"


def lexicon_case(item: dict, catalog: dict, expected: bool) -> str:
    request = item if "lexicon" in item else {**item, "catalog": catalog}
    try:
        result = subprocess.run(
            [".work/lex", json.dumps(request, ensure_ascii=False)],
            check=False,
            capture_output=True,
            timeout=5,
        )
    except (OSError, subprocess.TimeoutExpired):
        return "ERROR"
    if result.returncode not in (0, 1) or result.stdout or result.stderr:
        return "ERROR"
    return "PASS" if (result.returncode == 0) == expected else "FAIL"


# The report still counts these as FAIL. Any other failure, or one of these
# starting to pass, makes the run fail.
KNOWN_DISCREPANCIES = {"syntax/nsid_syntax_valid.txt:4"}


def inventory() -> dict[str, dict[int, str]]:
    schemas = [
        json.loads(path.read_bytes())
        for path in sorted((ROOT / "lexicon/catalog").glob("*.json"))
    ]
    catalog = {schema["id"]: schema for schema in schemas}
    if len(catalog) != len(schemas):
        raise ValueError("Duplicate Lexicon ID")
    files = {}
    for path in sorted(ROOT.rglob("*")):
        name = path.relative_to(ROOT).as_posix()
        if path.is_dir() or name in {
            ".gitignore",
            "README.md",
            "LICENSE-CC0",
            "mst/gen_keys.py",
        }:
            continue
        if name.startswith("lexicon/catalog/"):
            assert isinstance(json.loads(path.read_bytes()), dict)
            continue
        if path.suffix == ".json":
            data = json.loads(path.read_bytes())
            assert isinstance(data, list)
            cases = dict.fromkeys(range(len(data)), "UNSUPPORTED")
            if name == "firehose/commit-proof-fixtures.json":
                cases = {i: proof_case(item) for i, item in enumerate(data)}
            if name.startswith("lexicon/"):
                cases = {
                    i: lexicon_case(item, catalog, name.endswith("-valid.json"))
                    for i, item in enumerate(data)
                }
            if name in ("crypto/w3c_didkey_K256.json", "crypto/w3c_didkey_P256.json"):
                curve = Path(name).stem.split("_")[-1]
                cases = {i: didkey_case(item, curve) for i, item in enumerate(data)}
            if name == "crypto/signature-fixtures.json":
                cases = {i: verify_signature(item) for i, item in enumerate(data)}
            if name == "mst/key_heights.json":
                cases = {
                    i: check_number("height", [item["key"]], item["height"])
                    for i, item in enumerate(data)
                }
            if name == "mst/common_prefix.json":
                cases = {
                    i: check_number(
                        "prefix",
                        [
                            base64.b64encode(item[key].encode()).decode()
                            for key in ("left", "right")
                        ],
                        item["len"],
                    )
                    for i, item in enumerate(data)
                }
            if name == "data-model/data-model-fixtures.json":
                cases = {i: check_block(item) for i, item in enumerate(data)}
            if name in {
                "data-model/data-model-valid.json",
                "data-model/data-model-invalid.json",
            }:
                cases = {
                    i: classify(
                        "model",
                        json.dumps(item["json"], ensure_ascii=False),
                        name.endswith("-valid.json"),
                    )
                    for i, item in enumerate(data)
                }
        elif path.suffix == ".txt":
            kind = path.stem.split("_")[0]
            cases = {
                i: example_height(line)
                if name == "mst/example_keys.txt"
                else classify(kind, line, path.stem.endswith("_valid"))
                for i, line in enumerate(path.read_text().split("\n"), 1)
                if line and not line.startswith("#")
            }
        else:
            raise ValueError(name)
        files[name] = cases
    return files


def report() -> int:
    files = inventory()
    revision = Path("vendor/REVISION").read_text().strip()
    rows = [
        "# Conformance",
        "",
        f"[Official interop fixtures](https://github.com/bluesky-social/atproto-interop-tests/tree/{revision})",
        "",
        "One case per JSON array element or non-comment, non-empty text line. The manifest uses zero-based JSON indices and one-based line numbers. Lexicon catalogues and the MST generator support the tests. Example key heights come from the levels encoded by the upstream generator.",
        "",
        "| Component | Total | " + " | ".join(STATES) + " |",
        "|---|" + "---:|" * 6,
    ]
    for component in sorted({name.split("/")[0] for name in files}) + ["Total"]:
        counts = Counter(
            status
            for name, cases in files.items()
            if component == "Total" or name.startswith(component + "/")
            for status in cases.values()
        )
        rows.append(
            f"| {component} | {counts.total()} | "
            + " | ".join(str(counts[s]) for s in STATES)
            + " |"
        )
    print(rows[-1])
    reasons: dict[str, str] = {}
    issues = []
    for name, cases in files.items():
        for position, status in cases.items():
            case_id = f"{name}:{position}"
            if status not in STATES:
                raise ValueError(f"Unknown status at {case_id}")
            if status == "INAPPLICABLE" and not reasons.get(case_id, "").strip():
                raise ValueError(f"Missing reason for {case_id}")
            if status in {"FAIL", "ERROR", "INAPPLICABLE"}:
                issues.append(
                    f"- {status} `{case_id}` {reasons.get(case_id, '')}".rstrip()
                )
    if issues:
        rows += ["", "## Cases requiring review", "", *issues]
    discrepancies = []
    nsids = (ROOT / "syntax/nsid_syntax_valid.txt").read_text().splitlines()
    for line in files.get("syntax/nsid_syntax_valid.txt", {}):
        value = nsids[line - 1]
        authority = value.rsplit(".", 1)[0]
        if len(authority) > 253:
            discrepancies.append(
                f"NSID valid line {line} has a {len(authority)}-character authority. The [NSID specification](https://atproto.com/specs/nsid) limits it to 253. The pinned TypeScript validator checks total and label lengths only."
            )
    discrepancies.append(
        "The [MST history comparison](docs/specs/README.md#empty-tree-regression) found different roots in @atproto/repo 0.13.0 after deleting the last key and inserting a lower-layer key. Fresh TypeScript trees agree with Cinch."
    )
    if discrepancies:
        rows += ["", "## Specification discrepancies", "", *discrepancies]
    rows += [
        "",
        "## Coverage by fixture",
        "",
        "| File | Total | " + " | ".join(STATES) + " |",
        "|---|" + "---:|" * 6,
    ]
    for name, cases in files.items():
        summary = Counter(cases.values())
        rows.append(
            f"| [{name}](vendor/interop/{name}) | {len(cases)} | "
            + " | ".join(str(summary[s]) for s in STATES)
            + " |"
        )
    rows += [
        "",
        "The totals cover the pinned fixture suite. [Reference comparisons](docs/specs/README.md) and [HTTP scenarios](docs/specs/endpoints.md) run separately.",
        "",
    ]
    Path("CONFORMANCE.md").write_text("\n".join(rows))
    manifest = {
        "source": "bluesky-social/atproto-interop-tests",
        "revision": revision,
        "totals": {s: counts[s] for s in STATES},
        "files": files,
        "inapplicable_reasons": reasons,
        "discrepancies": discrepancies,
    }
    Path("conformance.json").write_text(json.dumps(manifest, indent=2) + "\n")
    unexpected = {
        f"{name}:{position}"
        for name, cases in files.items()
        for position, status in cases.items()
        if status in {"FAIL", "ERROR"}
    } ^ KNOWN_DISCREPANCIES
    for case_id in sorted(KNOWN_DISCREPANCIES - unexpected):
        print("Known specification discrepancy, still reported as FAIL:", case_id)
    for case_id in sorted(unexpected):
        print("Unexpected result:", case_id)
    return int(bool(unexpected))


if __name__ == "__main__":
    raise SystemExit(report())

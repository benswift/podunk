"""Measure sequential loopback reads and verified writes to disposable repositories."""

import json
import sqlite3
from contextlib import closing
from pathlib import Path
from statistics import median
from subprocess import run
from tempfile import TemporaryDirectory
from time import perf_counter_ns

from integration import launch_process, post, query

DID = "did:web:repository.test"
COLLECTION = "app.example.record"


def measure(count: int, size: int) -> dict[str, int | float]:
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        state = root / "account"
        car = root / "initial.car"
        server = str(Path(".work/server").resolve())
        run(["sh", "tools/init-local.sh", state, "repository.test"], check=True)
        source = run(
            ["node", "tools/reference/workload.mjs", DID, car, str(count), str(size)],
            check=True,
            capture_output=True,
            timeout=30,
        )
        pins = json.loads(source.stdout)
        run(
            [server, "import", DID, pins["key"], pins["cid"], car],
            cwd=state,
            check=True,
            timeout=60,
        )
        token = (state / "access.token").read_text().strip()
        database = state / "repo.sqlite"
        initial = database.stat().st_size
        reads, writes = [], []
        target = {"repo": DID, "collection": COLLECTION, "rkey": "0"}
        with launch_process([server, "local", DID], state) as (url, pid):
            for index in range(6):
                body = {
                    **target,
                    "record": {
                        "$type": COLLECTION,
                        "index": index + count,
                        "text": "y" * size,
                    },
                }
                start = perf_counter_ns()
                receipt = post(url, "putRecord", token, body)
                written = perf_counter_ns()
                record = query(url, "repo.getRecord", target)
                end = perf_counter_ns()
                actual = json.loads(record)
                assert (
                    actual["cid"] == receipt["cid"]
                    and actual["value"] == body["record"]
                )
                if index:
                    writes.append((written - start) / 1e6)
                    reads.append((end - written) / 1e6)
            if car.stat().st_size > 4100000:
                # A valid request can still overflow the signed snapshot limit.
                before = query(url, "sync.getLatestCommit", {"did": DID})
                extra = {
                    **target,
                    "rkey": "overflow",
                    "record": {"$type": COLLECTION, "text": "x" * 62000},
                }
                error = post(url, "createRecord", token, extra, 500)
                assert error["error"] == "InternalServerError"
                assert query(url, "sync.getLatestCommit", {"did": DID}) == before
            status = Path(f"/proc/{pid}/status").read_text().splitlines()
            peak = next(
                int(line.split()[1]) for line in status if line.startswith("VmHWM:")
            )
        with closing(sqlite3.connect(database)) as db:
            snapshots = db.execute("SELECT count(*) FROM history_v1").fetchone()[0]
            assert snapshots == 7
        return {
            "records": count,
            "peak_rss_kib": peak,
            "text_bytes": size,
            "source_car_bytes": car.stat().st_size,
            "median_write_ms": round(median(writes), 2),
            "median_read_ms": round(median(reads), 2),
            "sqlite_growth_bytes": database.stat().st_size - initial,
        }


if __name__ == "__main__":
    for scenario in [
        (1, 100),
        (200, 100),
        (1000, 100),
        (4000, 100),
        (8000, 100),
        (70, 59000),
    ]:
        print(json.dumps(measure(*scenario)), flush=True)

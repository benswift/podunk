"""A stalled connection must not prevent a second worker from replying."""

from socket import create_connection
from subprocess import PIPE, Popen

with Popen([".work/workers"], stdout=PIPE) as proc:
    try:
        assert proc.stdout
        host, port = proc.stdout.readline().decode().strip().split(":")
        assert host == "127.0.0.1"
        addr = host, int(port)
        with (
            create_connection(addr, timeout=5) as first,
            create_connection(addr, timeout=5) as second,
            first.makefile("rb") as a,
            second.makefile("rb") as b,
        ):
            second.sendall(b"b")
            assert b.read(2) == b"ok"
            first.sendall(b"a")
            assert a.read(2) == b"ok"
        assert proc.wait(timeout=5) == 0
    finally:
        proc.kill()

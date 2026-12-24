"""Call a com.atproto.server procedure."""

import json
from contextlib import closing
from http.client import HTTPConnection
from urllib.parse import urlsplit


def procedure(url: str, method: str, token: str, body: dict, expected: int) -> dict:
    target = urlsplit(url)
    assert target.hostname == "127.0.0.1" and target.port
    with closing(HTTPConnection(target.hostname, target.port, timeout=8)) as client:
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        client.request(
            "POST", "/xrpc/com.atproto.server." + method, json.dumps(body), headers
        )
        response = client.getresponse()
        assert response.status == expected, (method, response.status)
        if expected == 429:
            assert response.getheader("Retry-After") == "60"
        return json.loads(response.read())

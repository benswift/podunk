# Pin the HTTPS client upstream

The operator selects one client hostname and a trusted TLS upstream for
the isolated PDS. Caddy verifies the upstream certificate and forwards
only a fixed GET path. Cinch checks the public metadata for each PAR.
The URL in a request never selects the network destination.

Open client registration would require outbound destination checks,
DNS handling and connection limits for arbitrary hosts. Pinning keeps
this deployment testable with a local CA and no external network.
The loopback proxy becomes part of the trust boundary. Run it only on
a dedicated host with trusted local users. Changing the configuration
affects new requests. Revoke outstanding grants separately.

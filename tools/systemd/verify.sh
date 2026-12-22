#!/bin/sh
set -eu
test -f /opt/cinch-pds/cinch-pds.service
useradd --system --home-dir /var/lib/cinch-pds --shell /usr/sbin/nologin cinch-pds
/opt/cinch-pds/bin/init-local.sh /var/lib/cinch-pds repository.test
chown -R cinch-pds:cinch-pds /var/lib/cinch-pds
printf '%s\n' 'PDS_DID=did:web:repository.test' >/etc/cinch-pds.conf
install -m 0644 /opt/cinch-pds/cinch-pds.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now cinch-pds
check_head() {
    curl --fail --silent --retry 2 --retry-connrefused --max-time 5 \
        'http://127.0.0.1:2583/xrpc/com.atproto.sync.getLatestCommit?did=did:web:repository.test'
}
initial=$(check_head) || { journalctl -u cinch-pds --no-pager; exit 1; }
state=/var/lib/cinch-pds
endpoint=http://127.0.0.1:2583/xrpc
did=did:web:repository.test
# The JSON property is literally $type.
# shellcheck disable=SC2016
record='{"repo":"did:web:repository.test","collection":"app.example.record","rkey":"one","record":{"$type":"app.example.record","text":"restore test"}}'
printf 'header = "Authorization: Bearer %s"\n' "$(cat "$state/access.token")" |
    curl -fsS -K - --json "$record" "$endpoint/com.atproto.repo.putRecord" >/dev/null
before=$(check_head)
test -n "$before"
test "$initial" != "$before"
query="$endpoint/com.atproto.repo.getRecord?repo=$did&collection=app.example.record&rkey=one"
curl -fsS "$query" >/tmp/expected
test -s /tmp/expected
systemctl restart cinch-pds
test "$before" = "$(check_head)"
systemctl is-active cinch-pds
echo 'Ubuntu systemd restart preserved the signed head'
systemctl stop cinch-pds
umask 077
cp "$state/mldsa.pub" /tmp/trusted
tar -C /var/lib -cf /tmp/account.tar cinch-pds
mv "$state" /var/lib/before-restore
tar -C /var/lib -xf /tmp/account.tar
test "$(stat -c '%U %G %a' "$state")" = 'cinch-pds cinch-pds 700'
test "$(sha256sum <"$state/mldsa.pub")" = "$(sha256sum </tmp/trusted)"
head=$(printf '%s' "$before" | sed -n 's/.*"cid":"\([^"]*\)".*/\1/p')
test -n "$head"
chmod 644 /tmp/trusted
runuser -u cinch-pds -- /opt/cinch-pds/bin/recover.sh "$state" "$did" "$head" /tmp/trusted
for file in access.token app-password session.key; do
    test "$(stat -c '%U %a' "$state/$file")" = 'cinch-pds 600'
    test "$(sha256sum <"$state/$file")" != "$(sha256sum <"/var/lib/before-restore/$file")"
done
systemctl start cinch-pds
test "$before" = "$(check_head)"
curl -fsS "$query" >/tmp/actual
test "$(sha256sum </tmp/expected)" = "$(sha256sum </tmp/actual)"
echo 'Restored the account, public key, signed head and record from an offline backup'

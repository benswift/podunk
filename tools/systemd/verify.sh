#!/bin/sh
set -eu
test -f /opt/podunk/podunk.service
useradd --system --home-dir /var/lib/podunk --shell /usr/sbin/nologin podunk
/opt/podunk/bin/init-local.sh /var/lib/podunk repository.test
chown -R podunk:podunk /var/lib/podunk
runuser -u podunk -- env -C /var/lib/podunk /opt/podunk/bin/server create did:web:repository.test
printf '%s\n' 'PDS_DID=did:web:repository.test' >/etc/podunk.conf
install -m 0644 /opt/podunk/podunk.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now podunk
check_head() {
    curl --fail --silent --retry 2 --retry-connrefused --max-time 5 \
        'http://127.0.0.1:2583/xrpc/com.atproto.sync.getLatestCommit?did=did:web:repository.test'
}
initial=$(check_head) || { journalctl -u podunk --no-pager; exit 1; }
state=/var/lib/podunk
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
systemctl restart podunk
test "$before" = "$(check_head)"
systemctl is-active podunk
echo 'Ubuntu systemd restart preserved the signed head'
systemctl stop podunk
umask 077
cp "$state/mldsa.pub" /tmp/trusted
tar -C /var/lib -cf /tmp/account.tar podunk
mv "$state" /var/lib/before-restore
tar -C /var/lib -xf /tmp/account.tar
test "$(stat -c '%U %G %a' "$state")" = 'podunk podunk 700'
test "$(sha256sum <"$state/mldsa.pub")" = "$(sha256sum </tmp/trusted)"
head=$(printf '%s' "$before" | sed -n 's/.*"cid":"\([^"]*\)".*/\1/p')
test -n "$head"
chmod 644 /tmp/trusted
runuser -u podunk -- /opt/podunk/bin/recover.sh "$state" "$did" "$head" /tmp/trusted
for file in access.token app-password session.key; do
    test "$(stat -c '%U %a' "$state/$file")" = 'podunk 600'
    test "$(sha256sum <"$state/$file")" != "$(sha256sum <"/var/lib/before-restore/$file")"
done
systemctl start podunk
test "$before" = "$(check_head)"
curl -fsS "$query" >/tmp/actual
test "$(sha256sum </tmp/expected)" = "$(sha256sum </tmp/actual)"
echo 'Restored the account, public key, signed head and record from an offline backup'

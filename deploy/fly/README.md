# Podunk Post on Fly

This folder runs one account and the [news bot](../../docs/development.md#the-news-bot)
on one Fly Machine with one volume. `mise run test:fly` tests the image in Podman
and rehearses the launch below without the live network. It needs
`mise run setup:appview` once.
[Podunk Post](https://bsky.app/profile/podunk-post.fly.dev) has run this way since
26 December 2026.

Fly's proxy ends TLS for `podunk-post.fly.dev` and sends each request to Caddy on
port 8080. Caddy passes the [public routes](../routes.caddy) to podunk, which
listens on 127.0.0.1. The other routes need `fly ssh console`.

[start.sh](start.sh) runs podunk, Caddy and the bot as one unprivileged user. It
starts the bot again every hour, or after five minutes if a run fails. When podunk
or Caddy ends, the script ends and Fly restarts the Machine. After podunk was
killed on 26 December 2026, the server was back in 15 seconds. A
[scheduled workflow](../../.github/workflows/podunk-post.yml) on GitHub copies the
account and checks that Bluesky has its newest post. The volume holds everything
that must last:

| Path | Purpose |
|---|---|
| /data/podunk | The account's keys, database, images and settings, and the bot's |
| /data/did | The account's DID. Podunk starts once it can read this file |
| /data/hold | Podunk, Caddy and the bot don't start while this file exists |

Run the commands below in this folder, where `fly` finds fly.toml.

## Launch

Create the app. Then build the image, test it and push it. The login from
`fly auth docker` expires after six minutes. Later, a push fails with "app
repository not found".

```sh
fly apps create podunk-post
mise run test:fly
fly auth docker
podman push podunk-post docker://registry.fly.io/podunk-post:1
```

Start a Machine. The first deployment also creates the volume, whose daily
snapshots Fly keeps for 30 days. Always use `--ha=false`, because a second Machine
would sign its own history of the account.

```sh
fly deploy --image registry.fly.io/podunk-post:1 --ha=false
fly machine list
```

The Machine waits, and nothing answers on port 8080 yet. Make the account, which
prints the public half of its signing key.

```sh
fly ssh console -C "/opt/podunk/fly/new-account.sh podunk-post.fly.dev"
```

[Create the DID](../README.md#create-a-didplc) with that key, with
`podunk-post.fly.dev` as both the handle and the server. Write the bot's settings to
bot.json on your own computer and copy them to the Machine. Make the account's
empty repository, then start podunk.

```sh
fly ssh sftp put bot.json /data/podunk/bot.json
fly ssh console -C "runuser -u podunk -- env -C /data/podunk /opt/podunk/bin/server create did:plc:..."
fly ssh console -C "sh -c 'echo did:plc:... >/data/did'"
```

Fetch the files that a [restore](#restore) needs. Save them in a password manager
with bot.json, then delete them from your computer.

```sh
fly ssh sftp get /data/podunk/signing.pem
fly ssh sftp get /data/podunk/mldsa.seed
fly ssh sftp get /data/podunk/mldsa.pub
```

`goat resolve podunk-post.fly.dev` must now print the DID document that names this
server. Ask Bluesky's relay to follow the server, and wait until it does. What is
written before then may never reach Bluesky.

```sh
goat relay host request-crawl podunk-post.fly.dev
goat relay host status podunk-post.fly.dev
```

Then open `fly ssh console`, write the [profile](profile.json) and let the bot post.
It prints a line for each record.

```sh
cd /data/podunk
sed 's/^/Authorization: Bearer /' access.token |
  curl --fail-with-body -H @- --json @/opt/podunk/fly/profile.json \
    http://127.0.0.1:2583/xrpc/com.atproto.repo.putRecord
rm bot.stop
runuser -u podunk -- /opt/podunk/bin/bot run "$(cat /data/did)" 2583
```

Last, start the copies.

```sh
gh variable set PODUNK_POST_DID --body did:plc:...
```

## Copies and alerts

Each run of the workflow keeps a copy for 90 days, imports it into an empty
account, and compares the server with Bluesky's relay and AppView. A step that
hasn't succeeded after five minutes fails the run. GitHub then emails whoever last
changed the workflow's cron line, if their
[settings](https://github.com/settings/notifications) ask for failed workflows.
GitHub starts a run only every four to eight hours, so an alert can take that long.
`gh workflow run podunk-post.yml` starts one now.

To test the alert, give the workflow a DID that doesn't exist and run it by hand.

```sh
gh variable set PODUNK_POST_DID --body did:plc:aaaaaaaaaaaaaaaaaaaaaaaa
gh workflow run podunk-post.yml
```

`gh variable delete PODUNK_POST_DID` stops the copies.

## Update

If src/sql/migrations has a new file, first
[try it](../../docs/development.md#change-the-database) on a copy of
/data/podunk/repo.sqlite, which `fly ssh sftp get` fetches. The copy holds the
account's sessions, so delete it afterwards.

Run `mise run test:fly`, push the image under a new tag and deploy that tag with
`--ha=false`. The account stays on the volume.

To go back, deploy the previous tag on the same volume, if that version can still
use the database. Never go back to a snapshot: see [Restore](#restore).

## Stop and repair

To stop podunk, Caddy and the bot, create /data/hold and restart the Machine. They
start again soon after you remove the file. To stop only the bot, create
/data/podunk/bot.stop.

```sh
fly ssh console -C "touch /data/hold"
fly machine restart
```

If podunk can't use the account or its settings, `fly logs` says so and the
Machine stays up. Repair the files over `fly ssh console`, then restart the
Machine.

## Back out

Deactivate the account over `fly ssh console`, then stop the Machine. The relay
reports that the account is inactive.

```sh
cd /data/podunk
sed 's/^/Authorization: Bearer /' access.token |
  curl --fail-with-body -H @- --json '{}' \
    http://127.0.0.1:2583/xrpc/com.atproto.server.deactivateAccount
```

`fly machine stop` asks which Machine to stop. The DID stays in the directory for
good, and the rotation key can move it to another server.

## Restore

A restore imports a copy with the saved keys. The sessions, the app password and
whatever the account wrote after the copy are lost. Never start podunk on an old
snapshot of the volume, because a relay stops following an account whose event
numbers go back. A snapshot is still a second source for the keys and bot.json.

On your own computer, download the newest copy and add the saved files.

```sh
gh run list --workflow podunk-post.yml --limit 5
gh run download RUN --name copy --dir copy
tar -czf restore.tar.gz copy signing.pem mldsa.seed mldsa.pub bot.json
```

If the Machine and its volume are gone, deploy the image again, which creates both.
If they are still there, [stop podunk](#stop-and-repair) and move /data/podunk out
of the way. Then, while the Machine waits:

```sh
fly ssh sftp put restore.tar.gz /tmp/restore.tar.gz
fly ssh console -C "/opt/podunk/fly/restore.sh podunk-post.fly.dev /tmp/restore.tar.gz"
fly ssh console -C "rm -f /data/hold"
```

Then remove bot.stop and run the bot, as in the launch. The bot repeats no post. It
also asks the relay to follow the server again, because a relay gives up after
about four minutes without an answer.

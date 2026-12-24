# Podunk Post on Fly

This folder runs one account and the [news bot](../../docs/development.md#the-news-bot)
on one Fly Machine with one volume. `mise run test:fly` tests the image in Podman
and rehearses the launch below without the live network. None of it has run on
Fly yet.

Fly's proxy ends TLS for `podunk-post.fly.dev` and sends each request to Caddy on
port 8080. Caddy passes the [public routes](../routes.caddy) to podunk, which
listens on 127.0.0.1. The other routes need `fly ssh console`.

[start.sh](start.sh) runs podunk, Caddy and the bot as one unprivileged user, and
starts the bot again every hour. When podunk or Caddy ends, the script ends and
Fly restarts the Machine. The volume holds everything that must last:

| Path | Purpose |
|---|---|
| /data/podunk | The account's keys, database, images and settings, and the bot's |
| /data/did | The account's DID. Podunk starts when this file exists |
| /data/hold | Podunk, Caddy and the bot don't start while this file exists |

Run the commands below in this folder, where `fly` finds fly.toml.

## Launch

Create the app. Then build the image, test it and push it.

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
bot.json on your own computer, copy them to the Machine and start podunk.

```sh
fly ssh sftp put bot.json /data/podunk/bot.json
fly ssh console -C "sh -c 'echo did:plc:... >/data/did'"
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

## Update

Run `mise run test:fly`, push the image under a new tag and deploy that tag with
`--ha=false`. The account stays on the volume.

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

# Self-hosted Orca Relay example

1. Replace `relay.example.internal` in `docker-compose.yml` and `README` commands with the HTTPS origin served by your reverse proxy (or a loopback origin such as `http://127.0.0.1:27183` for local development).
2. Write a high-entropy group secret (32+ characters) to `secrets/relay_group_secret`. Compose mounts it at `/run/secrets/relay_group_secret` and the relay reads it through `ORCA_RELAY_SELF_HOSTED_GROUP_SECRET_FILE`.
3. Replace `ORCA_RELAY_ASSIGNMENT_SIGNING_KEY` with a separate random value (32+ chars).
4. Build the image from the repository root: `docker build -f cloud/apps/relay/Dockerfile -t orca-relay:local cloud`.
5. Run `docker compose up -d` and put an HTTPS reverse proxy in front of port `27183` with WebSocket upgrade enabled. The relay keeps its signing key in the `relay-data` volume under `/data/relay-auth/jwk.json`.
6. On each Orca computer (host and client) set:

```bash
ORCA_SELF_HOSTED_RELAY=1
ORCA_SELF_HOSTED_RELAY_URL=https://relay.example.internal
ORCA_SELF_HOSTED_RELAY_GROUP_SECRET=<contents of secrets/relay_group_secret>
```

`ORCA_SELF_HOSTED_RELAY_GROUP_USER_ID`, `ORCA_SELF_HOSTED_RELAY_GROUP_PROFILE_ID`,
`ORCA_SELF_HOSTED_RELAY_GROUP_ORG_ID` and the matching `ORCA_RELAY_SELF_HOSTED_GROUP_*`
variables default to `self-host`; set them identically on the relay and every Orca computer
if you change them.

On the host: open Settings → Runtime environments → Self-hosted relay, set an enrollment
password or generate a key, and turn enrollment on. On a client: refresh the host list and
connect with that password or key. To pair from a link instead, generate a runtime pairing
link on the host; it routes over the same self-hosted relay.

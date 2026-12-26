# Self-hosted Orca Relay example

1. Replace `relay.example.internal` in `docker-compose.yml` with the HTTPS origin served by your reverse proxy (or a loopback origin such as `http://127.0.0.1:27183` for local development).
2. Write a high-entropy relay access key (32+ characters) to `secrets/relay_access_key`. Compose mounts it at `/run/secrets/relay_access_key`, the default path the relay reads; its presence puts the relay in self-hosted auth mode.
3. Build the image from the repository root: `docker build -f cloud/apps/relay/Dockerfile -t orca-relay:local cloud`.
4. Run `docker compose up -d` and put an HTTPS reverse proxy in front of port `27183` with WebSocket upgrade enabled. The relay keeps its signing key in the `relay-data` volume under `/data/relay-auth/jwk.json`.
5. On each Orca computer (host and client), open Settings → Remote hosts → Remote Orca servers →
   Relay connection, choose Self-hosted relay, enter the Relay URL `https://relay.example.internal`
   and the relay access key from `secrets/relay_access_key`, and save. Default stays Official Orca.
   Restart Orca after the change.

Optional overrides: set `ORCA_RELAY_SELF_HOSTED_ACCESS_KEY_FILE` to read the relay access key from another path, or set `ORCA_RELAY_ASSIGNMENT_SIGNING_KEY` (32+ characters) to use an explicit lease signing key instead of the one derived from the relay access key.

On the host: set an enrollment password or generate a key, and turn enrollment on.
On a client: refresh the host list and connect with that password or key. To pair from a
link instead, generate a runtime pairing link on the host; it routes over the same
self-hosted relay.

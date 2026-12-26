# Self-hosted Orca Relay example

1. Replace `relay.example.internal` in `docker-compose.yml` with the HTTP(S) origin served by your reverse proxy (an HTTP origin such as `http://192.168.1.10:27183` is fine for a LAN connection).
2. Write a high-entropy relay access key (32+ characters) to `relay_access_key` next to `docker-compose.yml` (for example `openssl rand -hex 32 > relay_access_key`). Compose mounts it at `/run/secrets/relay_access_key`, the default path the relay reads; its presence puts the relay in self-hosted auth mode.
3. Run `docker compose up -d`. The image is `ghcr.io/sqing33/orca-relay` (built by the Cloud Relay Image Build workflow) and the example directory is mounted at `/data`, so the relay keeps its signing key at `./relay-auth/jwk.json`. Put an HTTPS reverse proxy in front of port `27183` with WebSocket upgrade enabled.
4. On each Orca computer (host and client), open Settings → Remote hosts → Remote Orca servers →
   Relay connection, choose Self-hosted relay, enter the Relay URL `https://relay.example.internal`
   and the relay access key from `relay_access_key`, and save. Default stays Official Orca.
   Restart Orca after the change.
5. Open `http://relay.example.internal:27183/` in a browser and enter the relay access key to view relay status: connection counts and hosts.

Optional overrides: set `ORCA_RELAY_SELF_HOSTED_ACCESS_KEY_FILE` to read the relay access key from another path, or set `ORCA_RELAY_ASSIGNMENT_SIGNING_KEY` (32+ characters) to use an explicit lease signing key instead of the one derived from the relay access key.

On the host: set a connection password or generate a key, and turn password joining on.
On a client: refresh the host list and connect with that password or key. To pair from a
link instead, generate a runtime pairing link on the host; it routes over the same
self-hosted relay.

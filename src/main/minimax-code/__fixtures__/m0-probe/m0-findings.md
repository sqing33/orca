# MiniMax Code app-server M0 probe (0.7.4)

Probed `/Users/minimax/.minimax-code/bin/mcode app-server --stdio` with disposable
`--workspace` / `--data-dir` under `/tmp`. Fixtures in this folder are sanitized captures
from those probes (paths shortened to `/tmp/mcode-probe-data`, no credentials).

## Handshake and transport

- `initialize` params: `protocolVersion: 1`,
  `capabilities.desktopService.transportProtocolVersion: 2`; then `initialized`.
- Result includes `serverInfo.version`, `workspaceDir`, `environment.dataDir`,
  `hostIdentity.{authMode,region,version,instanceId}`, and `capabilities`.
- All HTTP calls are tunneled as `desktopService/transport` notifications:
  `{ frame: { type: 'request', id, method, url, headers, body? } }`, with base URL
  `/minimax-desktop/api/v1`. Replies are `response-start`, `stream-chunk`
  (string or `{encoding:'base64',data}`), `stream-done`, or `stream-error`.
- SSE chunks may split `data:` lines and `data_json` carries either a JSON event or
  `"[DONE]"`.

## Auth

- Default `--auth-mode` is `remote-oauth`; it authenticates from the data directory's
  `auth/` store and `config.yaml` / `.config-state.json`. Verified with a temp copy of
  `~/.minimax` auth + config: handshake, `/models/list` (15 models), session create,
  message stream and abort all succeeded.
- Copying only `auth/` without config fails the first prompt with
  `LocalModelResolver: managed OAuth bearer is not synced for provider "minimax"`.
- Desktop mode (`--auth-mode desktop`) advertises `runtime/authContext`; after
  `initialized`, send `{ context: { authState: 'authenticated', accessToken, realUserID,
  expiresAtMs? } }` read from `<dataDir>/auth/{prod|staging}/{cn|en}/mcode-public/auth.json`
  and MiniMax Desktop's `minimax-agent-*-config.json` `sharedUser.realUserID`. That was the
  probe path used for the earlier authenticated captures.
- M1 launches the default (remote-oauth) mode against the account home, so a normal
  `mcode login` data directory works unchanged. Desktop-mode authContext injection is not
  wired yet.

## Endpoints observed

- `GET /agent`: `{ agents: [{ name: 'mavis', agent_role: 'orchestrator' }, ...] }`.
- `GET /models/list`: `{ models: [...] }`; selected row marked `selected: true`; fields
  include `provider_id`, `model_id`, `variant`, `context_limit`, `effort_options`,
  `default_effort`.
- `POST /agent/:name/session` body `{ workspace_dir, title? }` returns
  `{ session_id, agent_name, session }`. `CreateSessionReq` fields are `name`,
  `workspace_dir`, `parent_session_id`, `title`, `visibility`, `purpose`, `team_mode_off`,
  `model`, `run_location`, `app_mode`, `project_id`, `session_kind`,
  `expected_agent_instance_id`; **no MCP/session-tool field**.
- `GET /session/:id` returns `{ session: {...} }` (404 when absent). `POST /session/:id/message`
  is an SSE stream; `POST /session/:id/abort` returns `{ success: true }` and terminates the
  running stream with `session_status: { type: 'aborted' }`.
- Resume after app-server restart: `GET /session/:id` still succeeds from the same data dir,
  and `POST /session/:id/message` continues the session. `POST /session/:id/resume` returns
  an empty SSE stream (`type: 10`, `[DONE]`) and is unnecessary before messaging.
- `GET /permission/mode` returns `{ mode: 'auto' | 'default' | 'bypassPermissions' }`;
  `PUT /permission/mode` accepts `default | auto | bypassPermissions`.
- `GET /mcp/servers` -> `{ servers: [] }`, `GET /mcp/runtime/servers` ->
  `{ servers: [], count: 0 }`.

## SSE event shapes

- Numeric `type: 6` `agent_message_chunk`: `msg_id`, `role`, optional `msg_content`,
  `thinking_content`, `tool_calls[]` with `tool_name`, `tool_call_id` and
  `tool_call_status` (1 running, 2 completed, 3 failed, 4 preparing, 5 prepared),
  `tool_call_args`/`tool_call_args_delta`, `tool_call_result_data`.
- Numeric `type: 2` `agent_message`: full user/assistant message; assistant rows carry
  `usage` (`total_tokens`, `context_window`, `input_tokens`, `output_tokens`, `cache_read`)
  and `context_usage` (`contextWindowTokens`, `usedTokens`).
- Numeric `type: 3` / `5` are runtime status and trace events (kept as activity/no-op).
- String `type: 'session_status'` with `session_status.type`: `finished`, `aborted`,
  `failed`, `error`. `query_collapse_view` and `message_action_deltas` are UI-only.

## Permissions (verified on real mcode)

- `GET /permission/mode` returns `{ mode: 'auto' | 'default' | 'bypassPermissions' }`;
  `PUT /permission/mode` accepts `default | auto | bypassPermissions`. Putting `default`
  enforces ask mode even when the data directory's `config.yaml` has
  `permissionMode: bypassPermissions`.
- Safe bash commands can run without a prompt in `default` mode (`echo`, and `rm` is
  rewritten to recoverable `mavis-trash`), so probing with them does not exercise the
  approval path. A command with no allow rule and a cloud-gateway `confirm` verdict does:
  `curl -sS https://example.com` appeared in `GET /permission/requests` as a `bash`
  request for the session with `allow_always_supported: true` (see
  `permission-requests.json`).
- `POST /agent/:agent/permission/:id/reply` was verified against real mcode 0.7.4:
  `{ reply: 0 }` (`allow_once`) cleared the pending request and executed the command;
  `{ reply: 2 }` (`reject_once`/deny) cleared it and blocked the command without fetching.
  `{ reply: 1 }` (`allow_always`) follows the app package schema and is covered by the
  fake fixture; it was not separately exercised on real mcode during this probe.

## M2 bot MCP feasibility

`POST /agent/:name/session` has no MCP server field, and the only MCP API found is global
(`/mcp/servers`, `/mcp/runtime/servers`) backed by config/plugin files. Per-session MCP
servers for bots therefore need either an upstream per-session API or Orca writing an
isolated MCP config / data dir per bot before launch. MCP is left out of M1 and
`BOT_AGENTS`.

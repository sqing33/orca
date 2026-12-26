import type { Env, Hono } from 'hono'
import type { RelayConfig } from '../config.js'
import type { RelayRuntimeCounts } from '../observability/relay-observability.js'
import { requireRelayAccessKey } from './auth-routes.js'
import type { SelfHostedDirectoryOperations } from './contracts.js'
import type { SelfHostedAuth } from './token-signer.js'

type SelfHostedStatusOperations = {
  selfHostedDirectory: Pick<SelfHostedDirectoryOperations, 'listHosts' | 'isHostOnline'>
  runtimeCounts?: () => RelayRuntimeCounts
}

const STATUS_PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Orca Relay 状态</title>
<style>
body { font: 14px/1.5 system-ui, sans-serif; margin: 0; color: #111; background: #f6f7f9; }
main { max-width: 980px; margin: 24px auto; padding: 0 16px; }
h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 24px 0 8px; }
p.muted { color: #666; margin: 0 0 16px; }
form { display: flex; gap: 8px; align-items: center; margin: 16px 0; }
input { padding: 6px 8px; min-width: 280px; border: 1px solid #bbb; border-radius: 4px; }
button { padding: 6px 12px; border: 1px solid #888; border-radius: 4px; background: #fff; cursor: pointer; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }
.card { background: #fff; border: 1px solid #ddd; border-radius: 6px; padding: 10px 12px; }
.card b { display: block; font-size: 20px; }
table { width: 100%; border-collapse: collapse; background: #fff; }
th, td { text-align: left; padding: 8px; border-bottom: 1px solid #e2e2e2; }
th { font-weight: 600; background: #fafafa; }
.online { color: #15803d; } .offline { color: #888; }
#error { color: #b91c1c; }
</style>
</head>
<body>
<main>
  <h1>Orca Relay 状态</h1>
  <p class="muted">输入 Relay 访问密钥查看连接信息。</p>
  <form id="login">
    <label for="key">Relay 访问密钥</label>
    <input id="key" type="password" autocomplete="off" required>
    <button type="submit">查看</button>
  </form>
  <p id="error" hidden></p>
  <section id="status" hidden>
    <p id="summary" class="muted"></p>
    <h2>连接概览</h2>
    <div id="cards" class="cards"></div>
    <h2>主机</h2>
    <table>
      <thead><tr><th>主机</th><th>ID</th><th>平台</th><th>版本</th><th>状态</th><th>允许加入</th><th>最后在线</th></tr></thead>
      <tbody id="hosts"></tbody>
    </table>
  </section>
</main>
<script>
const $ = (id) => document.getElementById(id)
const cards = [
  ['controls', '控制连接'], ['splices', '数据连接'], ['pendingSplices', '待配对'],
  ['preAuthConnections', '预认证连接'], ['totalConnections', '累计连接'], ['queuedBytes', '排队字节']
]
function reveal(visible) { $('status').hidden = !visible; $('error').hidden = visible }
function showError(message) { $('error').textContent = message; reveal(false) }
function text(tag, value) { const node = document.createElement(tag); node.textContent = String(value ?? ''); return node }
function time(ms) { return typeof ms === 'number' ? new Date(ms).toLocaleString() : '-' }
function render(data) {
  $('summary').textContent = data.relay.publicUrl + ' · ' + data.relay.role + ' · ' + time(data.generatedAt)
  $('cards').replaceChildren()
  for (const [key, label] of cards) {
    const card = document.createElement('div'); card.className = 'card'
    card.append(text('span', label), text('b', data.connections ? data.connections[key] : '-'))
    $('cards').append(card)
  }
  $('hosts').replaceChildren()
  for (const host of data.hosts) {
    const row = document.createElement('tr')
    row.append(text('td', host.displayName || host.relayHostId), text('td', host.relayHostId), text('td', host.platform || '-'))
    row.append(text('td', host.appVersion || '-'), text('td', host.online ? '在线' : '离线'), text('td', host.enrollEnabled ? '是' : '否'))
    row.append(text('td', time(host.lastSeenAt)))
    $('hosts').append(row)
  }
  reveal(true)
}
async function load(token) {
  try {
    const response = await fetch('/v1/self-hosted/status', { headers: { authorization: 'Bearer ' + token }, cache: 'no-store' })
    if (!response.ok) { showError(response.status === 401 ? 'Relay 访问密钥不正确' : '加载失败 (' + response.status + ')'); return }
    sessionStorage.setItem('orcaRelayAccessKey', token)
    render(await response.json())
  } catch (error) { showError('加载失败') }
}
$('login').addEventListener('submit', (event) => { event.preventDefault(); load($('key').value) })
if (sessionStorage.getItem('orcaRelayAccessKey')) load(sessionStorage.getItem('orcaRelayAccessKey'))
</script>
</body>
</html>
`

export function registerSelfHostedStatusPage<E extends Env>(
  app: Hono<E>,
  config: RelayConfig,
  auth: SelfHostedAuth,
  operations: SelfHostedStatusOperations
): void {
  const startedAt = Date.now()
  app.get('/', (context) => {
    context.header('cache-control', 'no-store')
    context.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'")
    return context.html(STATUS_PAGE)
  })

  app.get('/v1/self-hosted/status', async (context) => {
    const rejected = requireRelayAccessKey(context, auth)
    if (rejected) return rejected
    const userId = auth.config.groupUserId
    const rows = await operations.selfHostedDirectory.listHosts(userId)
    const hosts = rows.map((host) => ({
      relayHostId: host.relayHostId,
      displayName: host.displayName,
      platform: host.platform ?? null,
      appVersion: host.appVersion ?? null,
      enrollEnabled: host.enrollEnabled,
      online: operations.selfHostedDirectory.isHostOnline({ userId, relayHostId: host.relayHostId }),
      lastSeenAt: host.lastSeenAt
    }))
    const counts: RelayRuntimeCounts | null = operations.runtimeCounts?.() ?? null
    return context.json({
      v: 1,
      relay: { publicUrl: config.publicUrl, cellUrl: config.cellUrl, role: config.role, uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000) },
      connections: counts,
      hosts,
      generatedAt: Date.now()
    })
  })
}

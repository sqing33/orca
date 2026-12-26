import type { Env, Hono } from 'hono'
import type { RelayConfig } from '../config.js'
import type { RelayRuntimeCounts } from '../observability/relay-observability.js'
import { requireRelayAccessKey } from './auth-routes.js'
import type { SelfHostedDirectoryOperations } from './contracts.js'
import type { SelfHostedAuth } from './token-signer.js'

type SelfHostedStatusOperations = {
  selfHostedDirectory: Pick<
    SelfHostedDirectoryOperations,
    'listHosts' | 'isHostOnline' | 'listConnections'
  >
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
.topology { display: flex; flex-direction: column; align-items: center; gap: 18px; margin: 8px 0 20px; }
.topology-row { position: relative; display: grid; grid-template-columns: 220px 280px; align-items: center; gap: 120px; }
.topology-hosts { display: flex; flex-direction: column; gap: 10px; }
.topology-lines { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.topology-lines path { fill: none; stroke-linecap: round; }
.topology-lines .link-base { stroke: #c7d2fe; stroke-width: 3; }
.topology-lines .link-flow { stroke: #6366f1; stroke-width: 2; stroke-dasharray: 4 10; animation: flowdash 1.2s linear infinite; }
.topology-lines circle { fill: #22c55e; }
@keyframes flowdash { to { stroke-dashoffset: -14; } }
.node { background: #fff; border: 1px solid #d8dbea; border-radius: 8px; padding: 8px 12px; box-shadow: 0 1px 2px rgba(20,20,50,.05); }
.node b { display: block; font-size: 14px; }
.node small { display: block; color: #777; font-size: 11px; }
.node.phone { border-color: #b8c4ff; background: #eef2ff; }
.node.host { border-color: #b7e4c7; background: #f0fdf4; }
.topology-empty { color: #666; }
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
    <h2>手机连接拓扑</h2>
    <div id="topology" class="topology"></div>
    <h2>设备</h2>
    <table>
      <thead><tr><th>设备</th><th>ID</th><th>平台</th><th>版本</th><th>状态</th><th>允许加入</th><th>最后在线</th></tr></thead>
      <tbody id="hosts"></tbody>
    </table>
  </section>
</main>
<script>
const $ = (id) => document.getElementById(id)
const cards = [
  ['phoneConnections', '手机连接'], ['controls', '控制连接'], ['splices', '数据连接'], ['pendingSplices', '待配对'],
  ['preAuthConnections', '预认证连接'], ['totalConnections', '累计连接'], ['queuedBytes', '排队字节']
]
function reveal(visible) { $('status').hidden = !visible; $('error').hidden = visible }
function showError(message) { $('error').textContent = message; reveal(false) }
function text(tag, value) { const node = document.createElement(tag); node.textContent = String(value ?? ''); return node }
function time(ms) { return typeof ms === 'number' ? new Date(ms).toLocaleString() : '-' }
function phoneGroups(links) {
  const groups = new Map()
  for (const link of links) {
    const id = link.relayDeviceId || link.connId
    const label = link.deviceLabel || ''
    const key = label ? 'label:' + label : 'id:' + id
    let group = groups.get(key)
    if (!group) { group = { id, label, deviceIds: new Set(), links: [], hosts: new Map() }; groups.set(key, group) }
    group.deviceIds.add(id)
    group.links.push(link)
    group.hosts.set(link.relayHostId, (group.hosts.get(link.relayHostId) || 0) + 1)
  }
  return [...groups.values()]
}
function drawTopology() {
  for (const row of $('topology').querySelectorAll('.topology-row')) {
    const svg = row.querySelector('svg.topology-lines')
    const phone = row.querySelector('.node.phone')
    const hosts = row.querySelectorAll('.node.host')
    if (!svg || !phone || !hosts.length) continue
    const box = row.getBoundingClientRect()
    svg.setAttribute('viewBox', '0 0 ' + box.width + ' ' + box.height)
    const p = phone.getBoundingClientRect()
    const x1 = p.right - box.left
    const y1 = p.top + p.height / 2 - box.top
    const bases = svg.querySelectorAll('.link-base')
    const flows = svg.querySelectorAll('.link-flow')
    const dots = svg.querySelectorAll('circle')
    hosts.forEach((host, i) => {
      const h = host.getBoundingClientRect()
      const x2 = h.left - box.left
      const y2 = h.top + h.height / 2 - box.top
      const bend = Math.max(40, (x2 - x1) / 2)
      const d = 'M ' + x1 + ' ' + y1 + ' C ' + (x1 + bend) + ' ' + y1 + ', ' + (x2 - bend) + ' ' + y2 + ', ' + x2 + ' ' + y2
      bases[i].setAttribute('d', d)
      flows[i].setAttribute('d', d)
      const motion = dots[i].querySelector('animateMotion')
      if (motion) motion.setAttribute('path', d)
    })
  }
}
function render(data) {
  $('summary').textContent = data.relay.publicUrl + ' · ' + data.relay.role + ' · ' + time(data.generatedAt)
  $('cards').replaceChildren()
  for (const [key, label] of cards) {
    const card = document.createElement('div'); card.className = 'card'
    const value = key === 'phoneConnections' ? (data.links || []).length : (data.connections ? data.connections[key] : '-')
    card.append(text('span', label), text('b', value))
    $('cards').append(card)
  }
  $('topology').replaceChildren()
  const links = data.links || []
  const groups = phoneGroups(links)
  if (groups.length === 0) {
    const empty = text('p', '当前没有手机连接。'); empty.className = 'topology-empty'; $('topology').append(empty)
  }
  for (const [index, group] of groups.entries()) {
    const first = group.links[0]
    const row = document.createElement('div'); row.className = 'topology-row'
    const phone = document.createElement('div'); phone.className = 'node phone'
    phone.append(text('b', (group.label || '手机 ' + (index + 1)) + (group.links.length > 1 ? ' · ' + group.links.length + ' 条连接' : '')),
      text('small', (group.label && group.deviceIds.size > 1 ? group.deviceIds.size + ' 个设备凭据' : group.id.slice(0, 8)) + (first.credentialKind === 'invite' ? ' · 新设备' : ' · 已配对')))
    const destinations = document.createElement('div'); destinations.className = 'topology-hosts'
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'topology-lines')
    for (const [hostId, count] of group.hosts.entries()) {
      const host = document.createElement('div'); host.className = 'node host'
      const target = (data.hosts || []).find((h) => h.relayHostId === hostId)
      host.append(text('b', target ? target.displayName || target.relayHostId : hostId), text('small', hostId + (count > 1 ? ' · ' + count + ' 条连接' : '')))
      destinations.append(host)
      for (const cls of ['link-base', 'link-flow']) { const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('class', cls); svg.append(path) }
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); dot.setAttribute('r', '4')
      const motion = document.createElementNS('http://www.w3.org/2000/svg', 'animateMotion'); motion.setAttribute('dur', '1.8s'); motion.setAttribute('repeatCount', 'indefinite')
      dot.append(motion); svg.append(dot)
    }
    row.append(svg, phone, destinations); $('topology').append(row)
  }
  $('hosts').replaceChildren()
  for (const host of data.hosts) {
    const row = document.createElement('tr')
    row.append(text('td', host.displayName || host.relayHostId), text('td', host.relayHostId), text('td', host.platform || '-'))
    row.append(text('td', host.appVersion || '-'), text('td', host.online ? '在线' : '离线'), text('td', host.enrollEnabled ? '是' : '否'))
    row.append(text('td', time(host.lastSeenAt)))
    $('hosts').append(row)
  }
  for (const [index, group] of groups.entries()) {
    const first = group.links[0]
    const row = document.createElement('tr'); row.className = 'phone-row'
    row.append(text('td', (group.label || '手机 ' + (index + 1)) + (group.links.length > 1 ? '（' + group.links.length + ' 条连接）' : '')), text('td', group.deviceIds.size > 1 ? [...group.deviceIds].join(', ') : group.id))
    row.append(text('td', '-'), text('td', '-'), text('td', '已连接 · ' + (first.credentialKind === 'invite' ? '新设备' : '已配对')))
    row.append(text('td', '-'), text('td', time(first.connectedAt)))
    $('hosts').append(row)
  }
  reveal(true)
  drawTopology()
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
window.addEventListener('resize', drawTopology)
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
    const links = operations.selfHostedDirectory.listConnections?.() ?? []
    return context.json({
      v: 1,
      relay: { publicUrl: config.publicUrl, cellUrl: config.cellUrl, role: config.role, uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000) },
      connections: counts,
      links,
      hosts,
      generatedAt: Date.now()
    })
  })
}

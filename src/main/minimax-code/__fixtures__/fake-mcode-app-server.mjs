/**
 * Scripted `mcode app-server --stdio` stand-in for transport and adapter tests.
 */

import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import readline from 'node:readline'

const logFile = process.env.FAKE_MCODE_LOG
const stateFile = process.env.FAKE_MCODE_STATE
const scenario = process.env.FAKE_MCODE_SCENARIO ?? 'basic'
const sessions = new Map(
  stateFile && existsSync(stateFile)
    ? Object.entries(JSON.parse(readFileSync(stateFile, 'utf8')) ?? {})
    : []
)
function saveSessions() {
  if (stateFile) {
    writeFileSync(stateFile, JSON.stringify(Object.fromEntries(sessions)))
  }
}
let streamSeq = 0
let permissionSeq = 0
let permissionsResolved = false
let activeStream = null
let nextRpcId = 0
let childSeq = 0
const children = new Map()

function log(entry) {
  if (logFile) {
    appendFileSync(logFile, `${JSON.stringify(entry)}\n`)
  }
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function notifyTransport(frame) {
  send({ jsonrpc: '2.0', method: 'desktopService/transport', params: { frame } })
}

function sendRpcResult(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function ssePayload(events) {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')
}

function respondFrame(frame, status, body) {
  notifyTransport({ type: 'response-start', id: frame.id, status, headers: {} })
  notifyTransport({ type: 'stream-chunk', id: frame.id, payload: String(body) })
  notifyTransport({ type: 'stream-done', id: frame.id })
}

function respondJson(frame, value, status = 200) {
  respondFrame(frame, status, JSON.stringify(value))
}

function sendSseChunk(id, text) {
  notifyTransport({ type: 'stream-chunk', id, payload: text })
}

function sendSseBase64Chunk(id, text) {
  notifyTransport({
    type: 'stream-chunk',
    id,
    payload: { encoding: 'base64', data: Buffer.from(text, 'utf8').toString('base64') }
  })
}

function finishStream(id) {
  notifyTransport({ type: 'stream-done', id })
}

function modelList() {
  return {
    models: [
      {
        provider_id: 'minimax',
        model_id: 'MiniMax-M3',
        display_name: 'MiniMax M3',
        variant: 'highspeed',
        selected: true,
        enabled: true,
        context_limit: 512000,
        default_effort: 'medium',
        effort_options: ['low', 'medium', 'high']
      },
      {
        provider_id: 'minimax',
        model_id: 'MiniMax-M2.5',
        display_name: 'MiniMax M2.5',
        selected: false,
        enabled: true,
        context_limit: 200000,
        effort_options: ['low', 'high']
      }
    ]
  }
}

function sessionRow(id, workspace) {
  return {
    session: {
      session_id: id,
      agent_name: 'mavis',
      title: 'fake',
      archived: false,
      workspace_dir: workspace
    }
  }
}

function messageStream(frame, sessionId, body) {
  const id = frame.id
  const content = String(body?.content ?? '')
  const turnId = `turn_fake_${++streamSeq}`
  const workspace = sessions.get(sessionId)?.workspace ?? '/tmp'
  let closed = false
  const emit = (event) =>
    sendSseChunk(id, `data: ${JSON.stringify({ data_json: JSON.stringify(event) })}\n\n`)
  const done = (status) => {
    if (closed) {
      return
    }
    closed = true
    if (activeStream?.id === id) {
      activeStream = null
    }
    emit({ type: 'session_status', session_status: { type: status } })
    sendSseChunk(id, `data: ${JSON.stringify({ data_json: '[DONE]' })}\n\n`)
    finishStream(id)
  }
  activeStream = { id, done, sessionId }

  notifyTransport({
    type: 'response-start',
    id,
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  })

  queueMicrotask(() => {
    emit({
      type: 2,
      agent_message: {
        msg_id: 'msg-user-1',
        role: 'user',
        msg_content: content,
        msg_type: 1,
        timestamp: Date.now(),
        turnId
      }
    })
    if (content.includes('HANG')) {
      emit({
        type: 6,
        agent_message_chunk: {
          msg_id: 'msg-assistant-hang',
          role: 'assistant',
          msg_content: 'Working…',
          turn_id: turnId
        }
      })
      return
    }
    if (content.includes('SPAWN')) {
      spawnSubagent(emit, sessionId, turnId, content)
      done('finished')
      return
    }
    const needsPermission = scenario === 'permission' && !permissionsResolved
    if (needsPermission) {
      const permissionId = `perm_${++permissionSeq}`
      pendingPermissions.push({
        request_id: permissionId,
        agent_name: 'mavis',
        session_id: sessionId,
        tool_name: 'bash',
        tool_description: 'Run a command',
        tool_input: { command: 'echo mcode-probe-ok' },
        allow_always_supported: true
      })
      emit({
        type: 6,
        agent_message_chunk: {
          msg_id: 'msg-assistant-1',
          role: 'assistant',
          tool_calls: [
            {
              tool_name: 'bash',
              tool_call_id: 'call_1',
              tool_call_status: 1,
              tool_call_args: JSON.stringify({ command: 'echo mcode-probe-ok' })
            }
          ],
          turn_id: turnId
        }
      })
      return
    }
    const textEvents = ssePayload([
      {
        data_json: JSON.stringify({
          type: 6,
          agent_message_chunk: {
            msg_id: 'msg-assistant-1',
            role: 'assistant',
            msg_content: 'po',
            query_key: turnId
          }
        })
      },
      {
        data_json: JSON.stringify({
          type: 6,
          agent_message_chunk: {
            msg_id: 'msg-assistant-1',
            role: 'assistant',
            msg_content: 'ng',
            finish: true,
            finish_reason: 'stop',
            query_key: turnId
          }
        })
      }
    ])
    // Split one SSE line across chunks and send another as base64, as the app-server may.
    const splitAt = Math.floor(textEvents.length / 2)
    sendSseChunk(id, textEvents.slice(0, splitAt))
    sendSseBase64Chunk(id, textEvents.slice(splitAt))
    emit({
      type: 2,
      agent_message: {
        msg_id: 'msg-assistant-1',
        role: 'assistant',
        msg_type: 1,
        msg_content: 'pong',
        turn_id: turnId,
        usage: {
          total_tokens: 19995,
          context_window: 512000,
          input_tokens: 19805,
          output_tokens: 3,
          cache_read: 187
        },
        context_usage: { contextWindowTokens: 512000, usedTokens: 19997 }
      }
    })
    done('finished')
  })
  void workspace
}

const pendingPermissions = []

function spawnSubagent(emit, parentSessionId, parentTurnId, content) {
  const childId = `mvs_child_${++childSeq}`
  const taskId = `bg_fake_${childSeq}`
  const subTurnId = `turn_task_bg_${taskId}`
  const description = /SPAWN:(.*)$/u.exec(content)?.[1]?.trim() || 'Fake subagent task'
  children.set(childId, {
    parentSessionId,
    taskId,
    subTurnId,
    description,
    polls: 0,
    stopped: false,
    finished: false,
    calls: 0
  })
  emit({
    type: 2,
    agent_message: {
      msg_id: 'msg-assistant-spawn',
      turn_id: parentTurnId,
      role: 'assistant',
      msg_type: 2,
      msg_content: 'Dispatching a subagent.',
      tool_calls: [
        {
          tool_name: 'task',
          tool_call_id: `call_task_${childSeq}`,
          tool_call_status: 2,
          tool_call_args: JSON.stringify({
            description,
            agent_name: 'explore',
            model: 'custom_provider:nas/deepseek-v4.1-flash',
            effort: 'high',
            prompt: 'Inspect the workspace.'
          }),
          tool_call_result_data: JSON.stringify({
            content: [
              {
                type: 'text',
                text: `<task_background task_id="${taskId}" session_id="${childId}" active_child_tasks="1" child_task_limit="15">\nStarted background task ${taskId}.\n</task_background>`
              }
            ],
            details: {
              agent_name: 'explore',
              agent_display_name: 'Explore',
              status: 'started',
              task_id: taskId,
              sub_session_id: childId,
              sub_turn_id: subTurnId,
              active_child_tasks: 1,
              child_task_limit: 15
            }
          })
        }
      ]
    }
  })
  emit({
    type: 2,
    agent_message: {
      msg_id: `subagent-execution:${childId}:${subTurnId}:started`,
      msg_type: 3,
      msg_content: JSON.stringify({
        eventType: 'subagent.execution',
        parent_session_id: parentSessionId,
        child_session_id: childId,
        turn_id: subTurnId,
        status: 'started',
        agent_name: 'explore',
        agent_display_name: 'Explore',
        sub_model: 'custom_provider:nas/deepseek-v4.1-flash',
        parent_model: 'custom_provider:nas-mmx/MiniMax-M4'
      })
    }
  })
}

function childMessages(childId) {
  const child = children.get(childId)
  if (!child) {
    return undefined
  }
  child.polls += 1
  const messages = [
    {
      msg_id: 'msg-user-child-1',
      role: 'user',
      msg_type: 1,
      msg_content: child.description
    },
    {
      msg_id: 'msg-child-1',
      role: 'assistant',
      msg_type: 2,
      thinking_content: 'Looking around the workspace.',
      msg_content: 'Inspecting files.',
      finish_reason: 'toolUse',
      tool_calls: [
        {
          tool_name: 'bash',
          tool_call_id: 'child_call_1',
          tool_call_status: child.finished || child.stopped ? 2 : 1,
          tool_call_args: JSON.stringify({ command: 'ls -la' }),
          tool_call_result_data:
            child.finished || child.stopped
              ? JSON.stringify({ content: [{ type: 'text', text: 'README.md\n' }] })
              : undefined
        }
      ],
      usage: { total_tokens: 1200, context_window: 1000000, input_tokens: 1000, output_tokens: 200 }
    }
  ]
  if (!child.finished && !child.stopped && child.polls >= 2) {
    child.finished = true
  }
  if (child.finished || child.stopped) {
    messages.push({
      msg_id: 'msg-child-2',
      role: 'assistant',
      msg_type: 2,
      msg_content: child.stopped ? 'Stopped.' : 'Done: workspace looks healthy.',
      finish_reason: 'stop',
      usage: { total_tokens: 2400, context_window: 1000000, input_tokens: 2100, output_tokens: 300 }
    })
  }
  return messages
}

function childStatusType(childId) {
  const child = children.get(childId)
  if (!child) {
    return undefined
  }
  return child.stopped ? 3 : child.finished ? 0 : 1
}

function resumePermissionStream() {
  const stream = activeStream
  if (!stream) {
    return
  }
  const emit = (event) =>
    sendSseChunk(stream.id, `data: ${JSON.stringify({ data_json: JSON.stringify(event) })}\n\n`)
  emit({
    type: 6,
    agent_message_chunk: {
      msg_id: 'msg-assistant-1',
      role: 'assistant',
      tool_calls: [
        {
          tool_name: 'bash',
          tool_call_id: 'call_1',
          tool_call_status: 2,
          tool_call_args: JSON.stringify({ command: 'echo mcode-probe-ok' }),
          tool_call_result_data: JSON.stringify({
            content: [{ type: 'text', text: 'mcode-probe-ok\n' }]
          })
        }
      ]
    }
  })
  emit({
    type: 6,
    agent_message_chunk: {
      msg_id: 'msg-assistant-2',
      role: 'assistant',
      msg_content: 'mcode-probe-ok',
      query_key: 'turn'
    }
  })
  emit({
    type: 2,
    agent_message: {
      msg_id: 'msg-assistant-2',
      role: 'assistant',
      msg_type: 1,
      msg_content: 'mcode-probe-ok',
      usage: { total_tokens: 100, context_window: 512000, input_tokens: 90, output_tokens: 10 }
    }
  })
  stream.done('finished')
}

function handleFrame(frame) {
  log({ frame })
  const { method, url, body } = frame
  const parsedBody = body ? JSON.parse(body) : undefined
  const path = String(url ?? '').replace(/^\/minimax-desktop\/api\/v1/, '')
  if (method === 'GET' && path === '/agent') {
    return respondJson(frame, {
      agents: [
        { name: 'mavis', display_name: 'Mavis', agent_role: 'orchestrator' },
        { name: 'explore', display_name: 'Explore', agent_role: 'explore' }
      ]
    })
  }
  if (method === 'GET' && path === '/models/list') {
    return respondJson(frame, modelList())
  }
  if (method === 'POST' && /^\/agent\/[^/]+\/session$/.test(path)) {
    const sessionId = `mvs_fake_${sessions.size + 1}`
    sessions.set(sessionId, { workspace: parsedBody?.workspace_dir ?? '/tmp' })
    saveSessions()
    return respondJson(frame, {
      agent_name: 'mavis',
      session_id: sessionId,
      session: sessionRow(sessionId, parsedBody?.workspace_dir ?? '/tmp').session
    })
  }
  if (method === 'GET' && /^\/session\/[^/]+$/.test(path)) {
    const sessionId = decodeURIComponent(path.split('/')[2])
    if (children.has(sessionId)) {
      return respondJson(frame, {
        session: {
          session_id: sessionId,
          agent_name: 'explore',
          status: { status_type: childStatusType(sessionId) },
          parent_session_id: children.get(sessionId).parentSessionId
        }
      })
    }
    if (!sessions.has(sessionId)) {
      return respondJson(frame, { error: 'not found' }, 404)
    }
    return respondJson(frame, sessionRow(sessionId, sessions.get(sessionId).workspace))
  }
  if (method === 'GET' && /^\/session\/[^/]+\/message(\?.*)?$/.test(path)) {
    const clean = path.split('?')[0]
    const sessionId = decodeURIComponent(clean.split('/')[2])
    const messages = childMessages(sessionId)
    if (!messages) {
      return respondJson(frame, { error: 'not found' }, 404)
    }
    return respondJson(frame, { messages, has_more: false })
  }
  if (method === 'POST' && /^\/session\/[^/]+\/background-tasks\/[^/]+\/stop$/.test(path)) {
    const parts = path.split('/')
    const sessionId = decodeURIComponent(parts[2])
    const taskId = decodeURIComponent(parts[5])
    const entry = [...children.entries()].find(
      ([, child]) => child.parentSessionId === sessionId && child.taskId === taskId
    )
    if (!entry) {
      return respondJson(frame, { error: 'not found' }, 404)
    }
    entry[1].stopped = true
    return respondJson(frame, {
      task: {
        task_id: taskId,
        owner_session_id: sessionId,
        display_name: entry[1].description,
        status: 'canceled'
      }
    })
  }
  if (method === 'POST' && /^\/session\/[^/]+\/message$/.test(path)) {
    const sessionId = decodeURIComponent(path.split('/')[2])
    return messageStream(frame, sessionId, parsedBody)
  }
  if (method === 'POST' && /^\/session\/[^/]+\/abort$/.test(path)) {
    const aborted = decodeURIComponent(path.split('/')[2])
    const child = children.get(aborted)
    if (child) {
      child.stopped = true
    }
    if (activeStream && activeStream.sessionId === aborted) {
      activeStream.done('aborted')
    }
    return respondJson(frame, { success: true })
  }
  if (method === 'GET' && path === '/permission/mode') {
    return respondJson(frame, { mode: 'auto' })
  }
  if (method === 'PUT' && path === '/permission/mode') {
    return respondJson(frame, { mode: parsedBody?.mode ?? 'default' })
  }
  if (method === 'GET' && path === '/permission/requests') {
    return respondJson(frame, { requests: pendingPermissions.splice(0) })
  }
  if (method === 'POST' && /^\/agent\/[^/]+\/permission\/[^/]+\/reply$/.test(path)) {
    log({ permissionReply: parsedBody })
    permissionsResolved = true
    resumePermissionStream()
    return respondJson(frame, { success: true })
  }
  respondJson(frame, { error: `unscripted ${method} ${path}` }, 500)
}

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) {
    return
  }
  let message
  try {
    message = JSON.parse(trimmed)
  } catch {
    return
  }
  log({ rpc: message })
  if (message.method === 'initialize') {
    const id = message.id ?? ++nextRpcId
    return sendRpcResult(id, {
      protocolVersion: 1,
      serverInfo: { name: 'mcode-app-server', title: 'Fake', version: '0.7.4' },
      workspaceDir: '/tmp',
      hostIdentity: { authMode: 'desktop', version: '0.7.4', region: 'cn' },
      capabilities: {
        desktopService: { contract: 'DesktopService', transportProtocolVersion: 2 }
      }
    })
  }
  if (message.method === 'initialized') {
    return
  }
  if (message.method === 'desktopService/transport') {
    const frame = message.params?.frame
    if (frame?.type === 'request') {
      handleFrame(frame)
    }
    return
  }
  if (message.id !== undefined) {
    sendRpcResult(message.id, {})
  }
})

/** Scripted subagent tracks for the fake MiniMax Code app-server. */

export function createFakeSubagents() {
  const children = new Map()
  let childSeq = 0

  function spawn(emit, parentSessionId, parentTurnId, content) {
    const childId = `mvs_child_${++childSeq}`
    const taskId = `bg_fake_${childSeq}`
    const subTurnId = `turn_task_bg_${taskId}`
    const description = /SPAWN:(.*)$/u.exec(content)?.[1]?.trim() || 'Fake subagent task'
    children.set(childId, {
      parentSessionId,
      taskId,
      subTurnId,
      description,
      createdAt: Date.now(),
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

  function messages(childId) {
    const child = children.get(childId)
    if (!child) {
      return undefined
    }
    child.polls += 1
    const listed = [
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
        usage: {
          total_tokens: 1200,
          context_window: 1000000,
          input_tokens: 1000,
          output_tokens: 200
        }
      }
    ]
    if (!child.finished && !child.stopped && child.polls >= 2) {
      child.finished = true
    }
    if (child.finished || child.stopped) {
      listed.push({
        msg_id: 'msg-child-2',
        role: 'assistant',
        msg_type: 2,
        msg_content: child.stopped ? 'Stopped.' : 'Done: workspace looks healthy.',
        finish_reason: 'stop',
        usage: {
          total_tokens: 2400,
          context_window: 1000000,
          input_tokens: 2100,
          output_tokens: 300
        }
      })
    }
    return listed
  }

  function statusType(childId) {
    const child = children.get(childId)
    if (!child) {
      return undefined
    }
    return child.stopped ? 3 : child.finished ? 0 : 1
  }

  function subagentRow(taskId, sessionId, child, childId) {
    const s = statusType(childId)
    return {
      task_id: taskId,
      owner_session_id: sessionId,
      display_name: child.description,
      status: s === 3 ? 5 : s === 0 ? 3 : 1,
      is_deleted: false,
      created_at: child.createdAt ?? 1,
      updated_at: Date.now(),
      started_at: child.createdAt ?? 1,
      ...(s !== 1 ? { ended_at: Date.now() } : {})
    }
  }

  function handleRoute(input) {
    const { method, path, frame, respondJson, sessions, sessionRow } = input
    const clean = path.split('?')[0]
    if (method === 'GET' && /^\/agent\/[^/]+\/session\/tree$/.test(clean)) {
      const agentName = decodeURIComponent(path.split('/')[2])
      const roots = []
      for (const [id, value] of sessions) {
        const base = sessionRow(id, value.workspace).session
        if ((base.agent_name ?? 'mavis') !== agentName) {
          continue
        }
        const child_sessions = [...children.entries()]
          .filter(([, child]) => child.parentSessionId === id)
          .map(([childId, child]) => ({
            session_id: childId,
            agent_name: 'explore',
            title: child.description,
            created_at: child.createdAt ?? 1,
            status: { status_type: statusType(childId) ?? 1 },
            session_kind: 2
          }))
        roots.push({ session: base, child_sessions })
      }
      respondJson(frame, { sessions: roots, has_more: false })
      return true
    }
    if (method === 'GET' && /^\/session\/[^/]+\/background-tasks$/.test(clean)) {
      const sessionId = decodeURIComponent(clean.split('/')[2])
      const items = [...input.backgroundCommands.entries()]
        .filter(([, task]) => task.sessionId === sessionId)
        .map(([taskId, task]) => input.backgroundCommandRow(taskId, task))
      for (const [childId, child] of children) {
        if (child.parentSessionId === sessionId && !child.stopped && !child.finished) {
          items.push(subagentRow(child.taskId, sessionId, child, childId))
        }
      }
      respondJson(frame, { items })
      return true
    }
    if (method === 'GET' && /^\/session\/[^/]+\/background-tasks\/[^/]+$/.test(clean)) {
      const taskId = decodeURIComponent(clean.split('/')[4])
      const task = input.backgroundCommands.get(taskId)
      if (task) {
        respondJson(frame, { task: input.backgroundCommandRow(taskId, task) })
        return true
      }
      const entry = [...children.entries()].find(([, child]) => child.taskId === taskId)
      if (!entry) {
        respondJson(frame, { error: 'not found' }, 404)
        return true
      }
      respondJson(frame, {
        task: subagentRow(taskId, entry[1].parentSessionId, entry[1], entry[0])
      })
      return true
    }
    if (method === 'GET' && (clean === '/runtime/skills' || clean === '/skills')) {
      respondJson(frame, {
        skills: [
          {
            name: 'fake-skill',
            description: 'Fake loaded skill',
            enabled: true,
            location_uri: 'files:///tmp/skills/fake-skill/SKILL.md'
          },
          { name: 'disabled-skill', description: 'Disabled skill', enabled: false },
          { name: 'model', description: 'Collides with model command', enabled: true }
        ],
        has_more: false
      })
      return true
    }
    return false
  }

  return { children, spawn, messages, statusType, handleRoute }
}

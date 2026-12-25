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

  return { children, spawn, messages, statusType }
}

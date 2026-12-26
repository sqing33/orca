/**
 * Auth-pending 503 response for the fake MiniMax Code app-server.
 */

export function isAuthPendingScenario(scenario, authContextNotifications) {
  return (
    scenario === 'auth-pending' || (scenario === 'auth-refresh' && authContextNotifications < 2)
  )
}

export function sendAuthPendingResponse(transport, finish, id) {
  transport({
    type: 'response-start',
    id,
    status: 503,
    headers: { 'content-type': 'application/json' }
  })
  transport({
    type: 'stream-chunk',
    id,
    payload: JSON.stringify({
      sse_error_code: 0,
      code: 503,
      key: 'local_runtime_auth_pending',
      message: 'MCode is waiting for Desktop authentication.'
    })
  })
  finish(id)
}

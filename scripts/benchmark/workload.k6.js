import http from 'k6/http'

// origin and fixture identities come from the local runner over stdin only.
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(target)) throw new Error('Loopback only')
export const options = { discardResponseBodies:true, maxRedirects:0, systemTags:['method','status'] }
export default function () {
  const user = clients[__VU-1]
  const headers = { Cookie:user.cookie, Origin:target }
  const settings = { headers, timeout:'10s' }
  if (writes && __ITER % 20 === 10) {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = phase + '-' + __VU + '-' + __ITER
    http.post(target + '/api/v1/tickets', JSON.stringify({
      membershipId:user.membershipId, subject:'Billing question', description:'My monthly bill looks different.'
    }), settings)
  } else {
    http.get(target + '/api/v1/me/tickets', settings)
  }
}
export function handleSummary(data) {
  return { stdout: JSON.stringify({ elapsed: data.state.testRunDurationMs }) }
}

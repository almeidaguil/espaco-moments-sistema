export default {
  fetch(request: Request): Response {
    const { pathname } = new URL(request.url)

    if (pathname === '/api/health') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response(null, {
          status: 405,
          headers: { Allow: 'GET, HEAD' },
        })
      }

      const headers = { 'Content-Type': 'application/json' }
      const body = request.method === 'HEAD' ? null : JSON.stringify({ status: 'ok' })
      return new Response(body, { headers })
    }

    return Response.json({ error: 'Rota não encontrada.' }, { status: 404 })
  },
}

/**
 * dsh-token-inspector — host half.
 *
 * Serves one read-only HTTP route on the harness web server:
 *   GET /dsh-token-inspector/api?scope=session&session=<id>
 *   GET /dsh-token-inspector/api?scope=all
 *
 * Session events come from the session controller's page API (durable log),
 * so the numbers match what the provider billed. The heavy fold lives in
 * ./attrib.js; this file only handles routing, caching and JSON.
 */

import {
  analyzeEvents,
  combine,
  decodeFile,
  eventsFromText,
  listSessionFiles,
} from './attrib.js'

export const name = 'token-inspector'
export const inject = ['webServer', 'sessionController']

const ROUTE = '/dsh-token-inspector/api'
const ALL_TTL_MS = 30_000

export function apply(ctx) {
  let allCache = null

  const analyzeSession = async (sessionId, signal) => {
    const page = await ctx.sessionController.events(
      { address: { kind: 'session', sessionId }, maxMessages: 1000 },
      signal,
    )
    const events = page.records.map((record) => record?.event ?? record).filter(Boolean)
    if (events.length === 0) throw new Error(`session ${sessionId} has no events`)
    return analyzeEvents(events)
  }

  const scanAll = () => {
    if (allCache && Date.now() - allCache.at < ALL_TTL_MS) return allCache.data
    const files = listSessionFiles()
    const fingerprint = files.map((item) => `${item.mtimeMs}:${item.size}`).join('|')
    if (allCache && allCache.fingerprint === fingerprint) {
      allCache.at = Date.now()
      return allCache.data
    }
    const reports = []
    for (const item of files) {
      try {
        reports.push(analyzeEvents(eventsFromText(decodeFile(item.file))))
      } catch {
        // a truncated or foreign log should not break the whole dashboard
      }
    }
    const data = combine(reports, files.length)
    allCache = { at: Date.now(), fingerprint, data }
    return data
  }

  const reply = (res, status, payload) => {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    res.end(JSON.stringify(payload))
  }

  const handler = async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        reply(res, 405, { ok: false, error: 'method not allowed' })
        return
      }
      const url = new URL(req.url ?? '/', 'http://localhost')
      const scope = url.searchParams.get('scope') === 'all' ? 'all' : 'session'
      const sessionId = url.searchParams.get('session') ?? ''
      const controller = new AbortController()
      const abort = () => controller.abort()
      req.on('close', abort)

      if (scope === 'all') {
        reply(res, 200, { ok: true, scope: 'all', generatedAt: new Date().toISOString(), ...scanAll() })
        return
      }
      if (!sessionId) {
        reply(res, 400, { ok: false, error: 'query parameter "session" is required for scope=session' })
        return
      }
      const data = await analyzeSession(sessionId, controller.signal)
      reply(res, 200, { ok: true, scope: 'session', sessionId, generatedAt: new Date().toISOString(), ...data })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      reply(res, 502, { ok: false, error: message })
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: ROUTE, handler }))
}

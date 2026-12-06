/**
 * Per-plugin token attribution for DSH sessions.
 *
 * Model: provider usage is exact for one model call (one step). The prompt of a
 * step is composed of the system prompt, the tool schemas advertised by the
 * request header, and every message produced before the step. Each segment is
 * priced at a fixed four characters per token, then the whole session is
 * calibrated with k = billed input tokens / estimated prompt tokens, so the
 * per-owner numbers sum to what the provider actually billed.
 *
 * Cached reads are spread over the previous step's composition (that is the
 * prefix that got served from cache), uncached input pays for this step's
 * growth, and any growth overflow becomes a cache-miss bucket.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const MAX_SCAN_FILES = 30

/** Tool name to owning plugin package. */
export const OWNERS = {
  acp_cache: 'billion-context', acp_status: 'billion-context', acp_read_original_image: 'billion-context',
  compress: 'billion-context', decompress: 'billion-context', search_context: 'billion-context',
  read: 'dsh-tool-fs', write: 'dsh-tool-fs', edit: 'dsh-tool-fs', read_image: 'dsh-tool-fs',
  glob: 'dsh-tool-fs-search', grep: 'dsh-tool-fs-search',
  pwsh: 'dsh-tool-pwsh', bash: 'dsh-tool-bash', skill: 'dsh-tool-skill', present: 'dsh-tool-present',
  web_fetch: 'dsh-tool-web', web_search: 'dsh-tool-web',
  subagent: 'dsh-tool-subagent', subagent_fork: 'dsh-tool-subagent', list_subagent_models: 'dsh-tool-subagent',
  workflow: 'dsh-tool-workflow',
  list_agents: 'dsh-tool-subagent-control', send_message: 'dsh-tool-subagent-control', wait_agent: 'dsh-tool-subagent-control',
  job_kill: 'dsh-tool-jobs', job_list: 'dsh-tool-jobs', job_output: 'dsh-tool-jobs',
  todo_write: 'dsh-tool-todo', ask_user_question: 'dsh-tool-ask-user',
  create_goal: 'dsh-tool-goal', get_goal: 'dsh-tool-goal', update_goal: 'dsh-tool-goal',
  plugin_manager: 'dsh-plugin-manager', working_directory: 'dsh-tool-working-directory',
  load_workspace_dependencies: 'dsh-tool-workspace-dependencies',
  schedule_create: 'dsh-tool-schedule', schedule_edit: 'dsh-tool-schedule',
  schedule_list: 'dsh-tool-schedule', schedule_view: 'dsh-tool-schedule', schedule_delete: 'dsh-tool-schedule',
  gm_record: 'graph-memory', gm_search: 'graph-memory', gm_stats: 'graph-memory', gm_status: 'graph-memory',
  qqbot_send_file: '@tencent-connect/dsh-qqbot',
}

/** @param name - tool name from a request header or tool call. */
export function ownerOf(name) {
  if (typeof name !== 'string' || name.length === 0) return 'other'
  return OWNERS[name] ?? (name.startsWith('mcp__') ? `mcp:${name.split('__')[1]}` : 'other')
}

const keyOf = (turn, step) => `${String(turn ?? 0)}:${String(step ?? 0)}`
const blockChars = (block) => (typeof block?.text === 'string' ? block.text.length : 0)
  + (typeof block?.thinking === 'string' ? block.thinking.length : 0)
  + (typeof block?.text !== 'string' && typeof block?.thinking !== 'string' ? JSON.stringify(block ?? '').length : 0)
const contentChars = (content) => (Array.isArray(content) ? content.reduce((a, b) => a + blockChars(b), 0) : 0)

/** Decode the multi-frame zstd session log into its JSONL text. */
export function decodeFile(file) {
  const buf = fs.readFileSync(file)
  const offsets = []
  let at = 0
  while ((at = buf.indexOf(ZSTD_MAGIC, at)) !== -1) { offsets.push(at); at += 4 }
  const parts = []
  for (let i = 0; i < offsets.length; i++) {
    const end = i + 1 < offsets.length ? offsets[i + 1] : buf.length
    try { parts.push(zlib.zstdDecompressSync(buf.subarray(offsets[i], end))) } catch { /* torn tail frame */ }
  }
  return Buffer.concat(parts).toString('utf8')
}

/** Parse a decoded log into events, skipping unreadable lines. */
export function eventsFromText(text) {
  const out = []
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue
    try { out.push(JSON.parse(line)) } catch { /* skip */ }
  }
  return out
}

const categoryOf = (owner) => {
  if (owner.startsWith('inject:')) return '注入上下文'
  if (owner === 'user') return '用户输入'
  if (owner === 'core:system-prompt') return '系统提示词'
  if (owner === 'core:assistant-output') return '模型输出(历史)'
  if (owner.startsWith('unknown')) return '缓存失效/未知'
  return '插件'
}

/**
 * Attribute one session's provider usage to prompt segments.
 * @param events - committed session events.
 * @returns totals, per-owner rows, per-tool rows, per-step rows and the footprint.
 */
export function analyzeEvents(events) {
  const steps = new Map()
  const calls = new Map()
  const results = new Map()
  const assistant = new Map()
  const injections = []
  let systemChars = 0
  let schemaChars = 0
  let schemaByTool = new Map()
  let lastSchema = new Map()

  for (const ev of events) {
    if (!ev || typeof ev.type !== 'string') continue
    const d = ev.data ?? {}
    if (ev.type === 'system/message') {
      systemChars += contentChars(d.message?.content)
    } else if (ev.type === 'request/header') {
      const next = new Map()
      let total = 0
      for (const tool of d.header?.tools ?? []) {
        const len = JSON.stringify(tool).length
        next.set(tool.name, len)
        total += len
      }
      if (next.size > 0) { schemaByTool = next; schemaChars = total; lastSchema = next }
    } else if (ev.type === 'step/start') {
      const key = keyOf(d.turn, d.step)
      if (!steps.has(key)) steps.set(key, { key, turn: d.turn, step: d.step, input: 0, read: 0, write: 0, output: 0 })
    } else if (ev.type === 'assistant/message') {
      const key = keyOf(d.turn, d.step)
      const usage = d.usage ?? {}
      const step = steps.get(key) ?? { key, turn: d.turn, step: d.step, input: 0, read: 0, write: 0, output: 0 }
      step.input += usage.inputTokens ?? 0
      step.read += usage.cacheReadTokens ?? 0
      step.write += usage.cacheWriteTokens ?? 0
      step.output += usage.outputTokens ?? 0
      steps.set(key, step)
      assistant.set(key, (assistant.get(key) ?? 0) + contentChars(d.message?.content))
    } else if (ev.type === 'tool/call') {
      calls.set(d.callId, { name: d.name, argChars: (d.arguments ?? '').length, key: keyOf(d.turn, d.step) })
    } else if (ev.type === 'tool/result') {
      const id = d.toolCallId ?? d.message?.source?.callId
      results.set(id, {
        chars: contentChars(d.content ?? d.message?.content),
        key: keyOf(d.turn, d.step),
      })
    } else if (ev.type === 'user/message') {
      const kind = d.source?.kind ?? d.message?.source?.kind ?? 'user'
      injections.push({ kind, chars: contentChars(d.content ?? d.message?.content), key: keyOf(d.turn, d.step) })
    }
  }

  const ordered = [...steps.values()].sort((a, b) => (a.turn - b.turn) || (a.step - b.step))
  const total = ordered.reduce((a, s) => ({
    input: a.input + s.input, read: a.read + s.read, write: a.write + s.write, output: a.output + s.output,
  }), { input: 0, read: 0, write: 0, output: 0 })

  const posOf = new Map(ordered.map((s, idx) => [s.key, idx]))
  const rawComps = ordered.map((_, idx) => {
    const comp = new Map()
    const add = (owner, chars) => { if (chars > 0) comp.set(owner, (comp.get(owner) ?? 0) + chars) }
    add('core:system-prompt', systemChars)
    for (const [name, len] of schemaByTool) add(ownerOf(name), len)
    for (const inj of injections) {
      const pos = posOf.get(inj.key)
      if (pos !== undefined && pos < idx) add(inj.kind === 'user' ? 'user' : `inject:${inj.kind}`, inj.chars)
    }
    for (const call of calls.values()) {
      const pos = posOf.get(call.key)
      if (pos !== undefined && pos < idx) add(ownerOf(call.name), call.argChars)
    }
    for (const [id, result] of results) {
      const pos = posOf.get(result.key)
      if (pos !== undefined && pos < idx) add(ownerOf(calls.get(id)?.name), result.chars)
    }
    for (const [key, chars] of assistant) {
      const pos = posOf.get(key)
      if (pos !== undefined && pos < idx) add('core:assistant-output', chars)
    }
    return comp
  })

  const estimatedPromptTokens = rawComps.reduce((a, comp) => a + [...comp.values()].reduce((x, y) => x + y, 0), 0) / 4
  const billedInput = total.input + total.read
  const k = estimatedPromptTokens > 0 ? billedInput / estimatedPromptTokens : 1

  const perOwner = new Map()
  const bump = (owner, field, value) => {
    if (!value) return
    const entry = perOwner.get(owner) ?? { owner, read: 0, input: 0, miss: 0, output: 0, calls: 0 }
    entry[field] += value
    perOwner.set(owner, entry)
  }

  const perTool = new Map()
  const toolBump = (name, field, value) => {
    if (!name) return
    const entry = perTool.get(name) ?? { name, owner: ownerOf(name), calls: 0, argChars: 0, resultChars: 0 }
    entry[field] += value
    perTool.set(name, entry)
  }
  for (const call of calls.values()) toolBump(call.name, 'calls', 1)
  for (const [id, result] of results) toolBump(calls.get(id)?.name, 'resultChars', result.chars)
  for (const call of calls.values()) toolBump(call.name, 'argChars', call.argChars)

  const stepRows = []
  let prev = new Map()
  ordered.forEach((step, idx) => {
    const comp = new Map([...rawComps[idx]].map(([owner, chars]) => [owner, (chars / 4) * k]))
    const prevSum = [...prev.values()].reduce((a, b) => a + b, 0)
    if (step.read > 0) {
      if (prevSum > 0) for (const [owner, v] of prev) bump(owner, 'read', step.read * (v / prevSum))
      else bump('unknown (no prior snapshot)', 'read', step.read)
    }
    const growth = new Map()
    let growthSum = 0
    for (const [owner, v] of comp) {
      const delta = v - (prev.get(owner) ?? 0)
      if (delta > 0) { growth.set(owner, delta); growthSum += delta }
    }
    if (step.input > 0) {
      const covered = Math.min(step.input, growthSum)
      if (covered > 0) for (const [owner, v] of growth) bump(owner, 'input', covered * (v / growthSum))
      const residual = step.input - covered
      if (residual > 0) {
        if (prevSum > 0) for (const [owner, v] of prev) bump(owner, 'miss', residual * (v / prevSum))
        else bump('unknown (no prior snapshot)', 'miss', residual)
      }
    }
    let outChars = assistant.get(step.key) ?? 0
    const argByOwner = new Map()
    for (const call of calls.values()) {
      if (call.key !== step.key) continue
      outChars += call.argChars
      const owner = ownerOf(call.name)
      argByOwner.set(owner, (argByOwner.get(owner) ?? 0) + call.argChars)
      bump(owner, 'calls', 1)
    }
    if (step.output > 0 && outChars > 0) {
      for (const [owner, chars] of argByOwner) bump(owner, 'output', step.output * (chars / outChars))
      const textChars = assistant.get(step.key) ?? 0
      if (textChars > 0) bump('core:assistant-output', 'output', step.output * (textChars / outChars))
    }
    prev = comp
    stepRows.push({
      turn: step.turn, step: step.step, billed: step.input + step.read + step.write,
      output: step.output, calls: [...calls.values()].filter(c => c.key === step.key).length,
    })
  })

  const schemaTotals = new Map()
  for (const [name, len] of lastSchema) {
    const owner = ownerOf(name)
    schemaTotals.set(owner, (schemaTotals.get(owner) ?? 0) + len / 4)
  }

  const rows = [...perOwner.values()].map(entry => ({
    owner: entry.owner,
    category: categoryOf(entry.owner),
    read: entry.read,
    input: entry.input,
    miss: entry.miss,
    output: entry.output,
    calls: entry.calls,
    billed: entry.read + entry.input + entry.miss,
    schemaTokens: schemaTotals.get(entry.owner) ?? 0,
  }))
  rows.sort((a, b) => b.billed - a.billed + (b.output - a.output))
  const rowsTotal = rows.reduce((a, r) => a + r.billed, 0)

  const lastComp = rawComps[rawComps.length - 1] ?? new Map()
  const lastTotal = [...lastComp.values()].reduce((a, b) => a + b, 0) / 4
  const footprint = [...lastComp.entries()]
    .map(([owner, chars]) => ({ owner, tokens: (chars / 4) * k, share: lastTotal > 0 ? (chars / 4) / lastTotal : 0 }))
    .sort((a, b) => b.tokens - a.tokens)

  return {
    steps: ordered.length,
    totals: {
      uncached: total.input,
      cached: total.read,
      write: total.write,
      billed: total.input + total.read + total.write,
      output: total.output,
    },
    calibration: k,
    schemaTokens: schemaChars / 4,
    systemTokens: systemChars / 4,
    owners: rows,
    ownersTotal: rowsTotal,
    tools: [...perTool.values()].map(t => ({ name: t.name, owner: t.owner, calls: t.calls, argTokens: t.argChars / 4, resultTokens: t.resultChars / 4 }))
      .sort((a, b) => b.calls - a.calls),
    footprint,
    stepList: stepRows,
  }
}

/** Aggregate several analyzed sessions into one report (tokens already calibrated per session). */
export function combine(reports, sessions) {
  const owners = new Map()
  const tools = new Map()
  const totals = { uncached: 0, cached: 0, write: 0, billed: 0, output: 0 }
  let steps = 0
  let schemaTokens = 0
  let systemTokens = 0
  const footprint = new Map()
  const stepList = []
  for (const report of reports) {
    steps += report.steps
    schemaTokens += report.schemaTokens
    systemTokens += report.systemTokens
    for (const key of Object.keys(totals)) totals[key] += report.totals[key]
    for (const row of report.owners) {
      const entry = owners.get(row.owner) ?? { ...row, billed: 0, read: 0, input: 0, miss: 0, output: 0, calls: 0, schemaTokens: 0 }
      entry.billed += row.billed
      entry.read += row.read
      entry.input += row.input
      entry.miss += row.miss
      entry.output += row.output
      entry.calls += row.calls
      entry.schemaTokens = Math.max(entry.schemaTokens, row.schemaTokens)
      owners.set(row.owner, entry)
    }
    for (const tool of report.tools) {
      const entry = tools.get(tool.name) ?? { name: tool.name, owner: tool.owner, calls: 0, argTokens: 0, resultTokens: 0 }
      entry.calls += tool.calls
      entry.argTokens += tool.argTokens
      entry.resultTokens += tool.resultTokens
      tools.set(tool.name, entry)
    }
    for (const item of report.footprint) footprint.set(item.owner, (footprint.get(item.owner) ?? 0) + item.tokens)
  }
  const rows = [...owners.values()].sort((a, b) => b.billed - a.billed + (b.output - a.output))
  const ownersTotal = rows.reduce((a, r) => a + r.billed, 0)
  const footprintTotal = [...footprint.values()].reduce((a, b) => a + b, 0)
  return {
    steps,
    totals,
    calibration: null,
    schemaTokens,
    systemTokens,
    owners: rows,
    ownersTotal,
    tools: [...tools.values()].sort((a, b) => b.calls - a.calls),
    footprint: [...footprint.entries()].map(([owner, tokens]) => ({ owner, tokens, share: footprintTotal > 0 ? tokens / footprintTotal : 0 }))
      .sort((a, b) => b.tokens - a.tokens),
    stepList,
    sessions,
  }
}

const sessionsRoot = () => path.join(os.homedir(), '.dsh', 'sessions')

/** Enumerate session log files, newest first. */
export function listSessionFiles(root = sessionsRoot()) {
  const out = []
  const walk = (dir, depth) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < 2) walk(full, depth + 1)
      } else if (entry.name === 'session.v4.jsonl.zstd') {
        try {
          const stat = fs.statSync(full)
          out.push({ file: full, mtimeMs: stat.mtimeMs, size: stat.size })
        } catch { /* unreadable */ }
      }
    }
  }
  walk(root, 0)
  out.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return out.slice(0, MAX_SCAN_FILES)
}

/** Analyze every known session log and combine the results. */
export function scanAllSessions(root = sessionsRoot()) {
  const files = listSessionFiles(root)
  const reports = []
  for (const item of files) {
    try { reports.push(analyzeEvents(eventsFromText(decodeFile(item.file)))) } catch { /* skip corrupt log */ }
  }
  return combine(reports, files.length)
}

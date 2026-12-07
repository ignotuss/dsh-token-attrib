/**
 * dsh-token-inspector — client half.
 *
 * One surface, read-only: a "Token 消耗明细" conversation view tab with the per-plugin
 * dashboard. The composer keeps DSH's built-in usage stats, so this plugin does not
 * add a second dock pill.
 *
 * The numbers are fetched from the host route registered in ./index.js.
 */
window.__ModuleLoader__.load({
  id: 'dsh-token-inspector',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const ROUTE = '/dsh-token-inspector/api'

    const fmt = (value) => {
      const n = Number(value) || 0
      if (Math.abs(n) >= 1e9) return `${(n / 1e9).toFixed(2)}B`
      if (Math.abs(n) >= 1e6) return `${(n / 1e6).toFixed(2)}M`
      if (Math.abs(n) >= 1e3) return `${(n / 1e3).toFixed(1)}K`
      return String(Math.round(n))
    }
    const pct = (value) => `${((Number(value) || 0) * 100).toFixed(1)}%`

    const muted = { opacity: 0.62 }
    const num = { fontVariantNumeric: 'tabular-nums', textAlign: 'right', whiteSpace: 'nowrap' }
    const card = {
      background: 'rgba(127,127,127,0.07)',
      border: '1px solid rgba(127,127,127,0.18)',
      borderRadius: 10,
      padding: '10px 12px',
    }
    const button = (active) => ({
      cursor: 'pointer',
      fontSize: 12,
      lineHeight: '18px',
      padding: '1px 10px',
      borderRadius: 999,
      border: '1px solid rgba(127,127,127,0.28)',
      background: active ? 'rgba(59,130,246,0.22)' : 'transparent',
      color: 'inherit',
    })

    const useReport = (sessionId, scope) => {
      const [state, setState] = React.useState({ loading: true, error: null, data: null })
      const [nonce, setNonce] = React.useState(0)
      React.useEffect(() => {
        let cancelled = false
        setState((prev) => ({ loading: true, error: prev.error, data: prev.data }))
        const query = scope === 'all'
          ? `${ROUTE}?scope=all`
          : `${ROUTE}?scope=session&session=${encodeURIComponent(sessionId)}`
        fetch(query, { headers: { accept: 'application/json' } })
          .then((response) => response.json())
          .then((body) => {
            if (cancelled) return
            if (!body || body.ok === false) throw new Error(body?.error ?? 'request failed')
            setState({ loading: false, error: null, data: body })
          })
          .catch((error) => {
            if (!cancelled) setState({ loading: false, error: String(error?.message ?? error), data: null })
          })
        return () => { cancelled = true }
      }, [sessionId, scope, nonce])
      return [state, () => setNonce((value) => value + 1)]
    }

    const StatCard = (label, value, hint) => h('div', { style: card },
      h('div', { style: { fontSize: 11, ...muted } }, label),
      h('div', { style: { fontSize: 18, fontWeight: 600, ...num, textAlign: 'left' } }, value),
      hint ? h('div', { style: { fontSize: 10, ...muted } }, hint) : null,
    )

    const OwnersTable = (data) => {
      const total = data.ownersTotal || data.totals.billed || 1
      const rows = data.owners.slice(0, 16)
      return h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
        h('thead', null,
          h('tr', { style: { textAlign: 'left', ...muted } },
            h('th', { style: { padding: '4px 6px', fontWeight: 500 } }, '来源 / 插件'),
            h('th', { style: { padding: '4px 6px', fontWeight: 500, ...num } }, '计费 token'),
            h('th', { style: { padding: '4px 6px', fontWeight: 500, width: '28%' } }, '占比'),
            h('th', { style: { padding: '4px 6px', fontWeight: 500, ...num } }, '调用'),
            h('th', { style: { padding: '4px 6px', fontWeight: 500, ...num } }, '输出 token'),
          )),
        h('tbody', null, rows.map((row) => h('tr', { key: row.owner, style: { borderTop: '1px solid rgba(127,127,127,0.12)' } },
          h('td', { style: { padding: '4px 6px' } },
            h('div', { style: { fontFamily: 'ui-monospace, monospace' } }, row.owner),
            h('div', { style: { fontSize: 10, ...muted } }, row.category),
          ),
          h('td', { style: { padding: '4px 6px', ...num } }, fmt(row.billed)),
          h('td', { style: { padding: '4px 6px' } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
              h('div', { style: { flex: 1, height: 6, borderRadius: 3, background: 'rgba(127,127,127,0.16)', overflow: 'hidden' } },
                h('div', { style: { width: `${Math.min(100, (row.billed / total) * 100)}%`, height: '100%', background: row.owner === 'core:assistant-output' ? '#8b5cf6' : row.owner === 'core:system-prompt' ? '#f59e0b' : '#3b82f6' } }),
              ),
              h('span', { style: { fontSize: 10, ...muted, width: 44, textAlign: 'right' } }, pct(row.billed / total)),
            )),
          h('td', { style: { padding: '4px 6px', ...num } }, row.calls ? String(row.calls) : '—'),
          h('td', { style: { padding: '4px 6px', ...num } }, row.output ? fmt(row.output) : '—'),
        ))),
      )
    }

    const ToolsTable = (data) => h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
      h('thead', null, h('tr', { style: { textAlign: 'left', ...muted } },
        h('th', { style: { padding: '4px 6px', fontWeight: 500 } }, '工具'),
        h('th', { style: { padding: '4px 6px', fontWeight: 500 } }, '插件'),
        h('th', { style: { padding: '4px 6px', fontWeight: 500, ...num } }, '调用'),
        h('th', { style: { padding: '4px 6px', fontWeight: 500, ...num } }, '入参 tok'),
        h('th', { style: { padding: '4px 6px', fontWeight: 500, ...num } }, '结果 tok'),
      )),
      h('tbody', null, data.tools.filter((tool) => tool.calls > 0).slice(0, 24).map((tool) => h('tr', { key: tool.name, style: { borderTop: '1px solid rgba(127,127,127,0.12)' } },
        h('td', { style: { padding: '4px 6px', fontFamily: 'ui-monospace, monospace' } }, tool.name),
        h('td', { style: { padding: '4px 6px', ...muted } }, tool.owner),
        h('td', { style: { padding: '4px 6px', ...num } }, String(tool.calls)),
        h('td', { style: { padding: '4px 6px', ...num } }, fmt(tool.argTokens)),
        h('td', { style: { padding: '4px 6px', ...num } }, fmt(tool.resultTokens)),
      ))),
    )

    const StepsTable = (data) => {
      const rows = [...(data.stepList || [])].sort((a, b) => b.billed - a.billed).slice(0, 20)
      return h('table', { style: { width: '100%', borderCollapse: 'collapse', fontSize: 12 } },
        h('thead', null, h('tr', { style: { textAlign: 'left', ...muted } },
          h('th', { style: { padding: '4px 6px', fontWeight: 500 } }, '轮次.步'),
          h('th', { style: { padding: '4px 6px', fontWeight: 500, ...num } }, '计费输入'),
          h('th', { style: { padding: '4px 6px', fontWeight: 500, ...num } }, '输出'),
          h('th', { style: { padding: '4px 6px', fontWeight: 500, ...num } }, '工具调用'),
        )),
        h('tbody', null, rows.map((row) => h('tr', { key: `${row.turn}:${row.step}`, style: { borderTop: '1px solid rgba(127,127,127,0.12)' } },
          h('td', { style: { padding: '4px 6px', fontFamily: 'ui-monospace, monospace' } }, `${row.turn}:${row.step}`),
          h('td', { style: { padding: '4px 6px', ...num } }, fmt(row.billed)),
          h('td', { style: { padding: '4px 6px', ...num } }, fmt(row.output)),
          h('td', { style: { padding: '4px 6px', ...num } }, String(row.calls)),
        ))),
      )
    }

    /** Full dashboard in its own conversation view. */
    function TokenView(props) {
      const sessionId = props?.sessionId
      const [scope, setScope] = React.useState('session')
      const [state, refresh] = useReport(sessionId, scope)
      const data = state.data
      const head = h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 } },
        h('div', { style: { fontSize: 15, fontWeight: 600 } }, 'Token 消耗明细'),
        h('div', { style: { fontSize: 11, ...muted, flex: 1 } },
          data ? (scope === 'all' ? `${data.sessions} 个会话 · ${data.steps} 步` : `会话 ${String(sessionId).slice(0, 8)} · ${data.steps} 步`) : '读取中…'),
        h('button', { style: button(scope === 'session'), onClick: () => setScope('session') }, '本会话'),
        h('button', { style: button(scope === 'all'), onClick: () => setScope('all') }, '全部会话'),
        h('button', { style: button(false), onClick: refresh }, '刷新'),
      )

      if (state.error) {
        return h('div', { style: { padding: '18px 22px', overflow: 'auto', height: '100%' } },
          head,
          h('div', { style: { ...card, borderColor: 'rgba(239,68,68,0.45)', color: '#ef4444', fontSize: 12 } }, state.error),
          h('div', { style: { fontSize: 11, ...muted, marginTop: 8 } }, '提示：本页面读取的是会话日志；若会话刚创建还没有日志，请先发一条消息再刷新。'),
        )
      }
      if (!data) return h('div', { style: { padding: '18px 22px', fontSize: 12, ...muted } }, '读取中…')

      const totals = data.totals
      const hit = totals.billed > 0 ? totals.cached / totals.billed : 0
      return h('div', { style: { padding: '16px 20px 40px', overflow: 'auto', height: '100%', boxSizing: 'border-box' } },
        head,
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(132px, 1fr))', gap: 8, marginBottom: 14 } },
          StatCard('计费输入', fmt(totals.billed), scope === 'all' ? '各会话分别校准后汇总' : `校准系数 k ≈ ${Number(data.calibration ?? 0).toFixed(2)}`),
          StatCard('未缓存输入', fmt(totals.uncached), '按新内容定价'),
          StatCard('缓存读', fmt(totals.cached), `命中 ${pct(hit)} · 约占 ${pct(hit)} 的输入`),
          StatCard('输出', fmt(totals.output), '模型生成'),
          StatCard('步数', String(data.steps), scope === 'all' ? `${data.sessions} 个会话` : '本会话'),
          StatCard('每步 schema', fmt(data.schemaTokens), '所有已注册工具定义之和'),
        ),
        h('div', { style: { fontSize: 12, fontWeight: 600, margin: '4px 0 6px' } }, '按插件 / 提示词来源'),
        h('div', { style: { ...card, padding: '4px 8px', marginBottom: 14 } }, OwnersTable(data)),
        h('details', { style: { fontSize: 12, marginBottom: 12 } },
          h('summary', { style: { cursor: 'pointer', fontWeight: 600 } }, '工具明细（调用次数、入参与返回体）'),
          h('div', { style: { ...card, padding: '4px 8px', marginTop: 6 } }, ToolsTable(data)),
        ),
        h('details', { style: { fontSize: 12, marginBottom: 12 } },
          h('summary', { style: { cursor: 'pointer', fontWeight: 600 } }, '最贵的 20 步'),
          h('div', { style: { ...card, padding: '4px 8px', marginTop: 6 } }, StepsTable(data)),
        ),
        h('div', { style: { fontSize: 11, ...muted, lineHeight: 1.6 } },
          '估算方法：把每一步的 prompt 拆成系统提示词、工具 schema、历史消息（用户输入 / 注入上下文 / 工具入参与结果 / 模型输出），按 4 字符 ≈ 1 token 估价，再用该会话实际计费输入校准，因此各行之和等于真实账单。',
          '缓存读按“上一步的完整 prompt”分摊（缓存命中的就是那段前缀），未缓存输入优先分摊到本步新增内容，剩余部分记为该步的缓存未命中。工具调用与返回体按工具名归属到注册它的插件；系统提示词与模型输出单独成行。',
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // Full dashboard as its own conversation view tab.
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: 'token-inspector',
          order: 1,
          label: () => 'Token 消耗明细',
          inject: (sessionId) => ({ sessionId }),
        }, TokenView))
      },
    }
  },
})

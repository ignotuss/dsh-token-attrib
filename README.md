# dsh-token-inspector

[![npm](https://img.shields.io/npm/v/dsh-token-inspector.svg)](https://www.npmjs.com/package/dsh-token-inspector)
[![license](https://img.shields.io/npm/l/dsh-token-inspector.svg)](./LICENSE)

**English** | [简体中文](./README.zh-CN.md)

Per-plugin token attribution for [DeepSeek Harness](https://github.com/deepseek-ai) sessions:
see where your billed tokens actually went — which plugin, which tool, which prompt segment,
and which step.

## What it answers

- This session billed 1.6M tokens — how much did each plugin cost?
- A plugin was never called, so why is it 15% of the bill? (Its tool schema is re-sent in every prompt.)
- Which step was the most expensive? How many times was a `read` file re-read afterwards?
- With a 95% cache hit rate, what did caching actually save, and where did the remaining uncached input go?

## Install

Requires DSH `0.1.x` or newer; works in the desktop app and under `dsh web` (the web client bundle is
included via `platform: web`).

Ask the agent inside DSH to run (or use the plugin manager UI):

```text
plugin_manager({ action: "install_bundle", target: "dsh-token-inspector" })
```

For local development, point it at a directory:

```text
plugin_manager({ action: "install_bundle", target: "C:\\path\\to\\dsh-token-inspector" })
```

Installation writes into the current profile's `dsh.profile.bundles` and survives restarts.

## Usage

- **"Token 消耗明细" (Token usage breakdown) tab** at the top of a session: the full dashboard
  - billed input / uncached input / cache reads / output / steps / per-step schema cost
  - billed-cost ranking by plugin and prompt source (switch to "All sessions" for a cross-session total)
  - per-tool breakdown: calls, argument tokens, result tokens
  - the 20 most expensive steps
- Composer-area usage numbers come from DSH itself; this plugin does not duplicate them.

Read-only host endpoint:

```text
GET /dsh-token-inspector/api?scope=session&session=<sessionId>
GET /dsh-token-inspector/api?scope=all
```

## Data and attribution model

Data comes from the persisted session log (`SessionController.events` paged API); token counts come
from the provider usage reported for every model call (`inputTokens` / `cacheReadTokens` /
`cacheWriteTokens` / `outputTokens`).

Each step's prompt = system prompt + all tool schemas from the request header + every message produced
so far (user input, injected context, tool arguments/results, model output). Segments are estimated at
4 characters ≈ 1 token and then calibrated with the session-level factor
`k = actual billed input / estimated input`, so the per-source rows add up to the real bill.

- Cache reads: allocated over the *previous* step's composition — that is the prefix that got cached.
- Uncached input: allocated to this step's growth first; the overflow is reported as a cache miss.
- Tool calls and results: attributed by tool name to the plugin package that registers it (a built-in
  DSH tool → package map is bundled).
- System prompt and model output history each get their own row (`core:*`).

## Known limitations

- The 4-characters-per-token estimate undercounts Chinese text and JSON schemas; calibration only
  affects the relative shares between sources, never the total.
- The system prompt is priced as one block and cannot be split into `tool:*` sections — the log only
  keeps the assembled text.
- "Registered but never called" schema cost is priced from the request header definitions; tools hidden
  by `restrict()` are excluded.
- A brand-new session may still have an empty log; send one message and refresh.

## Development

Plain ESM, no build step, no third-party runtime dependencies (React is supplied by the DSH client runtime).

```text
lib/index.js     host half: registers /dsh-token-inspector/api, reads session events, caches aggregates
lib/attrib.js    multi-frame zstd decode, event folding, per-source attribution, cross-session merge
lib/client.js    client half: the "Token 消耗明细" view (conversation.view slot)
cordis.patch.yml bundle insertion
```

After installation, editing `lib/client.js` inside DSH hot-replaces the client module; host-side changes
need the plugin restarted.

## License

[MIT](./LICENSE) © Ignotus

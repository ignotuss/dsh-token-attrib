# dsh-token-attrib

[![npm](https://img.shields.io/npm/v/dsh-token-attrib.svg)](https://www.npmjs.com/package/dsh-token-attrib)
[![license](https://img.shields.io/npm/l/dsh-token-attrib.svg)](./LICENSE)

**按插件 / 提示词来源归因 DeepSeek Harness（DSH）会话的 token 消耗。**

Per-plugin token attribution for [DeepSeek Harness](https://github.com/deepseek-ai) sessions:
see where your billed tokens actually went — which plugin, which tool, which prompt segment,
and which step.

## 它回答什么问题

- 这次会话 160 万计费 token，分别花在哪些插件上？
- 某个插件一次都没调用，为什么还占 15%？（它注册的工具 schema 每一步都随 prompt 重发）
- 哪一步最贵？`read` 读进来的文件后面又被重读了多少次？
- 缓存命中 95% 到底省了多少，剩下的未缓存输入花在哪？

## 安装

要求：DSH `0.1.x` 及以上，桌面端或 `dsh web` 均可（Web 端需要 `platform: web` 的 client bundle，本包已包含）。

在 DSH 里让 agent 执行（或使用插件管理界面）：

```text
plugin_manager({ action: "install_bundle", target: "dsh-token-attrib" })
```

本地开发时也可以直接指向目录：

```text
plugin_manager({ action: "install_bundle", target: "C:\\path\\to\\dsh-token-attrib" })
```

安装会写入当前 profile 的 `dsh.profile.bundles`，重启后依然生效。

## 使用

- 会话顶部的 **「Token 统计」** 标签页：完整看板
  - 计费输入 / 未缓存输入 / 缓存读 / 输出 / 步数 / 每步 schema 成本
  - 按插件 / 提示词来源的计费排行（可切「全部会话」跨会话汇总）
  - 工具明细：调用次数、入参 token、返回体 token
  - 最贵的 20 步
- 输入框区域的用量统计沿用 DSH 自带的，本插件不重复显示。

宿主接口（只读）：

```text
GET /dsh-token-attrib/api?scope=session&session=<sessionId>
GET /dsh-token-attrib/api?scope=all
```

## 数据与算法

数据来自持久会话日志（`SessionController.events` 分页接口），token 取自每次模型调用返回的
provider usage（`inputTokens` / `cacheReadTokens` / `cacheWriteTokens` / `outputTokens`）。

每一步的 prompt 组成 = 系统提示词 + 请求头里的全部工具 schema + 此前产生的所有消息
（用户输入、注入上下文、工具入参/结果、模型输出）。各段按 4 字符 ≈ 1 token 估价，再用会话级
系数 `k = 实际计费输入 / 估价总输入` 校准，因此按来源分解的行之和等于真实账单。

- 缓存读：按“上一步的完整 prompt 组成”分摊——缓存命中的正是那段前缀。
- 未缓存输入：优先分摊到本步新增内容，溢出部分记为该步“缓存未命中”。
- 工具调用与返回体：按工具名归到注册它的插件包（内置了 DSH 工具 → 包名映射表）。
- 系统提示词、模型输出历史：各占一行（`core:*`）。

## 已知限制

- 按 4 字符/token 估价，对中文和 JSON schema 会低估；校准后只影响“各来源之间的相对比例”，
  不影响总账。
- 系统提示词按整段计价，无法再细分到 `tool:*` 小节——日志里只保存拼接后的全文。
- “未调用但注册了 schema”的成本按请求头中的定义计价；被 `restrict()` 隐藏的工具不计。
- 会话日志刚创建时可能为空，先发一条消息再刷新。

## 开发

纯 ESM，无构建步骤、无第三方运行时依赖（React 由 DSH 客户端运行时提供）。

```text
lib/index.js     host 半：注册 /dsh-token-attrib/api，读会话事件并缓存全量汇总
lib/attrib.js    多帧 zstd 解码、事件折叠、按来源归因、跨会话合并
lib/client.js    客户端：「Token 统计」视图（conversation.view 槽位）
cordis.patch.yml bundle 插入声明
```

安装后在 DSH 宿主内直接改 `lib/client.js` 即可热替换客户端模块；host 半改动需要重启插件。

## License

[MIT](./LICENSE) © Ignotus

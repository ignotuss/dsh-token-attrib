# Changelog

## 0.1.2 — 2026-12-07

更名版本，功能不变。

- 包名 `dsh-token-attrib` → `dsh-token-inspector`（旧包已标记 deprecated，指向本包）。
- 视图标题与标签页改为「Token 消耗明细」（英文界面显示 Token usage breakdown）。
- 宿主路由改为 `/dsh-token-inspector/api`，bundles 条目 id 改为 `token-inspector`。

## 0.1.1 — 2026-12-06

文档版本，无运行时改动。

- README 默认改为英文（npm 页面显示英文），中文版移到 `README.zh-CN.md`，两版顶部互相切换。
- 补充英文的安装、使用、归因算法与限制说明。

## 0.1.0 — 2026-12-06

首个可用版本。

- 按插件 / 提示词来源归因 DSH 会话 token：系统提示词、每个工具 schema、每个工具调用与返回体、注入上下文、模型输出历史。
- 会话级校准：`k = 实际计费输入 / 4 字符估价`，保证按来源分解之和等于 provider 报告的计费输入。
- 缓存读按上一步 prompt 组成分摊；未缓存输入优先分摊到本步新增内容，溢出记为缓存未命中。
- 宿主路由 `GET /dsh-token-attrib/api`：`scope=session`（单会话）与 `scope=all`（跨会话，30 秒缓存）。
- 客户端在会话视图注册「Token 统计」标签页：指标卡、插件排行、工具明细、最贵 20 步。
- 兼容 DSH 桌面端与 `dsh web`；不修改会话、不写任何日志，只读。

---
title: 管理 Coding Agent 上下文
description: CVSA 五层知识路由、子项目 AGENTS.md 与按需技能清单、自主与人工把关边界以及 reviewed 复核规则。
docType: how-to
---

*Updated 2026-12-15.* 在开发或重构改变系统行为、目录结构、契约或命令入口后，按以下规则维护知识库、`AGENTS.md` 与 `.agents/skills/`，保证人类贡献者与 Coding Agent 始终读取同一份准确上下文。

## 五层单一归属路由

每条工程事实只归属一个最贴近执行层的单一宿主，其余位置只保留链接，避免多处复制后互相漂移：

| 优先级 | 归属层 | 承载内容 |
| :--- | :--- | :--- |
| 1 | 源码、TypeScript 类型、Biome/`fanee` 校验、测试与 GitHub Issue | 可自动强制的接口与行为契约、具体代码逻辑以及进行中的任务状态。 |
| 2 | `apps/docs/content/` | 耐用的系统架构、跨包规约、编号 ADR、产品决策、外部技术参考与术语表。 |
| 3 | `.agents/skills/` | 按任务阶段按需加载的操作步骤、验证清单与高频失误防护。 |
| 4 | 子项目 `AGENTS.md` 与根目录 `AGENTS.md` | 子模块局部硬约束与全仓最短入口路由，不堆砌长篇手册。 |
| 5 | 用户全局规则与个人偏好 | 与仓库无关的对话回复语气、排版习惯与个人偏好。 |

## 子项目 `AGENTS.md` 与技能清册

根目录 [`AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/AGENTS.md) 仅声明全仓安全红线、协调者边界与路由索引，也是全仓子项目 `AGENTS.md` 与按需技能的实时索引入口。进入任意子目录工作前，子代理必须先读取对应的子项目 `AGENTS.md`：

- **`apps/`**：[`apps/backend/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/apps/backend/AGENTS.md)、[`apps/crawler/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/apps/crawler/AGENTS.md)、[`apps/deploy/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/apps/deploy/AGENTS.md)、[`apps/docs/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/apps/docs/AGENTS.md)、[`apps/embedding/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/apps/embedding/AGENTS.md)、[`apps/web/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/apps/web/AGENTS.md)。
- **`packages/`**：[`packages/authentication/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/packages/authentication/AGENTS.md)、[`packages/catalog/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/packages/catalog/AGENTS.md)、[`packages/contracts/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/packages/contracts/AGENTS.md)、[`packages/db/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/packages/db/AGENTS.md)、[`packages/env/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/packages/env/AGENTS.md)、[`packages/logger/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/packages/logger/AGENTS.md)、[`packages/network-scheduler/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/packages/network-scheduler/AGENTS.md)、[`packages/observability/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/packages/observability/AGENTS.md)、[`packages/snapshot-db/AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/packages/snapshot-db/AGENTS.md)。

仓库在 `.agents/skills/` 下维护按需加载的技能包（实时清单以根目录 [`AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/AGENTS.md) 为准），其中协调者仅加载 `orchestration`、`jujutsu-vcs`、`github-pr-workflow` 与 `response-style`，其余领域与工程技能由对应子代理按任务阶段加载：

| 类别 | 技能名称 |
| :--- | :--- |
| 架构、设计、评审与性能 | `orchestration`、`engineering-design`、`engineering-workflow`、`codebase-review`、`perf-diagnosis` |
| 验证、版本控制、PR 与文档 | `verify-and-test`、`jujutsu-vcs`、`github-pr-workflow`、`docs-authoring` |
| 摩擦复盘、指令修订与回复风格 | `friction-review`、`improve-instructions`、`response-style` |
| 子系统领域技能 | `backend-catalog`、`crawler-and-snapshot`、`web-app`、`deploy-and-ops` |

## 自主执行与人工确认边界

- 经源码或运行输出证实的实现事实、变更后的目录路径与命令、子系统当前状态、已验证的外部接口约束，以及已批准任务范围内的可逆工程默认项，可直接就地更新。
- 远程部署、修改数据库 Schema 或迁移脚本、破坏性数据操作、执行 `push`/`merge`/`rebase`，以及改动 `decisions/`、`products/decisions/`、`specs/` 或 `plans/` 中已拍板的结论，必须先经维护者确认。
- 在决策、路线图与参考文档中记录时间敏感结论时，注明 `*Recorded YYYY-MM-DD.*` 或 `*Updated YYYY-MM-DD.*`，并写明当时约束与复审条件。

## `reviewed: true` 是人工复核标记而非编辑锁

frontmatter 中的 `reviewed: true` 表示页面已由人类维护者逐字确认，它用于提示“下次人工复核需要看哪些改动”，而不是禁止 Agent 修正过时内容。编辑文档时必须遵守两条硬性约束：

1. 新建或编辑任何文档页面时，禁止添加 `reviewed: true`。
2. 发现带 `reviewed: true` 的页面与代码事实存在漂移时，应直接就地修正内容，并同步从 frontmatter 中删除 `reviewed: true`，让改动在后续人工评审中清晰可见。

## 验证文档与链接有效性

完成文档增删、目录调整或 `meta.json` 修改后，在仓库根目录依次执行以下命令验证类型、静态构建与格式：

```bash
bun run --cwd apps/docs types:check
bun run --cwd apps/docs build
bun run ci
```

如果修改涉及顶层分区或页面重命名，还需同步核对根目录 `AGENTS.md`、子项目 `AGENTS.md` 与 `.agents/skills/` 中的文档路径链接是否依然有效。

## 相关文档

- [人机工程协作实践](/zh/engineering/practices/agent-collaboration)：沟通摩擦损耗模型、双节奏反馈回路与多代理分工原则。
- [信息架构与文档类型](./content-types.md)：frontmatter 字段定义、顶层分区与 Fumadocs 链接语法。
- [写作风格与排版规范](./style.md)：写作语气、禁用表达清单、标点与 MDX 安全规则。

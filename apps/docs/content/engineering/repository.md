---
title: 仓库布局
description: CVSA Monorepo 的四层顶层目录边界、应用与共享包职责、仅类型服务契约桥以及本地测试隔离约定。
docType: reference
---

*Updated 2026-12-14.* CVSA 采用 Bun Workspaces 与 Turborepo 管理所有可部署服务与共享领域包。顶层配置文件（`package.json`、`turbo.json`、`biome.json`、`fanee.config.ts`、`docker-compose.yml` 与 `Dockerfile`）统一协调全仓的构建、类型验证、测试与本地容器编排。

## 顶层目录与职责边界

仓库严格按运行产物形态划分四类代码与资源目录，避免运行时依赖互相渗透（详见 [ADR 0011](/zh/decisions/0011-monorepo-boundaries-and-type-only-service-contracts)）：

| 目录 | 职责边界 |
| :--- | :--- |
| `apps/` | 仅放可独立运行或独立部署的进程实体（Web、主后端 API、爬虫、向量推理、部署守护进程与文档站），应用间禁止声明运行时工作区依赖。 |
| `packages/` | 仅放供多个应用复用的纯库包，涵盖共享契约、数据库 Schema、编目逻辑、权限、无状态网络调度与观测封装，不含独立常驻 HTTP 服务入口。 |
| `scripts/` | 仅放面向开发者本机执行的一次性 CLI 辅助脚本，不作为线上服务运行时依赖。 |
| `locale/` | 由 `@fanee/tools` 管理的跨应用编译期多语言词条（MF2 格式，按模块命名空间组织）。 |
| `model/` | 爬虫分类模型（`akari` ONNX）与嵌入模型权重目录，不纳入常规代码构建。 |
| `.agents/` | 仓库级按需技能包（`.agents/skills/`），配合根目录 [`AGENTS.md`](https://github.com/project-cvsa/cvsa/blob/main/AGENTS.md)（实时索引）与各子项目 `AGENTS.md` 提供分层上下文。 |
| `.github/` | GitHub Actions CI、文档站部署（Cloudflare Pages）与增量镜像发布工作流。 |

## 应用服务 (`apps/`)

每个应用位于 `apps/` 下的独立目录，声明各自的运行脚本与工作区依赖，并配备独立的 `AGENTS.md` 说明局部约束：

| 目录 | 运行框架与核心职责 |
| :--- | :--- |
| `apps/backend` | 主后端 REST API（Elysia，前缀 `/v2`），提供编目读写、认证会话、邀请码管理、爬虫代理控制面，以及基于 BullMQ 的 search outbox 同步工人。 |
| `apps/crawler` | Bilibili 视频发现、时序快照采集与里程碑追踪守护进程（Elysia 控制面 `/v2` + BullMQ），内含父进程串行、子进程隔离的 ONNX `akari` 分类器与 SigNoz PromQL 查询客户端。 |
| `apps/web` | 前台浏览与管理控制台（Astro SSR + SolidJS + UnoCSS + `@fanee/*`），通过仅类型别名 `@api-contract` 与 Eden Treaty 客户端调用主后端。 |
| `apps/embedding` | 独立的向量嵌入 HTTP 推理服务，为 Meilisearch 混合搜索提供文本向量计算，通过仅类型别名 `@embedding-contract` 暴露路由类型。 |
| `apps/deploy` | 宿主机纯 TypeScript 部署守护进程与 CI 变更规划器（`src/plan.ts`），保持 `.env` 只读并按受影响服务计算需重建的容器镜像。 |
| `apps/docs` | 项目用户手册与工程知识库站点（Next.js + Fumadocs），输出静态站点与 `/llms.txt`。 |

## 共享包 (`packages/`)

共享包通过 `workspace:*` 协议被上层应用引用，各包职责保持正交，除基础配置包外均配有独立 `AGENTS.md`：

| 包目录 | 包名 | 职责说明 |
| :--- | :--- | :--- |
| `packages/contracts` | `@cvsa/contracts` | 跨服务共享的 Zod Schema、DTO 类型导出（`z.infer`）、`AppError` 与 `ErrorCodeEnum`。 |
| `packages/catalog` | `@cvsa/catalog` | 曲目（Song）、创作者（Artist）、歌手（Singer）、创作角色（ArtistRole）与引擎（Engine）领域服务、仓储与 Meilisearch 封装。 |
| `packages/authentication` | `@cvsa/authentication` | Better Auth 兼容认证表集成、Argon2id 密码散列、数据库会话解析、邀请码服务（`InvitationService`）与 CASL 字段级权限策略（`defineAbilityFor`）。 |
| `packages/db` | `@cvsa/db` | 主库（PostgreSQL 18）Drizzle Schema（划分 `core`、`meta`、`platform`、`auth` 四个 Schema）、Bun SQL 客户端与迁移脚本。 |
| `packages/snapshot-db` | `@cvsa/snapshot-db` | 时序快照与发现库（TimescaleDB / PG 17）Drizzle Schema、30 天超表维护脚本（`ensure-timescale.ts`）与扩展隔离设置。 |
| `packages/network-scheduler` | `@cvsa/network-scheduler` | 面向爬虫的无状态网络调度层，提供基于 `redis-cache` 的跨窗口限速、单次请求故障切换与直连/HTTP 代理适配器。 |
| `packages/env` | `@cvsa/env` | 基于 `@t3-oss/env-core` 的环境变量强类型校验（`env` 与 `crawlerEnv`）及按 `NODE_ENV` 派生的默认连接串。 |
| `packages/logger` | `@cvsa/logger` | Pino 结构化日志封装，自动注入当前 OpenTelemetry Trace Context。 |
| `packages/observability` | `@cvsa/observability` | OpenTelemetry SDK 初始化（Traces、Metrics、Logs）与 `traceTask` Span 追踪辅助函数。 |
| `packages/typescript-config` | `@cvsa/typescript-config` | 全仓复用的基础 `tsconfig` 配置预设。 |

## 跨应用仅类型契约桥

为防止客户端或上游服务把另一应用的运行时代码和数据库驱动卷入构建产物，跨应用接口类型不通过 `package.json` 的 `workspace:*` 依赖传递，而是结合两层机制完成：

- **`@cvsa/contracts`**：承载所有共享 Zod Schema、错误码与运行时配置定义，作为运行时与编译期共用契约包。
- **`@api-contract` 与 `@embedding-contract`**：通过 `tsconfig.json` 路径别名仅导出对应 Elysia 服务的路由类型（如 `apps/backend/src/apiContract.ts`），配合 `import type` 与 `verbatimModuleSyntax` 杜绝按值导入。增量构建规划器 [`apps/deploy/src/plan.ts`](https://github.com/project-cvsa/cvsa/blob/main/apps/deploy/src/plan.ts) 显式登记对应的类型级联关系（`crawler -> backend -> web`），确保接口变更触发下游重建。

## 本地环境模板与运行时隔离

仓库通过 `.env.example` 与子包模板文件管理本地配置，实际 `.env` 与 `.env.test` 文件均在 `.gitignore` 中排除。

| 模板文件 | 适用范围 |
| :--- | :--- |
| [`.env.example`](https://github.com/project-cvsa/cvsa/blob/main/.env.example) | 根目录 Compose 端口映射、数据库凭据、Better Auth 密钥、Meilisearch 密钥与部署镜像参数。 |
| [`apps/backend/.env.example`](https://github.com/project-cvsa/cvsa/blob/main/apps/backend/.env.example) / `.env.test.example` | 后端开发与测试环境变量。 |
| [`apps/crawler/.env.example`](https://github.com/project-cvsa/cvsa/blob/main/apps/crawler/.env.example) | 爬虫本地运行与测试环境变量。 |
| [`apps/web/.env.example`](https://github.com/project-cvsa/cvsa/blob/main/apps/web/.env.example) | 前端服务端与公开 API 地址配置。 |
| [`packages/db/.env.example`](https://github.com/project-cvsa/cvsa/blob/main/packages/db/.env.example) / `.env.test.example` | `drizzle-kit` CLI 执行主库迁移与推送时的连接配置。 |

运行时与测试环境的隔离规则如下：

- `@cvsa/env` 根据 `NODE_ENV` 自动选择默认库。当 `NODE_ENV=test` 时，默认连接 `cvsa_test`（5432 端口）与 `cvsa_snapshot_test`（5433 端口），否则默认连接 `cvsa` 与 `cvsa_snapshot`。显式设置的 `DATABASE_URL` 或 `SNAPSHOT_DATABASE_URL` 会覆盖默认值。
- 爬虫测试运行时将 BullMQ 队列前缀设为 `cvsa-test-<pid>`，避免并发测试或本地开发队列消息互相干扰，正常运行时前缀为 `bull`。

## 相关文档

- [0011: Monorepo 目录职责边界与仅类型服务契约桥](/zh/decisions/0011-monorepo-boundaries-and-type-only-service-contracts)
- [开发者指南](./guide.md)：环境准备、依赖服务启动与常用 Turborepo 命令。
- [系统架构](./architecture.md)：后端分层架构、前后端类型边界与数据流向。
- [管理 Coding Agent 上下文](./how-we-docs/context-for-agents.md)：子项目 `AGENTS.md` 与按需技能包的路由说明（实时清单见根目录 `AGENTS.md`）。

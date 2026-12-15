---
title: 架构决策记录 (ADR)
description: 记录 CVSA 中跨越模块边界、改变数据模型或难以逆转的工程架构决策。
docType: explanation
---

*Updated 2026-12-14.* CVSA 的长期工程约束、数据存储边界与运行时取舍统一记录为编号架构决策记录。每份记录写明当时面对的约束、最终方案、取舍代价与复审条件，便于后续贡献者与 Coding Agent 在重构前理解既有边界。

已接受的决策记录保持不可变。如果后续演进推翻了某项早期决策，应新增一份更高编号的 ADR 声明替代关系，并将旧文档标记为 `status: deprecated`，而不是直接改写历史结论。产品交互与运营边界的拍板决策另见 [产品与运营决策](/zh/products/decisions)。

## 系统架构与数据层

| 编号 | 决策主题 | 记录日期 | 核心选择 |
| :--- | :--- | :--- | :--- |
| [0001](./0001-dual-database-postgres-and-timescaledb.md) | 编目主库与时序追踪库双库隔离 | 2026-11-27 | `@cvsa/db`（PG 18）与 `@cvsa/snapshot-db`（TimescaleDB PG 17）物理隔离 |
| [0002](./0002-layered-architecture-contracts-and-eden.md) | 后端三层架构、共享契约与 Eden 通信 | 2026-11-27 | `Handler -> Service -> Repository`、`@cvsa/contracts` Zod 契约与 `@api-contract` |
| [0003](./0003-auth-casl-and-invitation-onboarding.md) | Better Auth 兼容存储、CASL 与邀请制 | 2026-11-27 | 兼容表结构、单角色模型、CASL 字段策略与邀请码核销 |
| [0009](./0009-drizzle-orm-bun-sql-and-service-bundling.md) | 统一 Drizzle ORM、Bun SQL 与服务打包 | 2026-10-31 | 双库统一 Drizzle 1.0 RC + `bun-sql`、`bigint: true`、多阶段 `bun build` |
| [0010](./0010-timescaledb-30-day-chunks-and-latest-snapshot-table.md) | TimescaleDB 30 天分块与最新快照表 | 2026-11-06 | 30 天 chunk、`latest_video_snapshot` 触发器、查询必带时间下界 |
| [0011](./0011-monorepo-boundaries-and-type-only-service-contracts.md) | Monorepo 边界与仅类型服务契约桥 | 2026-10-30 | `apps/`/`packages/`/`scripts/`/`locale/` 分层与 `@api-contract` 仅类型桥接 |

## 爬虫调度与可观测性

| 编号 | 决策主题 | 记录日期 | 核心选择 |
| :--- | :--- | :--- | :--- |
| [0005](./0005-dual-layer-annotation-curation.md) | 双层视频标注策展与淘汰元数据留存 | 2026-11-27 | 拆分 `video_annotation` 与 `video_curation`，保留淘汰元数据短路复抓 |
| [0006](./0006-runtime-discovery-feature-flags.md) | 发现与调度开关收敛至运行时配置 | 2026-11-27 | 4 项发现开关合入 `CrawlerExecutionConfig`，5 秒热更新 |
| [0007](./0007-stateless-network-scheduler-and-redis-rate-limiting.md) | 无状态网络调度层与 Redis 跨窗口限速 | 2026-11-02 | 拒绝有状态熔断与 `queue.pause()`，保留 `redis-cache` 限速与 8000ms 超时 |
| [0008](./0008-dual-redis-isolation-and-bullmq-invariants.md) | 双 Redis 隔离与 BullMQ 队列不变量 | 2026-10-30 | `redis` 与 `redis-cache` 物理拆分，固化背压、阻塞超时与保留红线 |
| [0013](./0013-otel-signoz-promql-observability.md) | OpenTelemetry 上报与 SigNoz PromQL 查询 | 2026-11-06 | 单一 OTel 上报与 PromQL 自适应降采样，拒绝进程内自建 TSDB |
| [0014](./0014-discovery-metadata-hygiene-and-search-rover-ledger.md) | 发现元数据洁净、搜索账本与隔离分类 | 2026-11-01 | 禁止预插浅层元数据、10 分钟窗口账本与父进程单飞子进程分类器 |
| [0015](./0015-tracking-urgency-and-fixed-window-eta.md) | 追踪抢占优先级与固定时间窗 ETA | 2026-11-02 | 局部重试保原作业、紧急抢占、多档固定时间窗速率与同事务里程碑 |

## Web 与发布体系

| 编号 | 决策主题 | 记录日期 | 核心选择 |
| :--- | :--- | :--- | :--- |
| [0004](./0004-compile-time-i18n-with-fanee.md) | 基于 fanee 的编译期国际化与域名路由 | 2026-11-27 | `virtual:fanee` 编译注入、按页裁剪孤岛载荷与域名语言路由 |
| [0012](./0012-incremental-deploy-and-minimal-compose-defaults.md) | 增量部署编排与最小化 Compose 默认配置 | 2026-11-08 | 只读 `.env`、`override.yml` 合并、失效闭合 `plan.ts` 与最小 PG 参数 |
| [0016](./0016-design-system-tokens-and-generic-fanee-boundary.md) | Web 设计系统 Token 与 fanee 通用边界 | 2026-11-03 | `cn()`/`cva()` 语义 token、三档控件高度与框架无关的 `fanee` 边界 |

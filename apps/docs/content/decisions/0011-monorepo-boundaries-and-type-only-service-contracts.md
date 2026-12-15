---
title: "0011: Monorepo 目录职责边界与仅类型服务契约桥"
description: 确立 apps、packages、scripts 与 locale 四层目录边界，通过 @cvsa/contracts 与仅类型别名解耦应用间依赖。
docType: explanation
---

*Recorded 2026-10-30.* CVSA 在 Monorepo 中严格区分可部署进程（`apps/`）、共享库（`packages/`）、本地工具脚本（`scripts/`）与多语言词条（`locale/`），应用之间禁止声明运行时工作区依赖，跨服务类型共享统一走 `@cvsa/contracts` 与仅类型 `tsconfig` 路径别名。

## 背景

随着主后端、爬虫、Web 前端、向量推理、部署编排与文档站陆续进入同一代码仓库，如果把共享库放进 `apps/` 或让 `apps/web` 直接在 `package.json` 中依赖 `apps/backend`，会立即引发两类问题：一是客户端构建可能意外打包进数据库驱动和服务端逻辑，二是 Turborepo 任务图会产生虚假的跨应用构建耦合，导致微小的无关改动触发全链条重编。

## 决策

- `apps/` 仅存放独立运行或独立部署的进程实体，目前包括 `web`、`backend`、`crawler`、`embedding`、`deploy` 与 `docs`。
- `packages/` 仅存放供多个应用复用的纯库包（如 `@cvsa/contracts`、`@cvsa/db`、`@cvsa/catalog`、`@cvsa/authentication`、`@cvsa/network-scheduler`、`@cvsa/env`、`@cvsa/logger` 与 `@cvsa/observability`），不得在其中定义独立的常驻 HTTP 服务入口。
- `scripts/` 仅存放面向开发者本机执行的一次性辅助工具脚本，不作为线上服务运行时依赖。
- `locale/` 集中存放由 `fanee` 管理的跨应用多语言词条。
- 跨应用契约分为两层传递。共享数据模型、Zod Schema 与错误码放在 `@cvsa/contracts`，而 Elysia 路由实例类型通过仅类型 `tsconfig` 别名（如 `@api-contract` 与 `@embedding-contract`）配合 `import type` 与 `verbatimModuleSyntax` 暴露，应用间不添加 `workspace:*` 运行时依赖。

## 影响与复审条件

目录职责清晰后，任何开发者都能根据产物形态直接判断代码归属，客户端打包也不会泄露服务端代码。因为仅类型别名不在 `package.json` 依赖图中体现，增量发布规划器（`apps/deploy/src/plan.ts`）必须显式维护跨服务的类型级联规则（例如 `crawler` 变更触发 `backend`，`backend` 变更触发 `web`）。

如果未来某一独立服务拆分至独立仓库维护，可将对应的仅类型契约别名替换为发布到私有注册表的声明包或版本化 Schema 包。

## 相关文档

- [0002: 后端三层架构、共享 Zod 契约与 Eden 类型安全通信](./0002-layered-architecture-contracts-and-eden.md)
- [0012: 增量部署编排与最小化 Compose 默认配置](./0012-incremental-deploy-and-minimal-compose-defaults.md)
- [仓库布局](/zh/engineering/repository)

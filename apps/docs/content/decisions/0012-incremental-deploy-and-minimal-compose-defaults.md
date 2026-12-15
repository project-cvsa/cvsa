---
title: "0012: 增量部署编排与最小化 Compose 默认配置"
description: 采用纯 TypeScript 的 apps/deploy 守护进程、不可变 .env 约束、失效闭合的变更规划器以及精简的 docker-compose.yml 默认参数。
docType: explanation
---

*Recorded 2026-11-08.* CVSA 以纯 TypeScript 编写的 `apps/deploy` 守护进程替代手写 `deploy.sh` 脚本，保持宿主机 `.env` 严格只读，并在 [`docker-compose.yml`](https://github.com/project-cvsa/cvsa/blob/main/docker-compose.yml) 中仅保留 PostgreSQL 与 TimescaleDB 启动必需的最少参数。

## 背景

早期通过 Shell 脚本改写 `.env` 中的镜像标签来推进发布，既容易在并发部署或异常中断时留下半更新的配置，又难以安全保留宿主机定制的外部网络（如 `signoz-net`）或资源覆盖。此外，仓库曾尝试提交静态 `docker/config/*.conf` 覆盖默认 `postgresql.conf`，一旦遗漏 `listen_addresses = '*'` 或带入与宿主机内存不匹配的猜测性 `-c` 参数，就会导致容器间无法建连或数据库拒绝启动。

在 CI 侧，如果每次推送都无条件重建四个业务镜像，会浪费大量构建时间。相反，如果按宽松白名单跳过构建，又可能漏掉共享配置或跨服务契约变更。

## 决策

- `apps/deploy` 作为宿主机部署守护进程运行，始终以只读方式消费 `.env`。每个服务的 `sha-<12>` 镜像标签仅在 `docker compose up --wait` 健康就绪后深度合并写入 `docker-compose.override.yml`，保留宿主机既有覆盖项（如 `signoz-net`），随后仅定向清理过期的 `sha-*` 镜像。
- [`apps/deploy/src/plan.ts`](https://github.com/project-cvsa/cvsa/blob/main/apps/deploy/src/plan.ts) 采用失效闭合的增量规划策略。仅对明确列出的非代码路径跳过发布，将 `locale/**` 及所有位于 `apps/` 与 `packages/` 之外的改动视为全局影响触发全服务重建，其余改动结合 `turbo ls --affected` 依赖图并显式叠加仅类型契约级联（`crawler -> backend -> web`）。
- `docker-compose.yml` 中的 `db` 与 `snapshot-db` 仅保留启动必需的 `-c listen_addresses=*` 与 `-c shared_preload_libraries=...`，拒绝向仓库提交整份覆盖式 `postgresql.conf` 或猜测性调优标志。宿主机专属的内存和连接数调优统一放入宿主机维护的 `docker-compose.override.yml`。
- 数据库容器就绪校验命令显式连接 Compose 服务名（`-h db`、`-h snapshot-db`）而非 `127.0.0.1`，确保监听地址配置生效后才宣告就绪。

## 影响与复审条件

部署流程实现了按服务粒度独立升级、零 `.env` 污染与可重复的 CI 变更裁决，同时避免了容器网络监听失效这类隐蔽启动故障。代价是任何新增跨服务仅类型契约引用，都必须在 `plan.ts` 中同步登记级联边，否则对应下游镜像不会被自动重建。

如果部署规模扩展至多节点编排系统（如 Kubernetes 或 Nomad），需要用集群原生的滚动发布与配置清单替代 `docker-compose.override.yml` 合并机制，但失效闭合的镜像构建规划原则仍应保留。

## 相关文档

- [0011: Monorepo 目录职责边界与仅类型服务契约桥](./0011-monorepo-boundaries-and-type-only-service-contracts.md)
- [CI/CD 与增量镜像部署参考](/zh/references/ci-cd-and-deployment)

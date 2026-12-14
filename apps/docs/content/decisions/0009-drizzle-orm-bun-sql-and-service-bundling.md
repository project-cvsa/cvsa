---
title: "0009: 统一 Drizzle ORM、Bun SQL 驱动与服务打包策略"
description: 在双库统一采用 Drizzle ORM 1.0 RC 与 drizzle-orm/bun-sql 替代 Prisma，约定长迁移连接参数及按服务多阶段 bun build 产物边界。
docType: explanation
---

*Recorded 2026-10-31.* `@cvsa/db` 与 `@cvsa/snapshot-db` 统一采用 Drizzle ORM 1.0 RC 与 `drizzle-orm/bun-sql` 原生驱动，以迁移文件作为 DDL 单一事实来源，并在容器构建阶段通过多阶段 `bun build` 为各后端服务产出精简运行时包。

## 背景

仓库早期曾试用 Prisma 8 RC，但其原生引擎与生成产物导致干净安装的 `node_modules` 体积高达 4.1 GB，且难以直接表达 TimescaleDB 超表、部分索引与复杂原生 SQL 片段。另一种备选方案是混用 Drizzle 管表结构、Kysely 写查询，但这会让同一仓库长期维护两套查询构建器与类型映射体系。

在容器交付层面，直接把完整工作区 `node_modules` 拷贝进每个运行镜像会导致镜像臃肿且拉取缓慢，而把原生 C++ 插件强行打入单文件 bundle 又会在运行时触发动态库加载失败。

## 决策

- 全仓双数据库包统一采用 Drizzle ORM 1.0 RC 搭配 `drizzle-orm/bun-sql`，不再引入 Prisma 或 Drizzle 与 Kysely 双栈方案。切换到统一 Drizzle 栈后，干净安装的 `node_modules` 从 4.1 GB 缩减至 1.7 GB。
- 初始化 `new SQL(...)` 客户端时必须显式传入 `bigint: true`，防止 Bun 忽略后续修改而把 `int8` 主键与 Bilibili `aid` 退化为字符串。
- `@cvsa/snapshot-db` 在 Drizzle 配置中强制声明 `schemaFilter: ["public"]`，保护 TimescaleDB 内部 `_timescaledb_*` Schema 不被误删。
- 生产变更遵循迁移优先原则，已提交的 SQL 迁移目录是 DDL 单一事实来源。执行迁移与超表维护脚本时必须传入 `idleTimeout: 0`，避免在百万行以上大表创建 GIN 索引等耗时超过 60 秒的语句中途断连。
- 容器构建在 [`Dockerfile`](https://github.com/project-cvsa/cvsa/blob/main/Dockerfile) 中按服务执行多阶段 `bun build` 打包，仅将 `onnxruntime-node`、`sharp`、`opencc` 与 `header-generator` 等原生或动态资源依赖声明为 external。

## 影响与复审条件

统一数据访问栈消除了跨包语法切换成本与巨型引擎依赖，迁移连接参数约束也直接预防了大表 DDL 超时中断。开发者新增任何依赖本地动态链接库或运行时数据文件的第三方包时，必须同步将其加入对应服务的 external 清单并在容器内验证启动。

如果未来 Bun 原生 SQL 驱动出现影响生产稳定性的协议缺陷，或 Drizzle 正式版发布带来驱动层接口变化，应按单次专项升级复审驱动封装，但不改变全仓单一 ORM 原则。

## 相关文档

- [0001: 编目主库 (PostgreSQL) 与时序追踪库 (TimescaleDB) 双库隔离](./0001-dual-database-postgres-and-timescaledb.md)
- [TimescaleDB 与 Drizzle 运维边界](/zh/references/timescaledb-and-drizzle)

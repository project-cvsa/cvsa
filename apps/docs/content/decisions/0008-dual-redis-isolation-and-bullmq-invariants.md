---
title: "0008: 双 Redis 隔离与 BullMQ 队列不变量"
description: 将队列持久化 Redis 与缓存限速 Redis 物理拆分，并确立 BullMQ 背压计数、阻塞连接超时与完成态任务保留三条硬约束。
docType: explanation
---

*Recorded 2026-10-30.* CVSA 将原本共享的单个 Redis 拆分为职责独立的 `redis`（BullMQ 专用）与 `redis-cache`（缓存与限速专用），同时固化三条 BullMQ 运行不变量以防止队列堆积、阻塞断连与管理界面数据缺失。

## 背景

在单 Redis 阶段，BullMQ 队列状态与编目缓存、Bilibili 响应缓存以及限速计数器共处同一实例。若开启 LRU 驱逐策略，内存吃紧时会静默淘汰 BullMQ 的任务键和锁键，导致重复消费或任务永久丢失。若关闭驱逐并设固定 `512MB` 上限，缓存膨胀又会反向顶满队列实例，直接阻塞任务入队。

此外，爬虫历史上曾因背压统计遗漏 `prioritized` 状态的任务而累积 43.9 万条僵尸作业。为 BullMQ Worker 的 ioredis 连接错误配置 `commandTimeout` 也会打断 `bzpopmin` 长阻塞等待并引发无限重连循环。

## 决策

- 物理拆分两个 Redis 实例（见 [`docker-compose.yml`](https://github.com/project-cvsa/cvsa/blob/main/docker-compose.yml)）。`redis` 专供 BullMQ 使用，配置 `noeviction` 与 RDB 定时落盘，关闭 AOF，不设置人为的 `512MB` 内存硬顶。
- `redis-cache` 专供 `RedisCatalogCache`、Bilibili 短期缓存与 `RedisRateLimiter` 使用，配置 `allkeys-lru`、关闭全部持久化并限定最大内存（默认 `512mb`）。环境变量 `REDIS_CACHE_URL` 未显式设置时回落至 `REDIS_URL`，兼顾最小化本地开发启动。
- BullMQ 背压判断必须计入 `prioritized` 队列深度，避免高优先级与普通优先级作业绕过水位限制继续灌入。
- 严禁为 BullMQ Worker 持有的 Redis 连接配置 `commandTimeout`，保障 `bzpopmin` 等阻塞拉取命令正常挂起。
- 爬虫队列在管理端任务页仍直接读取已完成记录期间，禁止将任务清理策略改为 `removeOnComplete: true`，需保持有界计数或时间保留。

## 影响与复审条件

双实例隔离直接消除了缓存驱逐对队列一致性的威胁，也使缓存层可以在零磁盘开销下安全淘汰冷键。三条 BullMQ 不变量是队列稳定运行的红线，任何队列重构或运维调参都不得违背。

当爬虫任务列表改为持久化到独立存储而不再从 Redis 读取已完成记录时，可以复审完成态保留策略。若未来队列吞吐进一步扩大，再考虑按业务域拆分队列实例或引入独立 Redis 集群。

## 相关文档

- [0007: 无状态网络调度层与 Redis 跨窗口限速](./0007-stateless-network-scheduler-and-redis-rate-limiting.md)
- [0015: 追踪抢占优先级与固定时间窗 ETA](./0015-tracking-urgency-and-fixed-window-eta.md)

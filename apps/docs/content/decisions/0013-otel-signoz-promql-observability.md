---
title: "0013: OpenTelemetry 统一上报与 SigNoz PromQL 原生查询"
description: 统一通过 OpenTelemetry 向 SigNoz 上报追踪、指标与日志，并直接以 PromQL 自适应降采样查询，拒绝进程内自建时序存储。
docType: explanation
---

*Recorded 2026-11-06.* CVSA 后端与爬虫统一通过 `@cvsa/observability` 与 `@cvsa/logger` 向 SigNoz 上报 OpenTelemetry 追踪、指标与结构化日志，管理端直接调用 SigNoz PromQL 接口获取时序图谱，不在 Node.js 或 Bun 进程内维护内存时序库。

## 背景

爬虫控制台需要展示请求吞吐、成功率与多百分位延迟曲线。早期方案倾向于在爬虫进程内部维护 5 秒内存环形缓冲、滑动窗口均值或自定义聚合表。这类自建状态在进程重启后立即归零，无法支持跨小时与跨天回看，且将直方图压缩成单一均值后会掩盖 Bilibili 限流导致的尾部延迟飙升。

同时，爬虫目前按单实例部署，提前引入虚构的多实例 `instanceId` 与心跳注册表只会增加无谓的持久化复杂度。在错误分类上，把视频不存在（`-404`）或无权访问（`62002`）等 Bilibili 业务终态码混入网络异常，也会持续制造误报。

## 决策

- 全仓统一走单一 OpenTelemetry 导出链路（Traces、Metrics、Logs）对接 SigNoz，爬虫控制面通过 SigNoz 原生 PromQL 端点 `/api/v1/query_range` 按查询跨度自适应计算 `step` 步长拉取曲线。
- 明确拒绝在服务进程内自建内存 TSDB、5 秒环形缓冲区、滑动窗口均值汇总，以及在单实例运行阶段伪造多实例 `instanceId` 或心跳表。
- 指标口径严格区分 Bilibili 终态业务码（如 `-404` 与 `62002`）与真实网络或风控错误，终态业务码按正常业务结果归类，不计入网络失败率。
- 延迟分布统计必须包含超时与失败请求的实际耗时，避免只统计成功样本造成延迟偏低的假象。当某时间桶内无请求样本时返回 `null` 留白，严禁伪造为 `0ms`。

## 影响与复审条件

观测存储、降采样与分位数计算完全下沉至 SigNoz，爬虫进程保持轻量且重启不丢历史曲线。代价是控制台观测视图在运行时强依赖 SigNoz 可用，离线或未配置 SigNoz 时界面需明确呈现空态与不可用提示。

如果未来爬虫演进为多副本水平扩展，再按实际运维需求在 OTel 资源属性中区分实例标签，并补充多副本协调机制。

## 相关文档

- [0007: 无状态网络调度层与 Redis 跨窗口限速](./0007-stateless-network-scheduler-and-redis-rate-limiting.md)
- [产品决策 0002: 爬虫面板术语、指标呈现与 URL 状态约定](/zh/products/decisions/0002-crawler-panel-ux-metrics-and-url-state)
- [可观测性与 SigNoz 查询参考](/zh/references/observability-and-signoz)

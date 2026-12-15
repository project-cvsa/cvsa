---
title: "0001: 手动快照与移除追踪交互语义"
description: 确立控制台手动触发视频快照的自动建追踪与抢占语义，以及移除追踪接口的样本前置约束与 8 秒撤销交互。
docType: explanation
---

*Recorded 2026-10-31.* 运维人员在控制台触发手动视频快照时，系统在存在元数据的前提下自动补建追踪记录并默认以最高优先级强制突破租约。移除追踪（`DELETE /v2/tracking/videos/:aid`）要求目标视频已存在 `discovery_sample`，在同一事务内写入人工否决标记并清理追踪状态，前端以乐观更新配合 8 秒撤销提示替代浏览器原生确认弹窗。

## 背景

在爬虫运维场景中，手动抓取视频快照通常发生在发现临近里程碑或排查数据异常的时刻。如果目标视频已有基础元数据但尚未进入 `video_tracking`，或者当前正被后台常规调度租约锁定，直接报错拒绝会打断排障流程。

相反，移除追踪属于高影响操作，用于把误入追踪队列的非中 V 视频移出采集并反馈给训练数据集。如果该接口对从未进入发现样本池的视频凭空伪造一条 `discovery_sample`，会污染训练样本来源分布。而在前端使用阻塞式的 `window.confirm` 弹窗，则会显著拖慢批量清理误判视频的效率。

## 决策

- 手动触发视频快照时，若目标 `aid` 已有基础视频元数据但尚未建立追踪记录，服务层自动初始化 `video_tracking`。该操作默认开启 `force=true` 以突破已有乐观租约，并以 `priority: 1` 入队立即执行。
- `DELETE /v2/tracking/videos/:aid` 强制要求目标视频已存在对应的 `discovery_sample` 记录，若不存在则直接返回 HTTP `404`，禁止静默伪造发现样本。
- 通过前置校验后，移除追踪在同一数据库事务内将 `discovery_sample` 标记为 `humanLabel = 0` 并移除 `video_tracking` 调度记录，保证训练反馈与停止采集状态一致。
- 前端移除追踪采用乐观 UI 更新，在列表即时移除条目并弹出持续 8 秒的可撤销 Toast，明确禁止使用阻塞浏览器的 `window.confirm` 弹窗。

## 影响与复审条件

运维人员获得零阻力的即时快照能力与可撤销的快速清理体验，同时训练数据集的样本来源保持可追溯。代价是对于仅通过人工导入而无 `discovery_sample` 的视频，不能直接走该删除端点标记为负样本，需经专门的编目或策展路径处理。

随着双层标注策展模型（[ADR 0005](/zh/decisions/0005-dual-layer-annotation-curation)）覆盖更多管理界面入口，若未来将移除追踪完全收敛为提交 `video_curation = "rejected"` 动作，应同步复审该删除接口的兼容边界与前端撤销流程。

## 相关文档

- [0005: 双层视频标注策展模型与淘汰样本元数据留存](/zh/decisions/0005-dual-layer-annotation-curation)
- [0015: 追踪抢占优先级与固定时间窗 ETA](/zh/decisions/0015-tracking-urgency-and-fixed-window-eta)
- [爬虫与追踪术语表](/zh/glossary/crawler-and-tracking)

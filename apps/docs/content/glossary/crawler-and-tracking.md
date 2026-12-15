---
title: 爬虫与追踪术语
description: CVSA 爬虫发现流水线、双层标注策展、时序快照调度与 Bilibili 平台标识的标准术语定义。
docType: reference
---

*Updated 2026-12-14.* CVSA 爬虫子系统（`apps/crawler`、`@cvsa/snapshot-db`、`@cvsa/network-scheduler`）与控制台界面严格遵循以下术语边界，禁止混用“视频快照”与“样本”或混淆“标注”与“策展”。

## 发现、标注与策展术语

| 英文术语 / 标识 | 中文译名 | 定义与边界 |
| :--- | :--- | :--- |
| `snapshot` (`video_snapshot`) | 视频快照 | 在某一具体采集时刻（`captured_at`）记录的 Bilibili 视频播放、点赞、硬币、收藏、分享、弹幕与评论计数。不得简称为“样本”。 |
| `sample` (`discovery_sample`) | 发现/标注样本 | 由发现流水线产出的候选视频条目，记录模型预测分数、来源上下文与训练标签，用于人工复核与模型迭代。不得与“视频快照”互换。 |
| `annotation` (`video_annotation`) | 单次标注 | 单名标注员针对某个 `aid` 提交的一条独立判断流水（`accepted`、`rejected` 或 `uncertain` 及可选标签与备注），按追加方式保存，不覆盖他人记录。 |
| `curation` (`video_curation`) | 终局策展 | 针对某个 `aid` 当前生效的唯一收录裁决（`accepted`、`rejected` 或 `pending`），直接决定该视频是否进入追踪调度或被永久屏蔽。 |
| `SearchRover` | 搜索漫游器 | 并发扫描 Bilibili 搜索结果的发现组件。它维护 `(windowKey, keyword)` 10 分钟窗口账本（`discovery_search_window`），按发布时间倒序执行最多 50 页时间切片并将结果流式推入队列。 |
| `akari` | `akari` 分类器 | 用于判断候选视频是否属于中文电子歌声合成曲目的 ONNX 文本分类模型，在受控独立子进程（`IsolatedAkariClassifier`）中串行推理以隔离原生内存故障。 |

## 追踪调度与时序存储术语

| 英文术语 / 标识 | 中文译名 | 定义与边界 |
| :--- | :--- | :--- |
| `tracking` (`video_tracking`) | 追踪调度 | 持续跟踪已收录视频播放曲线的任务状态记录，维护追踪层级、下次到期时间与调度优先级，不包含大体积历史采样明细。 |
| `lease` (`lease_until`) | 乐观租约 | 追踪调度器认领待抓取视频时写入的短期锁定截止时间，用于防止多轮轮询重复下发同一视频。手动快照可通过 `force=true` 突破既有租约。 |
| `milestone` (`video_milestone`) | 里程碑 | 视频播放数跨过社区约定档位（如殿堂、传说、神话等）的达成记录，与对应 `video_snapshot` 在同一数据库事务内落库。 |
| `hypertable` | 超表 | TimescaleDB 基于时间分区列（`captured_at`）自动切分 chunk 的时序表结构。CVSA 中 `video_snapshot` 采用 30 天 chunk 间隔与按 `aid` 分段的列式压缩。 |
| `latest_video_snapshot` | 最新快照冗余表 | 由 `video_snapshot` 插入触发器增量维护的单视频最新计数表，将高频最新值读取与 `video_tracking` 调度写入解耦。 |

## Bilibili 平台标识与协议术语

| 英文术语 / 标识 | 中文译名 | 定义与边界 |
| :--- | :--- | :--- |
| `AID` (`aid`) | 视频数字编号 | Bilibili 视频的 64 位整数主键，是 CVSA 爬虫库与编目关联使用的规范视频主键（在 Bun SQL 中以 `bigint` 处理）。 |
| `BVID` (`bvid`) | BV 号 | Bilibili 面向网页 URL 展示的字母数字视频编码，与 `aid` 一一对应。 |
| `CID` (`cid`) | 分 P 弹幕编号 | Bilibili 视频单个分 P（Part）对应的内部媒体与弹幕标识，一个 `aid` 可能包含多个 `cid`。 |
| `WBI` | WBI 签名机制 | Bilibili Web 接口使用的动态请求参数签名方案。`BilibiliSession` 定期从导航接口返回的图片 URL 文件名主干提取密钥并配合 `buvid3`、`buvid4`、`bili_ticket` 自动续期。 |

## 相关文档

- [0005: 双层视频标注策展模型与淘汰样本元数据留存](/zh/decisions/0005-dual-layer-annotation-curation)
- [0010: TimescaleDB 30 天分块、最新快照冗余表与时间下界约束](/zh/decisions/0010-timescaledb-30-day-chunks-and-latest-snapshot-table)
- [0014: 发现元数据洁净边界、搜索漫游账本与隔离子进程分类](/zh/decisions/0014-discovery-metadata-hygiene-and-search-rover-ledger)
- [产品决策 0002: 爬虫面板术语、指标呈现与 URL 状态约定](/zh/products/decisions/0002-crawler-panel-ux-metrics-and-url-state)

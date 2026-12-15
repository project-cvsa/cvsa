---
title: 术语表
description: CVSA 代码命名、界面文案与工程文档共同遵循的规范中英文领域术语索引。
docType: reference
---

*Updated 2026-12-14.* CVSA 在数据库 Schema、API 契约、前端界面文案与工程文档之间使用同一套规范中英文术语。涉及跨端文案或代码命名时，以本分区定义为单一参考口径，避免同一概念出现多套近义词或把语义不同的词混用。

## 术语分区

- [编目与平台术语](./archive-and-catalog.md)：涵盖曲目、创作者、歌手、声库、合成引擎，以及 `Outbox`、`CASL` 与 `fanee` 命名空间和 MF2 插值等平台概念。
- [爬虫与追踪术语](./crawler-and-tracking.md)：明确区分 `snapshot`（视频快照）与 `sample`（发现或标注样本）、`annotation`（单次标注）与 `curation`（终局策展），并定义 `tracking`、`lease`、`milestone`、`SearchRover`、`akari`、`AID`/`BVID`/`CID`、`WBI` 与 `hypertable`。

## 高频易混术语对照

| 易混词对 | 规范区分 |
| :--- | :--- |
| `snapshot`（视频快照）与 `sample`（发现/标注样本） | 前者指某一时刻采集的视频播放与互动时序数据（`video_snapshot`），后者指进入发现池供人工复核与模型训练的候选视频条目（`discovery_sample`）。 |
| `annotation`（单次标注）与 `curation`（终局策展） | 前者指某位标注员提交的一条独立判断流水（`video_annotation`），后者指针对该视频生效的唯一最终收录裁决（`video_curation`）。 |
| 编目主库与时序追踪库 | 编目主库（`@cvsa/db`）保存经过策展的公开档案与用户身份，时序追踪库（`@cvsa/snapshot-db`）保存爬虫抓取的原始元数据、发现样本与播放快照。 |

---
title: "0010: TimescaleDB 30 天分块、最新快照冗余表与时间下界约束"
description: 约定 video_snapshot 30 天 chunk 间隔、latest_video_snapshot 读写分离、超表查询必带时间下界以及零落盘分块流式迁移方式。
docType: explanation
---

*Recorded 2026-11-06.* `video_snapshot` 超表显式采用 30 天 chunk 间隔替代 TimescaleDB 默认的 7 天分块，并通过独立的 `latest_video_snapshot` 表承接高频最新值读取，同时强制超表点查与批量关联查询携带时间下界以触发分块裁剪。

## 背景

`video_snapshot` 承载数千万至上亿行历史播放采样。若沿用 TimescaleDB 默认的 7 天分块间隔，长期积累会产生过多碎片化 chunk，放大查询规划器开销与元信息内存占用。同时，管理控制台和追踪调度频繁查询视频最新播放数据，如果直接把最新统计写回 `video_tracking`，会与高频租约和调度字段更新相互竞争并破坏 PostgreSQL 的 HOT 更新条件。

在对超表执行 `ORDER BY captured_at DESC LIMIT 1` 或批量 `LATERAL` 查询时，如果不附带 `captured_at >= ...` 时间下界，规划器无法完成分块排除，被迫扫描并解压大量历史压缩块。同理，跨宿主机迁移上亿行数据时，单事务全表重写会耗尽磁盘与内存。

## 决策

- `video_snapshot` 在 [`ensure-timescale.ts`](https://github.com/project-cvsa/cvsa/blob/main/packages/snapshot-db/scripts/ensure-timescale.ts) 中显式声明 `chunk_time_interval => INTERVAL '30 days'`，搭配按 `aid` 分段、`captured_at DESC` 排序的列式压缩策略（当前对 7 天以上数据自动压缩，不设置自动数据过期丢弃策略），替代 7 天默认分块。
- 维护独立的 `latest_video_snapshot` 表，由 `video_snapshot` 的 `AFTER INSERT` 触发器增量更新，仅在播放数增长或采样时间更新时覆盖。该表将读密集型最新数据视图与高频租约写入的 `video_tracking` 完全解耦，保持 `video_tracking` 的 PostgreSQL HOT 更新效率。
- 所有面向 `video_snapshot` 的单条 `LIMIT 1` 查询与批量 `LATERAL` 查询必须显式携带 `captured_at >= ...` 时间下界，确保查询规划阶段即可跳过无关历史 chunk，避免无谓解压。
- 跨宿主机迁移亿级历史快照时，采用按 chunk 切分的零落盘二进制流式链路（源端 `COPY FORMAT binary` 流式写入目标端 `UNLOGGED` 临时表，再按块执行 `ON CONFLICT DO NOTHING` 并入超表），拒绝无界单事务全表导库或本地大文件落盘中转。

## 影响与复审条件

30 天分块与时间下界约束让超表在亿级规模下保持可控的 chunk 数量和稳定查询延迟，冗余表设计则避免了后台调度与前台读取互相拖慢。代价是超表查询代码必须对无近期采样的视频处理边界情况（例如回退至 `latest_video_snapshot`），且写入每条快照会多一次轻量触发器更新。

当单月快照写入体积增长到单个 30 天 chunk 超出宿主内存工作集，或压缩后台任务单次处理耗时过长时，可重新测算 chunk 间隔与压缩延迟阈值。

## 相关文档

- [0001: 编目主库 (PostgreSQL) 与时序追踪库 (TimescaleDB) 双库隔离](./0001-dual-database-postgres-and-timescaledb.md)
- [TimescaleDB 与 Drizzle 运维边界](/zh/references/timescaledb-and-drizzle)

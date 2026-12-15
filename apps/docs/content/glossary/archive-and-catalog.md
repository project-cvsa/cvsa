---
title: 编目与平台术语
description: CVSA 公开档案馆编目实体、异步搜索同步、权限策略与多语言工具链的标准术语定义。
docType: reference
---

*Updated 2026-12-14.* CVSA 公开档案馆编目域（`@cvsa/db`、`@cvsa/catalog`）、身份权限域（`@cvsa/authentication`）以及编译期多语言体系（`locale/`）统一采用以下中英文定义。

## 档案馆编目实体

| 英文术语 / 标识 | 中文译名 | 定义与边界 |
| :--- | :--- | :--- |
| `Song` (`core.song`) | 曲目 / 歌曲 | 公开档案馆的核心收录实体，聚合多语言曲名、发布时间、曲目类型、歌词、封面、外链与关联人员信息。 |
| `Artist` (`core.artist`) | 创作者 | 参与歌曲创作或制作的个人与社团实体，例如词曲作者、调校师、曲绘或视频作者。 |
| `ArtistRole` | 创作角色 | 描述创作者在某首曲目中承担的具体分工（如作曲、作词、编曲、调校、混音）。 |
| `Singer` (`core.singer`) | 歌手 | 演唱曲目的虚拟歌手角色实体，可下属多个不同引擎或时代的声库版本。 |
| `Voicebank` | 声库 | 某个虚拟歌手在特定歌声合成引擎下的具体音源发行版本。 |
| `SvsEngine` | 歌声合成引擎 | 驱动声库发声的电子歌声合成软件平台（如 VOCALOID、Synthesizer V、ACE Studio 等）。 |
| `History` (`meta.history`) | 变更历史 | 与编目写操作在同一数据库事务内记录的字段级修订流水，用于追溯公开档案的每次修改。 |

## 平台与协作机制

| 英文术语 / 标识 | 中文译名 | 定义与边界 |
| :--- | :--- | :--- |
| `Outbox` (`meta.outbox`) | 发件箱同步队列 | 事务性发件箱表。编目写入在同一事务内将索引同步事件写入 `meta.outbox`，再由后端 BullMQ Worker 异步消费并配合 `apps/embedding` 更新 Meilisearch。 |
| `CASL` (`@casl/ability`) | 字段级权限策略 | 基于主体与动作的资源访问控制库。CVSA 用它将曲目可写字段拆分为常规字段（`STANDARD_SONG_FIELDS`）与特权字段（`PRIVILEGED_SONG_FIELDS`），在 Service 层逐字段校验。 |
| `Principal` | 权限主体 | 表示当前请求操作者身份的统一结构，涵盖已认证人类用户与非人类服务凭据（`ServicePrincipal`）。 |
| `Invitation Code` | 角色绑定邀请码 | 早期注册阶段由 `OWNER` 或 `admin` 签发的准入凭证，绑定目标角色（默认 `editor`）并在注册事务中核销额度。 |
| `fanee` Namespace | `fanee` 命名空间 | 按业务域划分的编译期翻译模块（如 `crawler:*`、`backend`），使 Astro 页面可以按需裁剪下发给 SolidJS 孤岛的词表载荷。 |
| `MF2` (MessageFormat 2) | MF2 插值语法 | `fanee` 采用的国际化消息格式标准，变量插值统一使用 `{$var}` 语法，由 `@fanee/tools` 在 CI 中静态校验。 |

## 相关文档

- [0002: 后端三层架构、共享 Zod 契约与 Eden 类型安全通信](/zh/decisions/0002-layered-architecture-contracts-and-eden)
- [0003: Better Auth 兼容存储、CASL 字段策略与邀请码事务准入](/zh/decisions/0003-auth-casl-and-invitation-onboarding)
- [0004: 基于 fanee 的编译期国际化与域名语言路由](/zh/decisions/0004-compile-time-i18n-with-fanee)
- [产品决策 0003: 公开档案馆与爬虫数据边界及社区准入模型](/zh/products/decisions/0003-archive-boundary-and-onboarding-model)

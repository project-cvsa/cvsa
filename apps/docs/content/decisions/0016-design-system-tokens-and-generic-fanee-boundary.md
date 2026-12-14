---
title: "0016: Web 设计系统 Token 约束与 fanee 通用库边界"
description: 确立 apps/web 的语义设计 token、组件高度阶梯与人工视觉评审边界，并保持 fanee 严格框架无关与模块命名空间约定。
docType: explanation
---

*Recorded 2026-11-03.* `apps/web` 以统一的设计系统原语、语义化 token 与三档控件高度组织界面并交由人类把关视觉表现，同时将多语言工具链 `fanee` 保持为严格框架无关的通用库，CVSA 仅在其上维护模块化命名空间与 CI 静态词条验证。

## 背景

在多页面并行开发阶段，组件内散落的硬编码色值、不一致的按钮高度与随意拼接的 Tailwind 类名会迅速撕裂整站视觉秩序。另一方面，曾有尝试通过临时正则扫描测试硬编码样式并让 Agent 自行截图放行界面，结果这类正则测试脆弱且误报频发，而无头截图也无法可靠识别排版噪音。

在国际化方面，如果在 `fanee` 内部硬编码 CVSA 专属的路由或域概念，会破坏工具库本身的清晰边界。反过来，若把全站文案塞进单一巨型命名空间或随意拼接动态键名，又会拖慢孤岛载荷并绕过静态词条分析。

## 决策

- `apps/web` 遵循设计系统优先原则。样式合并统一使用感知 token 的 `cn()`（基于 `tailwind-merge`）与变体定义 `cva()`，颜色和排版严格使用语义 token（`ts-*`、`bg-surface`、`text-primary`、`bg-error`、`text-on-error` 等），交互控件统一对齐三档高度阶梯（`32px`、`40px`、`56px`）。
- 图形界面的视觉一致性与排版观感交由人类评审把关（详见 [人机协作 GUI 规范](/zh/engineering/practices/ui-collaboration)），拒绝在未经同意的情况下新增临时正则样式扫描测试替代组件复用。
- `fanee` 保持严格框架无关，不引入任何 CVSA 专属 API 或业务逻辑。CVSA 侧按业务域拆分模块化命名空间（例如 `crawler:*`）并保持父级键精简，文案插值统一遵循 MF2 语法（如 `{$var}`），运行时按单键粒度回退默认语言。
- CI 强制执行 `@fanee/tools` AST 静态校验（`fanee check --unused`），拦截未引用词条、缺失键与不受控的动态键拼接。

## 影响与复审条件

严格区分设计系统原语与人工视觉验收，使前端代码库避免了脆弱的样式正则测试，同时让 SolidJS 孤岛可以按命名空间精确裁剪下发词表。代价是所有新控件在落盘前需先确认设计系统原语是否覆盖，翻译动态枚举时也必须维护显式键映射以满足静态 AST 分析。

当设计系统组件库扩展到独立的跨应用 UI 包，或 `fanee` 升级 MF2 解析版本时，应同步复审 token 命名与词条编译配置，但不打破 `fanee` 的通用库边界。

## 相关文档

- [0004: 基于 fanee 的编译期国际化与域名语言路由](./0004-compile-time-i18n-with-fanee.md)
- [产品决策 0002: 爬虫面板术语、指标呈现与 URL 状态约定](/zh/products/decisions/0002-crawler-panel-ux-metrics-and-url-state)
- [人机协作 GUI 规范](/zh/engineering/practices/ui-collaboration)

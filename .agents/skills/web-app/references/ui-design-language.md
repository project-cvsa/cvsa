# CVSA UI Design Language

Reference rules for design tokens, typography, controls, tables, charts, media, and copy across `apps/web`. Always check `apps/web/uno.config.ts`, `apps/web/src/lib/theme.ts`, `apps/web/src/components/ui/controlStyles.ts`, and `apps/web/src/pages/design-system/` before introducing new visual patterns.

For the agent/human review boundary, see [Human-in-the-loop GUI Collaboration](../../../../apps/docs/content/engineering/practices/ui-collaboration.md).

## 1. Semantic Color Tokens

Use only semantic tokens defined in `apps/web/src/lib/theme.ts` and exposed to UnoCSS via `getUnoCSSColors()`—never raw hex codes, Tailwind palette utilities (`bg-red-500`, `text-gray-600`), or one-off opacity hacks. Both light and dark modes resolve through CSS variables.

- **Backgrounds & surfaces**: `bg-background`, `bg-surface`, `bg-surface-container-high`, `bg-surface-container-medium`, `bg-surface-container-low`, `bg-hover`, `bg-scrim`.
- **Typography colors**: `text-display`, `text-primary`, `text-secondary`, `text-tertiary`, `text-quaternary` (plus `*-inverted` variants such as `text-display-inverted` on filled primary buttons).
- **Borders & dividers**: `border-border`, `border-split-lines`, `border-grid-lines`, `border-primary`, `border-secondary`, `border-tertiary`, `border-error`.
- **Semantic states**: `bg-error` paired with `text-on-error` (or `text-error` on neutral surfaces); `bg-highlight` paired with `text-on-highlight`.
- **Chart quantiles**: `chart-p50`, `chart-p90`, `chart-p95`, `chart-p99` (`--chart-p50` through `--chart-p99`).

## 2. Typography Scale & Numbers

Use the `ts-*` shortcuts from `apps/web/uno.config.ts` instead of arbitrary pixel font sizes:

| Token | Size / Line-Height | Weight | Typical Use |
| :--- | :--- | :--- | :--- |
| `ts-display-large` / `ts-display-medium` | `56px / 64px`, `40px / 48px` | `300` / `400` | Hero titles on public landing views only |
| `ts-heading-1` | `32px / 44px` | `500` | Primary page heading |
| `ts-heading-2` | `24px / 34px` | `600` | Major section heading |
| `ts-heading-3` | `20px / 30px` | `600` | Subsection or modal title |
| `ts-subhead` | `18px / 28px` | `500` | Lead copy or secondary header |
| `ts-body` | `16px / 25px` | `400` | Standard prose and large inputs |
| `ts-label` | `14px / 21px` | `600` | Field labels, table headers, medium controls |
| `ts-caption` | `12px / 17px` | `400` | Secondary metadata, small controls, helper hints |
| `ts-overline` | `11px / 15px` | `700` (uppercase) | Compact category kickers |

- **Font families**: Use `font-body` (`Outfit`) for UI chrome, metadata, and tables. Reserve `font-code` (`IBM Plex Mono`) strictly for code, trace IDs, or raw technical identifiers.
- **Numeric alignment in admin tables**: Never apply `font-mono` or `font-code` to numbers, timestamps, or metrics in admin tables. Use `font-body` with `tabular-nums` (`font-variant-numeric: tabular-nums`) so columns align without changing typeface.

## 3. Controls, Heights & Loading Stability

- **Uniform control heights**: Match interactive controls (`Button`, `TextField`, `Select`, `NumberField`, `DateField`, `DurationField`) via `controlSizeClass(size)` in `apps/web/src/components/ui/controlStyles.ts`:
  - `sm`: `h-8` (`32px`) + `text-caption tracking-caption`
  - `md`: `h-10` (`40px`) + `text-label tracking-label`
  - `lg`: `h-14` (`56px`) + `text-body tracking-body`
- **Loading button width stability**: Keep button labels mounted with `invisible` and render the loading spinner inside an `absolute inset-0 flex items-center justify-center` overlay (matching `Button.tsx`) so entering or leaving `loading` never causes horizontal layout jump.
- **No native `<details>/<summary>`**: Never use unstyled browser `<details>`/`<summary>` elements for collapsible panels or disclosures; use styled `@ark-ui/solid` or shared primitives in `src/components/ui/`.

## 4. Surfaces, Tables & Shared Components

- **Flat, uncluttered hierarchy**:
  - Do not nest cards inside cards (`Card` inside `Card`).
  - Do not add decorative Hero boxes, marketing banners, or explanatory subtitle paragraphs to operational or admin dashboards.
  - Avoid divider spam (`divide-y`, repeated horizontal rules, or per-row borders inside flat inspector lists); rely on consistent vertical spacing and reserve `1px` borders (`border-border` / `border-split-lines`) for real structural boundaries.
- **Reuse shared data views**:
  - Use `Table` and `DataTable` from `src/components/ui/` for tabular datasets.
  - Reuse shared pagination (`TablePagination` in `src/components/pages/admin/crawler/TablePagination.tsx`) and status pills (`StateBadge` in `src/components/pages/admin/crawler/StateBadge.tsx`)—promote them to `src/components/ui/` when adopted across multiple domains instead of duplicating them.
- **External Bilibili images**: Always set `referrerpolicy="no-referrer"` on every `<img>` loading Bilibili covers, thumbnails, or avatars so Bilibili's referrer check does not return `403`.

## 5. Charts, Quantiles & Anomaly Rows

- **Latency quantiles**: Plot `P50`, `P90`, `P95`, and `P99` using `--chart-p50`, `--chart-p90`, `--chart-p95`, and `--chart-p99` paired with a clear legend.
- **Axis units**: Place units (`ms`, `/min`, `%`) outside the Y-axis tick labels (in the chart header, axis caption, or legend) rather than repeating the unit suffix on every tick.
- **Hide zero-count anomaly rows**: Omit error or anomaly categories whose count is `0` from operational breakdown panels so active issues stand out immediately.

## 6. UI Copy, Terminology & Destructive Flows

- **Restrained copy**: Keep labels short and functional. Never use middle dots (`·`) or semicolons (`;` / `；`) to pack unrelated metadata into one label—use column spacing, separate lines, or `/` for ratios. Omit internal database IDs and self-evident instructional text.
- **Strict domain terminology**:
  - `snapshot` (`快照`): A timestamped view/metric measurement stored in `video_snapshot`.
  - `sample` (`样本`): A candidate or training record stored in `discovery_sample`.
  - Never mix or interchange `snapshot` and `sample` in UI labels, tabs, or `fanee` keys.
- **Destructive actions**: For routine deletions or removals (such as untrack or queue item removal), prefer optimistic UI removal paired with an **8-second Undo toast** (`Toast`) instead of blocking `window.confirm()` dialogs.

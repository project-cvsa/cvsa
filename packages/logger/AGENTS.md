# Logger Instructions (`packages/logger`)

Owns structured application logging (`appLogger`, `createApplicationLogger`) bridging Pino (`src/pinoSetup.ts`), OpenTelemetry log records and span events (`@cvsa/observability`), `AsyncLocalStorage` context (`src/context.ts`), and credential scrubbing (`src/sanitize.ts`).

Load `verify-and-test`, and read [ADR 0013](../../apps/docs/content/decisions/0013-otel-signoz-promql-observability.md).

## Boundaries & Invariants

- **Sink-wide credential scrubbing**: Sanitize attributes (`sanitizeLogAttributes`, walking nested objects/arrays up to depth 6) and messages (`sanitizeLogMessage`, masking URL `userinfo@`) before emitting to Pino, OpenTelemetry logs, or span events.
- **Pino argument order & errors**: Always pass merged attributes as the first argument (`pinoMethod(attrs, message)`) with `Error` instances under `err` so structured fields are never dropped as printf arguments.
- **Context & trace correlation**: Propagate worker/job/video metadata via `withLogContext(...)` and attach active span `trace_id`/`span_id` automatically. Server packages must log through `@cvsa/logger` instead of raw `console.*`.

## Verification

```bash
bun run --cwd packages/logger lint
bun run --cwd packages/logger typecheck
bun run --cwd packages/logger test
```

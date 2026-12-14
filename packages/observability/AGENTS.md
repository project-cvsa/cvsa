# Observability Instructions (`packages/observability`)

Owns single-process OpenTelemetry SDK initialization (`initOtelSdk` in `src/init.ts`), span helpers (`traceTask` in `src/tracer.ts`), provider-safe metric factories (`createMetricInstruments` in `src/metrics.ts`), and the OTel log bridge (`otelLogger`).

Load `verify-and-test`, and read [ADR 0013](../../apps/docs/content/decisions/0013-otel-signoz-promql-observability.md).

## Boundaries & Invariants

- **Single OTel SDK -> SigNoz path**: Initialize `NodeSDK` once per process via `initOtelSdk`, exporting traces, metrics (15 s `PeriodicExportingMetricReader`, exponential histogram view on `cvsa.crawler.duration_ms`), and logs over OTLP/protobuf to `OTEL_EXPORTER_OTLP_ENDPOINT` (SigNoz). Never build DIY time-series metric stores.
- **Clean no-op when unconfigured**: Leave OTLP exporters disabled whenever `OTEL_EXPORTER_OTLP_ENDPOINT` is unset so local runs and tests work without a collector.
- **Provider-safe instruments**: Create metrics through `createMetricInstruments` so test suites replacing the global `MeterProvider` never reuse stale instruments.

## Verification

```bash
bun run --cwd packages/observability typecheck
bun run --cwd packages/observability test
bun run ci
```

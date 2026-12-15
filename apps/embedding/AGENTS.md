# Embedding Instructions (`apps/embedding`)

Owns the standalone Elysia ONNX text-embedding HTTP service (`src/index.ts`, `src/embedding.ts`, default port `14900`) and its type-only Eden contract (`src/apiContract.ts`) consumed by `apps/backend`.

Load `backend-catalog` and `verify-and-test`, and read [ADR 0009](../../apps/docs/content/decisions/0009-drizzle-orm-bun-sql-and-service-bundling.md) and [ADR 0011](../../apps/docs/content/decisions/0011-monorepo-boundaries-and-type-only-service-contracts.md).

## Boundaries & Invariants

- **Type-only `@embedding-contract` bridge**: `apps/backend` imports `src/apiContract.ts` strictly through the `@embedding-contract` TypeScript path alias (`import type` only); never add `@cvsa/embedding` as a runtime dependency of another app.
- **Boundary validation & test guard**: Validate `/embeddings` using `EmbeddingRequestSchema`, `EmbeddingResponseSchema`, and `EmbeddingErrorSchema` from `@cvsa/contracts`, and keep `app.listen(...)` guarded behind `NODE_ENV !== "test"`.
- **Native ONNX externals**: `build` targets Bun (`dist/index.js`) while keeping `onnxruntime-node` and `sharp` external; never bundle native ONNX or image binaries into `dist/`.

## Verification

```bash
bun run --cwd apps/embedding test
bun run --cwd apps/embedding build
bun run --cwd apps/backend typecheck
bun run ci
```

# Backend Instructions (`apps/backend`)

Owns the Elysia HTTP API (`src/handlers/`), middlewares (`src/middlewares/`), search/outbox workers (`src/search/`, `src/outbox/`), and the type-only Eden contract (`src/apiContract.ts`). Domain logic and persistence live in `@cvsa/catalog`, `@cvsa/authentication`, and `@cvsa/db`.

Load `backend-catalog` and `verify-and-test`, and read [Architecture](../../apps/docs/content/engineering/architecture.md), [API & Contracts](../../apps/docs/content/engineering/specs/api-and-contracts.md), [ADR 0002](../../apps/docs/content/decisions/0002-layered-architecture-contracts-and-eden.md), [ADR 0008](../../apps/docs/content/decisions/0008-dual-redis-isolation-and-bullmq-invariants.md), [ADR 0009](../../apps/docs/content/decisions/0009-drizzle-orm-bun-sql-and-service-bundling.md), and [ADR 0011](../../apps/docs/content/decisions/0011-monorepo-boundaries-and-type-only-service-contracts.md).

## Boundaries & Invariants

- **Routing & handlers**: Mount all endpoints under `/v2` on `src/index.ts` with relative noun paths (e.g., `/song/:id/details`). Validate inputs using Zod schemas from `@cvsa/contracts` (never inline schemas or TypeBox `t`), delegate directly to Services, and let `AppError` bubble to `src/errorHandler.ts` without handler `try-catch`.
- **CORS & trace ID**: Keep `allowedHeaders` and `exposedHeaders` (`x-trace-id`) aligned across `zh.`, `en.`, `api.projectcvsa.com`, `WEB_ORIGINS`, and `SITE_ADDRESS`.
- **Type-only service contracts**: Keep `src/apiContract.ts` free of runtime leaks (`apps/web` imports it via `import type`), and import `apps/embedding` strictly via the `@embedding-contract` path alias (`import type` only).
- **Bundling & E2E tests**: `build` compiles `dist/index.js`, `dist/migrate.js`, and copies `dist/drizzle/`. Write E2E tests in `tests/` using Elysia Eden Treaty through public HTTP routes against test backing services (`db`, `redis`, `meili`).

## Verification

```bash
bun run --cwd apps/backend lint
bun run --cwd apps/backend typecheck
bun run --cwd apps/backend test
bun run --cwd apps/backend build
```

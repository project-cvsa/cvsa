# Contracts Instructions (`packages/contracts`)

Owns shared Zod schemas, inferred DTO types (`z.infer<typeof Schema>`), `AppError`, and `ErrorCodeEnum` shared across `apps/backend`, `apps/crawler`, `apps/deploy`, `apps/embedding`, `apps/web`, and domain packages.

Load `backend-catalog` and `verify-and-test`, and read [API & Contracts](../../apps/docs/content/engineering/specs/api-and-contracts.md), [ADR 0002](../../apps/docs/content/decisions/0002-layered-architecture-contracts-and-eden.md), and [ADR 0011](../../apps/docs/content/decisions/0011-monorepo-boundaries-and-type-only-service-contracts.md).

## Boundaries & Invariants

- **Browser-safe runtime**: Keep this package purely schema and error definitions (`zod` only). Never import database clients, Elysia, logger, or server-only modules—`apps/web` bundles `@cvsa/contracts` directly into client code.
- **Strict schema typing**: Never use `z.any()`, `any`, or `as SomeType`. Export inferred types via `z.infer<typeof ...>` rather than duplicating interfaces.
- **Package exports**: Keep `package.json` `exports` aligned with subpath modules (`./errors`, `./song`, `./crawler`, `./crawler/policies`, `./crawler/operations`) and re-export from `src/index.ts`.
- **Cross-app impact**: Changing a schema or `ErrorCodeEnum` affects backend, frontend, crawler, and deploy consumers; run root `bun run typecheck` after modifying contracts.

## Verification

```bash
bun run --cwd packages/contracts lint
bun run --cwd packages/contracts typecheck
bun run --cwd packages/contracts test
```

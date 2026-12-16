# Deploy Instructions (`apps/deploy`)

Owns the webhook deployment daemon (`src/index.ts`, `src/deploymentService.ts`, `src/imageCleanup.ts`), Turborepo release planner (`src/plan.ts`), and systemd unit templates (`install-service.sh`, `cvsa-deploy.service.template`).

Load `deploy-and-ops` and `verify-and-test`, and read [CI/CD & Deployment](../../apps/docs/content/references/ci-cd-and-deployment.md) and [ADR 0012](../../apps/docs/content/decisions/0012-incremental-deploy-and-minimal-compose-defaults.md).

## Boundaries & Invariants

- **Webhook auth & fail-closed planner**: Enforce the 16 KB body limit, constant-time `timingSafeEqual` verification against `DEPLOY_WEBHOOK_SECRET`, and `DeployRequestSchema`. Keep `src/plan.ts` fail-closed on unknown paths, cascading `crawler -> backend -> web` and `embedding -> backend -> web` and treating `locale/` or root config changes as affecting all services.
- **Atomic Compose lifecycle**: Reject concurrent deploys (`409`), write `.deploy.state.json` and `.deploy.candidate.json` atomically (`.tmp` + `rename`), validate Compose before `pull` / `up -d --no-deps --no-build --wait`, deep-merge `docker-compose.override.yml` only after healthy startup while preserving `signoz-net`, and remove `.deploy.candidate.json` in `finally`.
- **Read-only `.env` & minimal PG defaults**: Treat `.env` as read-only and never log secrets or registry credentials. Keep PostgreSQL/TimescaleDB Compose defaults minimal rather than injecting speculative server tuning flags.

## Verification

```bash
bun run --cwd apps/deploy typecheck
bun run --cwd apps/deploy test
bun run ci
```

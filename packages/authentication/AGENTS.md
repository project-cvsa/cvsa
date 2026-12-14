# Authentication Instructions (`packages/authentication`)

Owns Argon2id credential hashing (`src/password.ts`), DB-backed sessions and cookies (`src/session.ts`, `src/cookies.ts`), CASL field-level authorization (`src/ability.ts`), role lookup/seeding (`src/user/roles.ts`), and invite-only signup (`src/user/service.ts`, `src/invitation/service.ts`).

Load `backend-catalog` and `verify-and-test`, and read [Auth & Permissions](../../apps/docs/content/engineering/specs/auth-and-permissions.md) and [ADR 0003](../../apps/docs/content/decisions/0003-auth-casl-and-invitation-onboarding.md).

## Boundaries & Invariants

- **Argon2id & single role**: Hash and verify passwords exclusively via `Bun.password` (`argon2id`). Each user carries a single `role_id` (`OWNER`, `admin`, `editor`); keep role seeding concurrency-safe with `onConflictDoNothing`.
- **CASL field enforcement**: Derive permissions with `defineAbilityFor` and gate entity field updates (`STANDARD_SONG_FIELDS` vs. `PRIVILEGED_SONG_FIELDS`) via `assertCanUpdateFields`, throwing `AppError` (`403`).
- **Transactional invite redemption**: Validate expiration and remaining uses before creating a user, and increment `invitation_code.used_count` alongside inserting `invitation_redemption` inside one DB transaction.
- **Structured logging**: Emit warnings and errors through `@cvsa/logger`, never `console.warn` or `console.log`.

## Verification

```bash
bun run --cwd packages/authentication lint
bun run --cwd packages/authentication typecheck
bun run --cwd packages/authentication test
```

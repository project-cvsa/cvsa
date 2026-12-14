# Local Code Clarity, Hidden Behavior, and Tests

Use this module to evaluate local code readability, surface undocumented or silent runtime behavior for a repository owner who does not read code line by line, and assess test truthfulness and testability. Follow [Testing standards](../../../../apps/docs/content/engineering/practices/testing.md) and [verify-and-test](../../verify-and-test/SKILL.md) for repository invariant and suite rules without repeating them here.

## 1. Macro-vs-Micro Triage

Before reporting any local code-clarity issue, test whether the confusion is truly local:

- Ask: *If this function were flattened with early returns, clearer intermediate names, and simpler boolean expressions, would it become straightforward?*
  - **Yes**: Treat as a local clarity finding under Section 2.
  - **No** (the function still mixes HTTP parsing, CASL authorization, external Bilibili I/O, and Drizzle persistence, or patches an upstream contract bug): Route the finding to [Architecture and boundaries](architecture-and-boundaries.md) and drop scattered local style remarks.

## 2. Five Reading-Burden Dimensions (Tool- and Churn-Filtered)

Evaluate local expression through cognitive reading burden rather than a checklist of stylistic pet peeves:

1. **Control-flow structure**: How many nested preconditions, loop-scoped branches, flag variables, or unreachable/redundant checks a reader must hold in working memory to trace the path.
2. **Expression and logic density**: Single statements or conditions prone to operator-precedence mistakes or missed edge cases (stacked negations, nested ternaries, long chains mixing null handling and side effects, opaque slicing or regex assembly).
3. **Local state and data flow**: Whether a reader can tell at a glance what a local variable means, where it came from, and where it mutated (premature declarations, reusing one variable for shifting meanings/types, mutating a collection across distant lines or during iteration, unnamed multi-step inline transforms).
4. **Local granularity and naming**: Whether local names, comments, and helper boundaries match actual intent (vague or misleading names, comments contradicting code, low-level field assembly interrupting mainline flow, or trivial lines over-split into single-use helpers that obscure control flow).
5. **Local exception and defensive clutter**: Over-wide `try`/`catch` blocks hiding which call can fail, redundant null/type guards for guarantees already enforced by Zod or TypeScript inside the domain, or late special-case patches added to work around awkward earlier logic.

- **Investigation method**:
  - Do not eyeball-scan entire repositories line by line for style issues. First locate candidates with Biome diagnostics, `tsc --noEmit`, complexity/nesting metrics, or `ast-grep` queries, then intersect those outliers with VCS churn hotspots and critical execution paths.
- **Consequence and exclusion guardrails**:
  - Skip stable, low-churn corners whose logic is simple and bug-free even if phrasing could be prettier. Report local clarity defects only where high change frequency or path criticality makes misreading or mis-editing likely.

## 3. Surfacing Hidden Behaviors for Non-Code-Reading Owners

A repository owner who judges product outcomes and operations rather than reading every source file needs undocumented behavioral choices brought into plain view.

- **Observation targets**:
  - Unbacked magic constants, hardcoded thresholds, timeouts, retry counts, batch caps, sampling limits, and numeric/UI defaults lacking user, spec, or ADR justification.
  - Silent fallbacks, quiet defaults on missing/invalid input, silently dropped or clamped values, narrowed allowlists/denylists, implicit retries/caching, and hidden environment branches (`NODE_ENV`, missing env vars).
  - Unrequested product or UX choices introduced during implementation (extra filters, auto-coercions, silent truncations, unrequested defaults or colors) that alter observable behavior even when tests pass.
- **Investigation method**:
  - Inspect `@cvsa/env` loaders, Zod boundary validators, `AppError`/error handlers, crawler heuristics and rate/timeout constants, and recent diff additions along traced core paths.
  - Check whether each non-obvious constant or fallback is backed by a settled ADR/spec, an explicit user requirement, or a documented external protocol constraint (such as Bilibili batch cap of 30 `aid`s, UTC+8 midnight WBI key expiry, or `decisions/0010` 30-day chunk interval)—if not, treat it as suspect rather than settled intent.
  - Trace what happens when an input violates an assumption: does the code fail loudly with an actionable `AppError` or error log, or silently substitute a fallback and keep going?
- **Consequence and exclusion guardrails**:
  - Distinguish documented external/domain constants from arbitrary author-invented thresholds. State the exact behavior triggered at the boundary and what the owner would observe—or miss—because of it.

## 4. Test Truthfulness and Source Testability

- **Observation targets**:
  - **Test truthfulness**: Mock theater (mocking the service or module under test or internal collaborators so broken logic still passes), trivial padding assertions (`expect(res).toBeDefined()`, compiler-guaranteed checks, flag-forwarding spies), ad-hoc regex gatekeeper tests scanning source text instead of verifying real behavior, tests coupled to private helpers, stale fixtures, cross-test DB/Redis state leakage, and static-check evasion (`any`, `as SomeType`, `@ts-ignore`, `@ts-expect-error`, `z.any()`, Elysia TypeBox `t`, `biome-ignore` sprawl).
  - **Source testability**: Core logic tightly bound to global mutable state, real wall clocks (`Date.now()` instead of injected clocks / `Temporal.Instant`), live Bilibili endpoints, or ambient `process.env` reads bypassing `@cvsa/env` that block fast offline verification.
  - **Suite boundary drift**: DB-backed (`*.db.test.ts`), Redis, Meilisearch, or ONNX model tests leaking into fast offline unit test files, or `test:reset` assumptions breaking test isolation.
- **Investigation method**:
  - Run the workspace's native offline checks first, then open the tests protecting the core paths traced in Phase 2.
  - Apply the mutation thought-experiment to key tests: if the protected invariant (such as `claimDueVideos` CAS leasing, CASL field filtering, WBI signing, or `ApiResult` error parsing) broke subtly, would this test fail with a clear diagnostic, or would mocks and weak assertions keep it green?
  - Count and inspect concentrated type/lint suppressions (`biome-ignore`, `as `, `any`) to distinguish narrow third-party typing gaps from systematic static-check evasion.
- **Consequence and exclusion guardrails**:
  - Do not judge test quality by coverage percentage alone, and do not demand a full test pyramid for trivial one-off scripts. Focus on tests that manufacture false confidence, critical failure paths with zero verification, and source coupling that blocks local testing.

import { afterEach, expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultTurboAffected, planReleaseTargets } from "../src/plan";

const tempDirs: string[] = [];
const originalTurboBase = process.env.TURBO_SCM_BASE;
const originalTurboHead = process.env.TURBO_SCM_HEAD;

afterEach(async () => {
	if (originalTurboBase === undefined) delete process.env.TURBO_SCM_BASE;
	else process.env.TURBO_SCM_BASE = originalTurboBase;
	if (originalTurboHead === undefined) delete process.env.TURBO_SCM_HEAD;
	else process.env.TURBO_SCM_HEAD = originalTurboHead;
	await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
	tempDirs.length = 0;
});

test("respects manual service selection", async () => {
	const single = await planReleaseTargets({ selection: "web" });
	expect(single).toEqual(["web"]);

	const all = await planReleaseTargets({ selection: "all" });
	expect(all).toEqual(["backend", "crawler", "embedding", "web"]);

	expect(planReleaseTargets({ selection: "invalid-svc" })).rejects.toThrow(
		'Invalid release service: "invalid-svc"'
	);
});

test("fails closed if git diff command fails", async () => {
	const failingDiff = async () => {
		throw new Error("fatal: ambiguous argument 'HEAD^'");
	};
	expect(
		planReleaseTargets({
			selection: "affected",
			gitDiffRunner: failingDiff,
		})
	).rejects.toThrow("fatal: ambiguous argument");
});

test("returns empty array for pure non-code changes", async () => {
	const nonCodeDiff = async () => [
		"README.md",
		"apps/docs/content/index.md",
		"apps/docs/package.json",
		"packages/db/README.md",
		".vscode/settings.json",
		".github/ISSUE_TEMPLATE/task.yml",
		".github/workflows/build-docs.yml",
		"LICENSE",
	];
	const result = await planReleaseTargets({
		selection: "affected",
		gitDiffRunner: nonCodeDiff,
	});
	expect(result).toEqual([]);
});

test("triggers all services when root infrastructure files change", async () => {
	const dockerfileDiff = async () => ["Dockerfile"];
	const dockerfileResult = await planReleaseTargets({
		selection: "affected",
		gitDiffRunner: dockerfileDiff,
	});
	expect(dockerfileResult).toEqual(["backend", "crawler", "embedding", "web"]);

	const composeDiff = async () => ["docker-compose.yml"];
	const composeResult = await planReleaseTargets({
		selection: "affected",
		gitDiffRunner: composeDiff,
	});
	expect(composeResult).toEqual(["backend", "crawler", "embedding", "web"]);

	const lockfileDiff = async () => ["bun.lock"];
	const lockfileResult = await planReleaseTargets({
		selection: "affected",
		gitDiffRunner: lockfileDiff,
	});
	expect(lockfileResult).toEqual(["backend", "crawler", "embedding", "web"]);

	const dockerignoreDiff = async () => [".dockerignore"];
	const dockerignoreResult = await planReleaseTargets({
		selection: "affected",
		gitDiffRunner: dockerignoreDiff,
	});
	expect(dockerignoreResult).toEqual(["backend", "crawler", "embedding", "web"]);
});

test("triggers all services when global locale assets change", async () => {
	const localeDiff = async () => ["locale/modules/backend/messages/zh.json"];
	const result = await planReleaseTargets({
		selection: "affected",
		gitDiffRunner: localeDiff,
	});
	expect(result).toEqual(["backend", "crawler", "embedding", "web"]);
});

test("filters by turbo affected packages for workspace-scoped changes", async () => {
	const webDiff = async () => ["apps/web/src/pages/index.astro"];
	const turboRunner = async () => ["@cvsa/web"];
	const result = await planReleaseTargets({
		selection: "affected",
		gitDiffRunner: webDiff,
		turboAffectedRunner: turboRunner,
	});
	expect(result).toEqual(["web"]);
});

test("propagates type-only contract edges from crawler to backend and web", async () => {
	const crawlerDiff = async () => ["apps/crawler/src/controlPlane/index.ts"];
	const turboRunner = async () => ["@cvsa/crawler"];
	const result = await planReleaseTargets({
		selection: "affected",
		gitDiffRunner: crawlerDiff,
		turboAffectedRunner: turboRunner,
	});
	expect(result).toEqual(["backend", "crawler", "web"]);
});

test("propagates type-only contract edges from embedding to backend and web", async () => {
	const embeddingDiff = async () => ["apps/embedding/src/apiContract.ts"];
	const turboRunner = async () => ["@cvsa/embedding"];
	const result = await planReleaseTargets({
		selection: "affected",
		gitDiffRunner: embeddingDiff,
		turboAffectedRunner: turboRunner,
	});
	expect(result).toEqual(["backend", "embedding", "web"]);
});

test("normalizes all-zeros TURBO_SCM_BASE to HEAD^ and passes it to turbo ls --affected", async () => {
	const binDir = await mkdtemp(join(tmpdir(), "cvsa-plan-bunx-"));
	tempDirs.push(binDir);
	const envLog = join(binDir, "env.txt");
	const bunxPath = join(binDir, "bunx");
	await Bun.write(
		bunxPath,
		`#!/bin/sh
printf '%s|%s\n' "$TURBO_SCM_BASE" "$TURBO_SCM_HEAD" > "${envLog}"
printf '{"packages":{"items":[{"name":"@cvsa/web"}]}}\n'
`
	);
	await chmod(bunxPath, 0o755);

	process.env.TURBO_SCM_BASE = "0000000000000000000000000000000000000000";
	process.env.TURBO_SCM_HEAD = "abcdef123456";

	const seenBases: string[] = [];
	const result = await planReleaseTargets({
		selection: "affected",
		gitDiffRunner: async (base) => {
			seenBases.push(base);
			return ["apps/web/src/pages/index.astro"];
		},
		turboAffectedRunner: async (base, head) => {
			seenBases.push(base);
			return defaultTurboAffected(base, head, bunxPath);
		},
	});

	expect(result).toEqual(["web"]);
	expect(seenBases).toEqual(["HEAD^", "HEAD^"]);
	expect((await Bun.file(envLog).text()).trim()).toBe("HEAD^|abcdef123456");
});

import { expect, test } from "bun:test";
import { IsolatedAkariClassifier } from "../src/ml/isolatedAkari";
import { runTaskWithDeadline } from "../src/crawler/shared/taskContext";

test("terminates stuck native work and processes the next request in a replacement process", async () => {
	let deadline = 100;
	const classifier = new IsolatedAkariClassifier(
		() => deadline,
		new URL("./support/akariProcessFixture.ts", import.meta.url)
	);
	try {
		await expect(classifier.classify({ title: "hang" })).rejects.toThrow("timed out");
		deadline = 2000;
		expect(await classifier.classify({ title: "healthy" })).toMatchObject({
			isAccepted: true,
			modelVersion: "fixture",
		});
		await expect(
			runTaskWithDeadline(50, () => classifier.classify({ title: "hang" }))
		).rejects.toThrow("deadline");
		expect(await classifier.checkHealth()).toMatchObject({
			status: "healthy",
			modelLoaded: true,
		});
	} finally {
		classifier.close();
	}
});

test("starts per-inference timeout after dequeue and serves non-blocking cached health while busy", async () => {
	const classifier = new IsolatedAkariClassifier(
		() => 120,
		new URL("./support/akariProcessFixture.ts", import.meta.url),
		{ initTimeoutMs: () => 2000 }
	);
	try {
		// Warm up child so lastHealth is cached and childInitialized is true
		expect(await classifier.classify({ title: "healthy" })).toMatchObject({
			isAccepted: true,
			modelVersion: "fixture",
		});

		// Queue two sequential delayed requests (80ms each > 120ms combined, but each < 120ms)
		const first = classifier.classify({ title: "delay:80" });
		const second = classifier.classify({ title: "delay:80" });

		// checkHealth must return cached state immediately without waiting behind the queue
		const healthStartedAt = performance.now();
		const health = await classifier.checkHealth();
		expect(performance.now() - healthStartedAt).toBeLessThan(40);
		expect(health).toMatchObject({ status: "healthy", modelLoaded: true });

		const [r1, r2] = await Promise.all([first, second]);
		expect(r1?.isAccepted).toBe(true);
		expect(r2?.isAccepted).toBe(true);

		// After a crash/timeout termination, cached lastHealth must be cleared so a busy
		// re-initializing worker does not report stale healthy state.
		await expect(classifier.classify({ title: "hang" })).rejects.toThrow("timed out");
		const reinit = classifier.classify({ title: "delay:80" });
		const busyHealth = await classifier.checkHealth();
		expect(busyHealth).toMatchObject({ status: "degraded", modelLoaded: false });
		expect((await reinit)?.isAccepted).toBe(true);
	} finally {
		classifier.close();
	}
});

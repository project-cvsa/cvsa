import { describe, expect, test } from "bun:test";
import { createEmbeddingApp } from "../src/app";

describe("Embedding health endpoint", () => {
	test("returns 503 degraded when embedding manager is unavailable", async () => {
		const app = createEmbeddingApp(undefined);
		const response = await app.handle(new Request("http://localhost/health"));

		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ status: "degraded" });
	});

	test("returns 200 ok when embedding manager is ready", async () => {
		const app = createEmbeddingApp({
			getEmbedding: async (texts) => texts.map(() => [0.1, 0.2]),
		});
		const response = await app.handle(new Request("http://localhost/health"));

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "ok" });
	});
});

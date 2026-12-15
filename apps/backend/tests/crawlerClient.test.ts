import { describe, expect, spyOn, test } from "bun:test";
import { AppError } from "@cvsa/contracts";
import { callCrawlerApi, callCrawlerRaw } from "@/handlers/crawler/client";

describe("crawler control plane errors", () => {
	for (const [status, code, message] of [
		[404, "NOT_FOUND", "error.not-found"],
		[401, "CRAWLER_UNAVAILABLE", "error.crawler.unavailable"],
		[403, "CRAWLER_UNAVAILABLE", "error.crawler.unavailable"],
		[409, "ENTITY_CONFLICT", "error.crawler.conflict"],
		[429, "CRAWLER_RATE_LIMITED", "error.crawler.rate-limited"],
		[502, "CRAWLER_UNAVAILABLE", "error.crawler.unavailable"],
		[422, "CRAWLER_REQUEST_FAILED", "error.crawler.request-failed"],
	] as const) {
		test(`classifies upstream HTTP ${status}`, async () => {
			const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
				new Response("upstream detail", { status })
			);
			try {
				await callCrawlerApi("/test");
				throw new Error("Expected an error");
			} catch (error) {
				expect(AppError.isAppError(error)).toBe(true);
				if (!AppError.isAppError(error)) throw error;
				expect(error.code).toBe(code);
				expect(error.message).toBe(message);
				if (status === 401 || status === 403) expect(error.statusCode).toBe(502);
			} finally {
				fetchSpy.mockRestore();
			}
		});
	}

	test("passes AbortSignal.timeout to fetch and maps timeouts to CRAWLER_UNAVAILABLE", async () => {
		let receivedSignal: AbortSignal | null | undefined;
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
			_input: string | URL | Request,
			init?: RequestInit
		) => {
			receivedSignal = init?.signal;
			throw new DOMException("The operation timed out.", "TimeoutError");
		}) as unknown as typeof fetch);

		try {
			await callCrawlerApi("/slow", "GET", undefined, undefined, undefined, 50);
			throw new Error("Expected timeout error");
		} catch (error) {
			expect(receivedSignal).toBeInstanceOf(AbortSignal);
			expect(AppError.isAppError(error)).toBe(true);
			if (!AppError.isAppError(error)) throw error;
			expect(error.code).toBe("CRAWLER_UNAVAILABLE");
			expect(error.statusCode).toBe(502);
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("callCrawlerRaw returns streamable Response with AbortSignal timeout", async () => {
		let receivedSignal: AbortSignal | null | undefined;
		const stream = new ReadableStream({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('{"aid":"1"}\n'));
				controller.close();
			},
		});
		const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async (
			_input: string | URL | Request,
			init?: RequestInit
		) => {
			receivedSignal = init?.signal;
			return new Response(stream, {
				status: 200,
				headers: {
					"content-type": "application/x-ndjson",
					"content-disposition": 'attachment; filename="dataset.jsonl"',
				},
			});
		}) as unknown as typeof fetch);

		try {
			const res = await callCrawlerRaw("/discovery/samples/dataset/export", {
				format: "jsonl",
			});
			expect(receivedSignal).toBeInstanceOf(AbortSignal);
			expect(res.body).not.toBeNull();
			expect(res.headers.get("content-type")).toBe("application/x-ndjson");
			expect(await res.text()).toBe('{"aid":"1"}\n');
		} finally {
			fetchSpy.mockRestore();
		}
	});

	test("callCrawlerRaw classifies upstream 409 and 429 identically to callCrawlerApi", async () => {
		for (const [status, code] of [
			[409, "ENTITY_CONFLICT"],
			[429, "CRAWLER_RATE_LIMITED"],
		] as const) {
			const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
				new Response("upstream detail", { status })
			);
			try {
				await callCrawlerRaw("/discovery/samples/dataset/export");
				throw new Error("Expected an error");
			} catch (error) {
				expect(AppError.isAppError(error)).toBe(true);
				if (!AppError.isAppError(error)) throw error;
				expect(error.code).toBe(code);
				expect(error.statusCode).toBe(status);
			} finally {
				fetchSpy.mockRestore();
			}
		}
	});
});

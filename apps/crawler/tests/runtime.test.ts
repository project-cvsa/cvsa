import { MetadataRefreshScheduler } from "../src/controlPlane/metadataRefresh";
import { toInstant, type VideoTracking } from "@cvsa/snapshot-db";
import { describe, expect, test } from "bun:test";
import { createCrawlerMetrics, createCrawlerRuntime } from "../src/crawler";
import { RetryLaterError } from "../src/crawler/shared/retryLater";
import { boundedOperation } from "../src/crawler/shared/boundedOperation";
import { createFakeMq, createFakeSnapshotDb, createTrackingRow } from "../src/crawler/testing";

describe("crawler runtime", () => {
	test("starts dependencies and shuts them down gracefully", async () => {
		const mq = createFakeMq();
		const snapshotDb = createFakeSnapshotDb();
		let initialized = false;
		let shutdown = false;
		let dispatcherStarted = false;
		let dispatcherStopped = false;
		let workerClosed = false;

		const runtime = createCrawlerRuntime({
			mq,
			snapshotDb,
			metrics: createCrawlerMetrics(),
			dispatcher: {
				start() {
					dispatcherStarted = true;
				},
				stop() {
					dispatcherStopped = true;
				},
			},
			worker: {
				async close() {
					workerClosed = true;
				},
			},
			observability: {
				async init(): Promise<void> {
					initialized = true;
				},
				async shutdown(): Promise<void> {
					shutdown = true;
				},
			},
		});

		await runtime.start();
		expect(initialized).toBe(true);
		expect(snapshotDb.connected).toBe(true);
		expect(snapshotDb.healthChecks).toBe(1);
		expect(mq.state.connected).toBe(true);
		expect(dispatcherStarted).toBe(true);

		await runtime.shutdown();
		expect(shutdown).toBe(true);
		expect(snapshotDb.disconnected).toBe(true);
		expect(mq.state.closed).toBe(true);
		expect(dispatcherStopped).toBe(true);
		expect(workerClosed).toBe(true);
	});
	test("releases dependencies when final metrics persistence fails", async () => {
		const mq = createFakeMq();
		const snapshotDb = createFakeSnapshotDb();
		let telemetryStopped = false;
		const runtime = createCrawlerRuntime({
			mq,
			snapshotDb,
			statsCollector: {
				startPeriodicFlush() {},
				stopPeriodicFlush() {},
				async flush() {
					throw new Error("metrics write failed");
				},
			},
			observability: {
				async init() {},
				async shutdown() {
					telemetryStopped = true;
				},
			},
		});
		await runtime.start();
		await expect(runtime.shutdown()).rejects.toThrow("metrics write failed");
		expect(mq.state.closed).toBe(true);
		expect(snapshotDb.disconnected).toBe(true);
		expect(telemetryStopped).toBe(true);
	});
	test("waits for a metadata refresh already in progress before completing shutdown", async () => {
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<VideoTracking[]>();
		const scheduler = new MetadataRefreshScheduler({
			async listDueMetadata() {
				entered.resolve();
				return release.promise;
			},
			trackingRepository: { async updateSchedule() {} },
			discoveryRepository: {
				async upsertMetadataWithResult() {
					throw new Error("No metadata expected");
				},
			},
			bilibiliClient: {
				async getVideoDetails() {
					throw new Error("No details expected");
				},
			},
		});
		const finished: string[] = [];
		const refresh = scheduler.refreshDue().then(() => {
			finished.push("refreshed");
		});
		await entered.promise;
		const closed = scheduler.close().then(() => {
			finished.push("closed");
		});
		expect(finished).toEqual([]);
		release.resolve([]);
		await Promise.all([refresh, closed]);
		expect(finished).toEqual(["refreshed", "closed"]);
	});

	test("respects live isAutoRefreshEnabled flag on periodic ticks while keeping manual refreshDue working", async () => {
		let listCalls = 0;
		let autoEnabled = false;
		const scheduler = new MetadataRefreshScheduler(
			{
				async listDueMetadata() {
					listCalls++;
					return [];
				},
				trackingRepository: { async updateSchedule() {} },
				discoveryRepository: {
					async upsertMetadataWithResult() {
						throw new Error("No metadata expected");
					},
				},
				bilibiliClient: {
					async getVideoDetails() {
						throw new Error("No details expected");
					},
				},
			},
			{
				intervalMs: 15,
				isAutoRefreshEnabled: () => autoEnabled,
			}
		);

		// Manual refreshDue works even when auto refresh is disabled
		await scheduler.refreshDue();
		expect(listCalls).toBe(1);

		scheduler.start(15);
		await Bun.sleep(40);
		// Periodic ticks were skipped while autoEnabled = false
		expect(listCalls).toBe(1);

		autoEnabled = true;
		await Bun.sleep(40);
		await scheduler.close();
		expect(listCalls).toBeGreaterThan(1);
	});

	test("starts workers only after DB, filter, network runtime, and Bilibili session initialize, and tears down in strict order", async () => {
		const events: string[] = [];
		const mq = createFakeMq();
		const origConnect = mq.connect.bind(mq);
		const origStartWorkers = mq.startWorkers?.bind(mq);
		const origCloseWorkers = mq.closeWorkers?.bind(mq);
		const origClose = mq.close.bind(mq);
		mq.connect = async () => {
			events.push("mq.connect");
			await origConnect();
		};
		mq.startWorkers = async () => {
			events.push("mq.startWorkers");
			await origStartWorkers?.();
		};
		mq.closeWorkers = async () => {
			events.push("mq.closeWorkers");
			await origCloseWorkers?.();
		};
		mq.close = async () => {
			events.push("mq.close");
			await origClose();
		};

		const snapshotDb = createFakeSnapshotDb();
		const origDbConnect = snapshotDb.connect.bind(snapshotDb);
		const origDbDisconnect = snapshotDb.disconnect.bind(snapshotDb);
		snapshotDb.connect = async () => {
			events.push("db.connect");
			await origDbConnect();
		};
		snapshotDb.disconnect = async () => {
			events.push("db.disconnect");
			await origDbDisconnect();
		};

		const runtime = createCrawlerRuntime({
			mq,
			snapshotDb,
			discoveryFilter: {
				async initialize() {
					events.push("filter.initialize");
				},
			},
			networkRuntime: {
				async load() {
					events.push("network.load");
					return true;
				},
				startPolling() {},
				stopPolling() {},
				async close() {
					events.push("network.close");
				},
			},
			bilibiliClient: {
				async start() {
					events.push("bilibili.start");
				},
				async stop() {
					events.push("bilibili.stop");
				},
			},
			statsCollector: {
				startPeriodicFlush() {},
				stopPeriodicFlush() {},
				async close() {
					events.push("stats.close");
				},
			},
			worker: {
				async close() {
					events.push("worker.close");
				},
			},
			observability: {
				async init() {},
				async shutdown() {
					events.push("otel.shutdown");
				},
			},
		});

		await runtime.start();
		expect(events).toEqual([
			"db.connect",
			"mq.connect",
			"filter.initialize",
			"network.load",
			"bilibili.start",
			"mq.startWorkers",
		]);

		events.length = 0;
		await runtime.shutdown();
		expect(events).toEqual([
			"worker.close",
			"mq.closeWorkers",
			"bilibili.stop",
			"network.close",
			"stats.close",
			"mq.close",
			"db.disconnect",
			"otel.shutdown",
		]);
	});

	test("boundedOperation swallows late rejections from abandoned work after timeout", async () => {
		const deferred = Promise.withResolvers<string>();
		let unhandled = false;
		const onUnhandled = () => {
			unhandled = true;
		};
		process.on("unhandledRejection", onUnhandled);
		try {
			await expect(boundedOperation(() => deferred.promise, 10)).rejects.toThrow("timed out");
			deferred.reject(new Error("late failure after timeout"));
			await Bun.sleep(20);
			expect(unhandled).toBe(false);
		} finally {
			process.off("unhandledRejection", onUnhandled);
		}
	});

	test("MetadataRefreshScheduler aborts current batch on RetryLaterError and never clobbers tracking lastError", async () => {
		const row1 = createTrackingRow(101n, {
			nextMetadataAt: toInstant(new Date(Date.now() - 1_000)),
			lastError: "video_missing_from_stats_response",
		});
		const row2 = createTrackingRow(102n, {
			nextMetadataAt: toInstant(new Date(Date.now() - 1_000)),
			lastError: "video_missing_from_stats_response",
		});
		const fetchedAids: bigint[] = [];
		const scheduleUpdates: Array<{ aid: bigint; update: Record<string, unknown> }> = [];
		const scheduler = new MetadataRefreshScheduler({
			async listDueMetadata() {
				return [row1, row2];
			},
			trackingRepository: {
				async updateSchedule(aid, update) {
					scheduleUpdates.push({ aid, update: { ...update } });
				},
			},
			discoveryRepository: {
				async upsertMetadataWithResult() {
					throw new Error("Should not upsert when rate limited");
				},
			},
			bilibiliClient: {
				async getVideoDetails(aid) {
					fetchedAids.push(BigInt(aid));
					throw new RetryLaterError(5_000, "upstream");
				},
			},
		});

		const refreshed = await scheduler.refreshDue();
		expect(refreshed).toBe(0);
		// Must break immediately after row1 hits RetryLaterError instead of calling row2
		expect(fetchedAids).toEqual([101n]);
		expect(scheduleUpdates).toHaveLength(1);
		expect(scheduleUpdates[0]?.update.lastError).toBeUndefined();
		expect(scheduleUpdates[0]?.update.nextMetadataAt).toBeDefined();
	});

	test("runtime shutdown still flushes stats and disconnects MQ/DB even if an earlier close step throws", async () => {
		const mq = createFakeMq();
		const snapshotDb = createFakeSnapshotDb();
		let statsClosed = false;
		let telemetryStopped = false;
		const runtime = createCrawlerRuntime({
			mq,
			snapshotDb,
			worker: {
				async close() {
					throw new Error("worker close boom");
				},
			},
			statsCollector: {
				startPeriodicFlush() {},
				stopPeriodicFlush() {},
				async close() {
					statsClosed = true;
				},
			},
			observability: {
				async init() {},
				async shutdown() {
					telemetryStopped = true;
				},
			},
		});

		await runtime.start();
		await expect(runtime.shutdown()).rejects.toThrow("worker close boom");
		expect(statsClosed).toBe(true);
		expect(mq.state.closed).toBe(true);
		expect(snapshotDb.disconnected).toBe(true);
		expect(telemetryStopped).toBe(true);
	});

	test("MetadataRefreshScheduler stop aborts remaining items in an active batch", async () => {
		const row1 = createTrackingRow(201n, {
			nextMetadataAt: toInstant(new Date(Date.now() - 1_000)),
		});
		const row2 = createTrackingRow(202n, {
			nextMetadataAt: toInstant(new Date(Date.now() - 1_000)),
		});
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const fetchedAids: bigint[] = [];
		const scheduler = new MetadataRefreshScheduler({
			async listDueMetadata() {
				return [row1, row2];
			},
			trackingRepository: { async updateSchedule() {} },
			discoveryRepository: {
				async upsertMetadataWithResult() {
					return {
						row: {
							aid: 201n,
							bvid: "BV1000000201",
							cid: null,
							videos: 1,
							tid: null,
							tidV2: null,
							tname: null,
							tnameV2: null,
							copyright: null,
							pic: null,
							title: "t",
							pubdate: null,
							ctime: null,
							description: null,
							descV2: null,
							state: 0,
							duration: 10,
							Dynamic: null,
							dimension: null,
							mid: null,
							ownerName: null,
							ownerFace: null,
							pages: null,
							staff: null,
							rights: null,
							honorReply: null,
							tags: null,
							videoStatus: "normal",
							filterDecision: "accepted",
							modelScore: null,
							modelVersion: null,
							discoverySource: null,
							discoveryContext: null,
							capturedAt: toInstant(new Date()),
							updatedAt: toInstant(new Date()),
						},
						change: "unchanged",
					};
				},
			},
			bilibiliClient: {
				async getVideoDetails(aid) {
					fetchedAids.push(BigInt(aid));
					entered.resolve();
					await release.promise;
					throw new Error("stop test");
				},
			},
		});

		const refresh = scheduler.refreshDue();
		await entered.promise;
		const closing = scheduler.close();
		release.resolve();
		await Promise.all([refresh, closing]);
		expect(fetchedAids).toEqual([201n]);
	});
});

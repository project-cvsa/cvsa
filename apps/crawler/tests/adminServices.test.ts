import { describe, expect, test } from "bun:test";
import type { DiscoveryJobProgress } from "@cvsa/contracts";
import { toInstant } from "@cvsa/snapshot-db";
import { DiscoveryAdminService } from "../src/crawler/discovery/adminService";
import { CrawlerAdminStatsService } from "../src/crawler/stats/adminService";
import { CrawlerStatsCollector } from "../src/crawler/stats/collector";
import type { CrawlerQueue, CrawlerQueueJobFullDetail } from "../src/crawler/shared/types";
import {
	createFakeMq,
	InMemoryDiscoveryRepository,
	InMemoryStatsStore,
	InMemoryTrackingRepository,
} from "../src/crawler/testing/fakes";

function queueWith(jobs: CrawlerQueueJobFullDetail[]): CrawlerQueue<unknown> {
	return {
		async add() {},
		async getJobCounts() {
			return {
				active: jobs.filter((j) => j.state === "active").length,
				waiting: jobs.filter((j) => j.state === "waiting").length,
				delayed: jobs.filter((j) => j.state === "delayed").length,
				failed: jobs.filter((j) => j.state === "failed").length,
				completed: jobs.filter((j) => j.state === "completed").length,
			};
		},
		async getJobs(states = [], limit = 50, offset = 0) {
			return jobs
				.filter((job) => states.some((state) => state === job.state))
				.slice(offset, offset + limit);
		},
		async getJobDetail(id) {
			return jobs.find((job) => job.id === id) ?? null;
		},
		async retryJob(id) {
			const job = jobs.find((job) => job.id === id);
			if (!job) return false;
			job.state = "waiting";
			return true;
		},
		async removeJob(id) {
			const index = jobs.findIndex((job) => job.id === id);
			if (index < 0) return false;
			jobs.splice(index, 1);
			return true;
		},
		async close() {},
	};
}
let nextTimestamp = Date.now() - 1_000_000;
function job(id: string, state = "waiting"): CrawlerQueueJobFullDetail {
	return {
		id,
		state,
		name: `job-${id}`,
		timestamp: nextTimestamp++,
		attempts: 1,
		data: { aid: id },
		opts: { attempts: 3 },
		returnvalue: { saved: true },
		stacktrace: ["example stack"],
	};
}

describe("crawler admin services", () => {
	test("counts and pages across queues and states without capping the reported total", async () => {
		const tracking = queueWith(Array.from({ length: 130 }, (_, index) => job(String(index))));
		const discovery = queueWith([job("failed-discovery", "failed"), job("done", "completed")]);
		const service = new CrawlerAdminStatsService(
			{ tracking, discovery },
			new CrawlerStatsCollector()
		);
		const page = await service.jobs({ limit: 5, offset: 128 });
		expect(page.total).toBe(132);
		expect(page.items.map((item) => item.id)).toEqual([
			"128",
			"129",
			"failed-discovery",
			"done",
		]);
		expect((await service.jobs({ limit: 5, state: "failed" })).items[0]?.queue).toBe(
			"discovery"
		);
	});
	test("preserves detail data and restricts retry and removal to valid states", async () => {
		const tracking = queueWith([job("active", "active"), job("failed", "failed")]);
		const service = new CrawlerAdminStatsService(
			{ tracking, discovery: queueWith([]) },
			new CrawlerStatsCollector()
		);
		expect((await service.detail("tracking", "failed")).returnvalue).toEqual({ saved: true });
		await expect(service.retry("tracking", "active")).rejects.toMatchObject({
			statusCode: 409,
		});
		await expect(service.remove("tracking", "active")).rejects.toMatchObject({
			statusCode: 409,
		});
		expect(await service.retry("tracking", "failed")).toEqual({ ok: true });
		expect((await service.detail("tracking", "failed")).state).toBe("waiting");
		await service.remove("tracking", "failed");
		await expect(service.detail("tracking", "failed")).rejects.toMatchObject({
			statusCode: 404,
		});
	});
	test("discovery shows actual progress and excludes waiting jobs from the active list", async () => {
		const progress: DiscoveryJobProgress = {
			stage: "searching",
			target: "洛天依",
			order: "pubdate",
			page: 2,
			candidates: 18,
			queued: 3,
			updatedAt: new Date().toISOString(),
		};
		const queue = queueWith([
			{
				...job("active", "active"),
				data: {
					type: "search-sweep",
					mode: "deep",
					config: { keywords: ["洛天依", "乐正绫"], from: 1767225600, to: 1767312000 },
				},
				progress,
			},
			job("waiting"),
			job("done", "completed"),
		]);
		let now = Date.UTC(2026, 0, 1);
		const stats = new CrawlerStatsCollector({ now: () => now });
		stats.record("candidatesFinished", 15);
		now += 60_000;
		const service = new DiscoveryAdminService(
			queue,
			new InMemoryDiscoveryRepository(),
			stats,
			new InMemoryTrackingRepository()
		);
		const status = await service.getStatus();
		expect(status.activeJobs.map((item) => item.id)).toEqual(["active"]);
		expect(status.activeJobs[0]?.progress?.page).toBe(2);
		expect(status.activeJobs[0]?.progress?.queued).toBe(3);
		expect(status.activeJobs[0]?.target).toBe("洛天依");
		expect(status.activeJobs[0]?.task).toEqual({
			type: "search-sweep",
			mode: "deep",
			config: { keywords: ["洛天依", "乐正绫"], from: 1767225600, to: 1767312000 },
		});
		expect(status.recentJobs[0]?.id).toBe("done");
		expect(status.recentJobs[0]?.progress).toBeNull();
		expect(status.active).toBe(true);
		expect(status.counts).toMatchObject({ waiting: 1, active: 1, delayed: 0, failed: 0 });
		expect(status.candidatesPerMin).toBeGreaterThan(0);
		expect(status.counts.oldestWaitSec).toBeGreaterThanOrEqual(10);
	});
	test("ignores malformed job progress instead of failing the status query", async () => {
		const queue = queueWith([
			{ ...job("active", "active"), progress: { stage: "bogus", candidates: -1 } },
		]);
		const service = new DiscoveryAdminService(
			queue,
			new InMemoryDiscoveryRepository(),
			new CrawlerStatsCollector(),
			new InMemoryTrackingRepository()
		);
		const status = await service.getStatus();
		expect(status.activeJobs).toHaveLength(1);
		expect(status.activeJobs[0]?.progress).toBeNull();
		// Without a valid progress document the target falls back to the job data.
		expect(status.activeJobs[0]?.target).toBe("active");
	});
	test("queries candidates beyond the first 200 rows and returns the full matching total", async () => {
		const repository = new InMemoryDiscoveryRepository();
		for (let index = 1; index <= 230; index++)
			await repository.upsertSample({
				aid: BigInt(index),
				bvid: `BV${index}`,
				title: `candidate-${index}`,
				decision: "model_rejected",
				modelVersion: "test",
				probabilities: [],
				songProbability: index / 230,
				createdAt: toInstant(new Date(index * 1000)),
			});
		const service = new DiscoveryAdminService(
			queueWith([]),
			repository,
			new CrawlerStatsCollector(),
			new InMemoryTrackingRepository()
		);
		const page = await service.listSamples({
			limit: 10,
			offset: 210,
			sortBy: "confidence",
			sortOrder: "asc",
			decision: "model_rejected",
		});
		expect(page.total).toBe(230);
		expect(page.items[0]?.aid).toBe("211");
		const search = await service.listSamples({
			limit: 10,
			offset: 0,
			search: "candidate-1",
			maxConfidence: 0.1,
		});
		expect(search.total).toBe(11);
	});
	test("manual acceptance promotes a rejected candidate; rejection removes it from tracking", async () => {
		const repository = new InMemoryDiscoveryRepository();
		const tracking = new InMemoryTrackingRepository();
		await repository.upsertSample({
			aid: 1n,
			bvid: "BV1",
			title: "candidate",
			decision: "model_rejected",
			modelVersion: "test",
			probabilities: [],
			songProbability: 0.1,
		});
		const service = new DiscoveryAdminService(
			queueWith([]),
			repository,
			new CrawlerStatsCollector(),
			tracking
		);
		const accepted = await service.label(1n, 1);
		expect(accepted.humanLabel).toBe(1);
		expect(accepted.labeledAt).not.toBeNull();
		expect(await tracking.getTracking(1n)).toMatchObject({
			state: "new",
			scheduleReason: "initial",
		});
		const rejected = await service.label(1n, 0);
		expect(rejected.humanLabel).toBe(0);
		expect(rejected.labeledAt).not.toBeNull();
		expect(await tracking.getTracking(1n)).toBeNull();
		await expect(service.label(999n, 1)).rejects.toMatchObject({ statusCode: 404 });
	});
	test("uncertain label records uncertain annotation, keeps curation pending, preserves tracking, and populates pic and annotationsCount", async () => {
		const repository = new InMemoryDiscoveryRepository();
		const tracking = new InMemoryTrackingRepository();
		await repository.upsertMetadata({
			aid: 11n,
			bvid: "BV11",
			title: "ambiguous candidate",
			pic: "https://i0.hdslb.com/bfs/archive/sample.jpg",
		});
		await repository.upsertSample({
			aid: 11n,
			bvid: "BV11",
			title: "ambiguous candidate",
			decision: "model_accepted",
			modelVersion: "test",
			probabilities: [0.4, 0.6],
			songProbability: 0.6,
		});
		await tracking.upsertTracking({
			aid: 11n,
			state: "new",
			nextSnapshotAt: toInstant(new Date()),
		});
		const service = new DiscoveryAdminService(
			queueWith([]),
			repository,
			new CrawlerStatsCollector(),
			tracking
		);

		const result = await service.label(11n, 0, {
			userId: "editor-1",
			decision: "uncertain",
			tags: ["待复核"],
			notes: "needs second opinion",
		});

		expect(result.curationStatus).toBe("pending");
		expect(result.humanLabel).toBeNull();
		expect(result.pic).toBe("https://i0.hdslb.com/bfs/archive/sample.jpg");
		expect(result.annotationsCount).toBe(1);
		expect(await tracking.getTracking(11n)).not.toBeNull();

		const annotations = await service.listAnnotations(11n);
		expect(annotations).toHaveLength(1);
		expect(annotations[0]).toMatchObject({
			userId: "editor-1",
			decision: "uncertain",
			tags: ["待复核"],
			notes: "needs second opinion",
		});
	});
	test("supports multi-user annotation history and explicit curation decisions", async () => {
		const repository = new InMemoryDiscoveryRepository();
		const tracking = new InMemoryTrackingRepository();
		await repository.upsertSample({
			aid: 42n,
			bvid: "BV42",
			title: "vocaloid candidate",
			decision: "model_rejected",
			modelVersion: "test",
			probabilities: [],
			songProbability: 0.35,
		});
		const service = new DiscoveryAdminService(
			queueWith([]),
			repository,
			new CrawlerStatsCollector(),
			tracking
		);

		// Multiple users annotate
		const a1 = await service.annotate(42n, "user_alice", {
			decision: "accepted",
			tags: ["vocaloid", "hatsune_miku"],
			notes: "Original song by Mitchie M",
		});
		expect(a1.userId).toBe("user_alice");
		expect(a1.decision).toBe("accepted");
		expect(a1.tags).toEqual(["vocaloid", "hatsune_miku"]);

		const a2 = await service.annotate(42n, "user_bob", {
			decision: "accepted",
			tags: ["vocaloid"],
		});
		expect(a2.userId).toBe("user_bob");

		const history = await service.listAnnotations(42n);
		expect(history.length).toBe(2);
		expect(history[0]?.userId).toBe("user_bob");
		expect(history[1]?.userId).toBe("user_alice");

		// Curator issues final verdict
		const curation = await service.curate(
			42n,
			"lead_curator",
			"accepted",
			"Consensus verified"
		);
		expect(curation.status).toBe("accepted");
		expect(curation.curatedBy).toBe("lead_curator");
		expect(await tracking.getTracking(42n)).toMatchObject({ state: "new" });

		// Verify listing reflects curation and annotation counts
		const list = await service.listSamples({ limit: 10, offset: 0 });
		const item = list.items.find((i) => i.aid === "42");
		expect(item?.curationStatus).toBe("accepted");
		expect(item?.curatedBy).toBe("lead_curator");
		expect(item?.annotationsCount).toBe(2);
	});
	test("untrack labels the sample as human rejected before deleting tracking", async () => {
		const repository = new InMemoryDiscoveryRepository();
		const tracking = new InMemoryTrackingRepository();
		await repository.upsertSample({
			aid: 2n,
			bvid: "BV2",
			title: "candidate",
			decision: "model_accepted",
			modelVersion: "test",
			probabilities: [],
			songProbability: 0.9,
		});
		await tracking.upsertTracking({
			aid: 2n,
			state: "regular",
			nextSnapshotAt: toInstant(new Date()),
		});
		const service = new DiscoveryAdminService(
			queueWith([]),
			repository,
			new CrawlerStatsCollector(),
			tracking
		);

		await service.untrack(2n);

		expect((await repository.getSample(2n))?.humanLabel).toBe(0);
		expect(await tracking.getTracking(2n)).toBeNull();
	});
	test("untrack keeps tracking when the discovery sample is missing", async () => {
		const repository = new InMemoryDiscoveryRepository();
		const tracking = new InMemoryTrackingRepository();
		await tracking.upsertTracking({
			aid: 3n,
			state: "regular",
			nextSnapshotAt: toInstant(new Date()),
		});
		const service = new DiscoveryAdminService(
			queueWith([]),
			repository,
			new CrawlerStatsCollector(),
			tracking
		);

		await expect(service.untrack(3n)).rejects.toMatchObject({ statusCode: 404 });

		expect(await tracking.getTracking(3n)).not.toBeNull();
	});
	test("backfillMetadata fetches video details from Bilibili and refreshes tracking", async () => {
		const repository = new InMemoryDiscoveryRepository();
		const tracking = new InMemoryTrackingRepository();
		const fakeBilibiliClient = {
			getVideoDetails: async (aid: bigint) => ({
				View: {
					aid: Number(aid),
					bvid: `BV${aid}`,
					title: `Title ${aid}`,
					desc: `Desc ${aid}`,
					pic: `http://pic/${aid}`,
					cid: 99999,
					duration: 180,
					pubdate: 1700000000,
					owner: { mid: 10, name: "P Name" },
					stat: { view: 5000 },
				},
				Tags: [{ tag_id: 1, tag_name: "vocaloid" }],
			}),
		};

		// Seed a tracked video with incomplete metadata
		await tracking.upsertTracking({
			aid: 100n,
			state: "regular",
			nextSnapshotAt: toInstant(new Date()),
		});
		await repository.upsertMetadata({
			aid: 100n,
			bvid: "BV100",
			title: "Incomplete",
			duration: 0,
			videoStatus: "normal",
			filterDecision: "model_accepted",
		});

		const service = new DiscoveryAdminService(
			queueWith([]),
			repository,
			new CrawlerStatsCollector(),
			tracking,
			fakeBilibiliClient as unknown as ConstructorParameters<typeof DiscoveryAdminService>[4]
		);

		const result = await service.backfillMetadata({ aids: [100n] });
		expect(result.requested).toBe(1);
		expect(result.succeeded).toBe(1);
		expect(result.failed).toBe(0);

		const updated = await repository.getMetadata(100n);
		expect(updated?.cid).toBe(99999n);
		expect(updated?.duration).toBe(180);
	});
	test("exportDataset formats curated and human-labeled samples into training dataset", async () => {
		const repository = new InMemoryDiscoveryRepository();
		const tracking = new InMemoryTrackingRepository();

		await repository.upsertSample({
			aid: 10n,
			bvid: "BV10",
			title: "Sample 10 Positive",
			decision: "model_accepted",
			modelVersion: "v1",
			probabilities: [],
			songProbability: 0.95,
		});
		await repository.labelSample(10n, 1);

		await repository.upsertSample({
			aid: 20n,
			bvid: "BV20",
			title: "Sample 20 Negative",
			decision: "model_rejected",
			modelVersion: "v1",
			probabilities: [],
			songProbability: 0.05,
		});
		await repository.labelSample(20n, 0);

		const service = new DiscoveryAdminService(
			queueWith([]),
			repository,
			new CrawlerStatsCollector(),
			tracking
		);

		const jsonlResult = await service.exportDataset({ format: "jsonl" });
		expect(jsonlResult.items).toHaveLength(2);
		expect(jsonlResult.mimeType).toBe("application/x-ndjson");
		expect(jsonlResult.formatted).toContain('"label":1');
		expect(jsonlResult.formatted).toContain('"label":0');

		const jsonResult = await service.exportDataset({ format: "json", status: "accepted" });
		expect(jsonResult.items).toHaveLength(1);
		expect(jsonResult.items[0]?.label).toBe(1);
		expect(jsonResult.mimeType).toBe("application/json");
	});
	test("exportDataset exports more than 200 labeled samples across pagination batches", async () => {
		const repository = new InMemoryDiscoveryRepository();
		const tracking = new InMemoryTrackingRepository();

		for (let i = 1; i <= 550; i++) {
			await repository.upsertSample({
				aid: BigInt(i),
				bvid: `BV${i}`,
				title: `Sample ${i}`,
				decision: "model_accepted",
				modelVersion: "v1",
				probabilities: [0.1, 0.9],
				songProbability: 0.9,
			});
			await repository.labelSample(BigInt(i), 1);
		}

		const service = new DiscoveryAdminService(
			queueWith([]),
			repository,
			new CrawlerStatsCollector(),
			tracking
		);

		const result = await service.exportDataset({ format: "jsonl", status: "all" });
		expect(result.items).toHaveLength(550);
	});
	test("custom ranges use the same minute rates and keep transport and business results separate", async () => {
		let now = Date.UTC(2026, 0, 1);
		const collector = new CrawlerStatsCollector({
			now: () => now,
			store: new InMemoryStatsStore(),
		});
		collector.record("videosRecorded", 90);
		for (let index = 0; index < 400; index++) collector.recordHttpAttempt(10, "success");
		for (let index = 0; index < 100; index++) collector.recordHttpAttempt(10, "business_error");
		for (let index = 0; index < 40; index++) collector.recordHttpAttempt(10, "timeout");
		for (let index = 0; index < 90; index++)
			collector.recordDatabase("tracking", "query", 10, "failure");
		now += 30_000;
		await collector.flush();
		now += 30_000;
		const service = new CrawlerAdminStatsService(
			{ tracking: queueWith([]), discovery: queueWith([]) },
			collector
		);
		const custom = await service.overview({ window: "1h", minutes: 90 });
		expect(custom.minutes).toBe(90);
		expect(custom.range.seconds).toBe(5400);
		expect(custom.counters.videosRecorded).toBe(90);
		expect(custom.ratios.httpTransportSuccess).toBeCloseTo(500 / 540);
		expect(custom.network["default|other|unknown"]?.businessError).toBe(100);
		expect(custom.network["default|other|unknown"]?.timeout).toBe(40);
		const point = custom.series.find(
			(item) => Date.parse(item.bucketTime) === Date.UTC(2026, 0, 1)
		);
		expect(point?.metrics.videosPerMin).toBe(90);
		expect(custom.database.byOperation["tracking.query"]?.failure).toBe(90);
	});
	test("pages jobs across queue boundaries with the requested limit", async () => {
		const tracking = queueWith([job("t0", "active"), job("t1", "active"), job("t2", "active")]);
		const discovery = queueWith([
			job("d0", "active"),
			job("d1", "active"),
			job("d2", "active"),
			job("d3", "active"),
		]);
		const service = new CrawlerAdminStatsService(
			{ tracking, discovery },
			new CrawlerStatsCollector()
		);

		const first = await service.jobs({ queue: "all", state: "active", limit: 4, offset: 2 });
		expect(first.total).toBe(7);
		expect(first.items.map((item) => item.id)).toEqual(["t2", "d0", "d1", "d2"]);

		const tail = await service.jobs({ queue: "all", state: "active", limit: 4, offset: 6 });
		expect(tail.items.map((item) => item.id)).toEqual(["d3"]);

		const overflow = await service.jobs({ queue: "all", state: "active", limit: 4, offset: 7 });
		expect(overflow.items).toEqual([]);
		expect(overflow.total).toBe(7);
	});
	test("applies the offset across state boundaries and keeps per-state totals intact", async () => {
		const tracking = queueWith([
			job("w0"),
			job("w1"),
			job("w2"),
			job("f0", "failed"),
			job("f1", "failed"),
		]);
		const discovery = queueWith([job("w3"), job("f2", "failed")]);
		const service = new CrawlerAdminStatsService(
			{ tracking, discovery },
			new CrawlerStatsCollector()
		);

		// First-enqueue order: tracking w0,w1,w2,f0,f1 then discovery w3,f2.
		const page = await service.jobs({ limit: 3, offset: 2 });
		expect(page.total).toBe(7);
		expect(page.items.map((item) => item.id)).toEqual(["w2", "f0", "f1"]);
	});
	test("keeps the full total when a page is smaller than a state's depth", async () => {
		const tracking = queueWith(Array.from({ length: 130 }, (_, index) => job(String(index))));
		const service = new CrawlerAdminStatsService(
			{ tracking, discovery: queueWith([]) },
			new CrawlerStatsCollector()
		);

		const page = await service.jobs({ limit: 5, offset: 0 });
		expect(page.total).toBe(130);
		expect(page.items.map((item) => item.id)).toEqual(["0", "1", "2", "3", "4"]);
		expect(page.items.every((item) => item.queue === "tracking")).toBe(true);

		const middle = await service.jobs({ limit: 5, offset: 126 });
		expect(middle.items.map((item) => item.id)).toEqual(["126", "127", "128", "129"]);
	});
	test("state=all includes completed jobs and counts every queue and state", async () => {
		const tracking = queueWith([
			job("w0"),
			job("w1"),
			job("f0", "failed"),
			job("c0", "completed"),
		]);
		const discovery = queueWith([job("w2"), job("c1", "completed")]);
		const service = new CrawlerAdminStatsService(
			{ tracking, discovery },
			new CrawlerStatsCollector()
		);

		const page = await service.jobs({ limit: 100 });
		expect(page.total).toBe(6);
		// Jobs are ordered by first-enqueue time, then queue and id.
		expect(page.items.map((item) => `${item.queue}:${item.id}:${item.state}`)).toEqual([
			"tracking:w0:waiting",
			"tracking:w1:waiting",
			"tracking:f0:failed",
			"tracking:c0:completed",
			"discovery:w2:waiting",
			"discovery:c1:completed",
		]);
		expect(page.items.filter((item) => item.state === "completed")).toHaveLength(2);
	});
	test("fake queue pages jobs, scopes ids per queue and round-trips job detail", async () => {
		const mq = createFakeMq();
		const tracking = mq.createQueue<{ aid: string }>("snapshot-batch");
		const discovery = mq.createQueue<{ aid: string }>("crawler-discovery");
		await tracking.add("process-batch", { aid: "1" });
		await tracking.add("process-batch", { aid: "2" });
		await discovery.add("detail-3", { aid: "3" });
		await tracking.add("late", { aid: "4" }, { delay: 1_000 });

		expect((await tracking.getJobs(undefined, 1, 0)).map((item) => item.id)).toEqual(["1"]);
		expect((await tracking.getJobs(undefined, 1, 1)).map((item) => item.id)).toEqual(["2"]);
		expect(await tracking.getJobs(undefined, 0, 0)).toEqual([]);
		// Job ids are queue scoped, exactly like BullMQ.
		expect((await discovery.getJobs()).map((item) => item.id)).toEqual(["1"]);

		const detail = await tracking.getJobDetail("2");
		expect(detail).toMatchObject({
			id: "2",
			name: "process-batch",
			data: { aid: "2" },
			state: "waiting",
			attempts: 0,
		});
		expect(detail?.stacktrace).toBeNull();

		expect(await tracking.getJobCounts()).toEqual({
			waiting: 2,
			active: 0,
			delayed: 1,
			failed: 0,
			completed: 0,
		});
		expect(await discovery.getJobCounts()).toEqual({
			waiting: 1,
			active: 0,
			delayed: 0,
			failed: 0,
			completed: 0,
		});

		const failedJob = mq.state.queuedJobs[0];
		if (!failedJob) throw new Error("expected a queued job");
		failedJob.state = "failed";
		failedJob.failedReason = "boom";
		expect(await tracking.retryJob("1")).toBe(true);
		expect(await tracking.getJobDetail("1")).toMatchObject({
			state: "waiting",
			failedReason: null,
		});
		expect(await tracking.getJobDetail("99")).toBeNull();
		expect(await tracking.retryJob("99")).toBe(false);

		expect(await tracking.removeJob("2")).toBe(true);
		expect(await tracking.removeJob("2")).toBe(false);
		expect(await tracking.getJobDetail("2")).toBeNull();
		expect((await tracking.getJobCounts()).waiting).toBe(1);
	});

	test("overview prefers fresh pre-sampled crawler_stats_state rows and falls back only when stale", async () => {
		let now = Date.UTC(2026, 0, 1, 1, 0, 0);
		const store = new InMemoryStatsStore();
		const collector = new CrawlerStatsCollector({ now: () => now, store });
		await store.saveStates([
			{
				sampledAt: toInstant(new Date(now - 15_000)),
				scope: "global",
				item: "tracking",
				status: "success",
				data: {
					total: 42,
					byState: { regular: 42 },
					byPriority: { "2": 42 },
					neverCaptured: 0,
					freshness: { count: 42, meanSec: 10, quantilesSec: { "0.5": 10 }, maxSec: 20 },
					freshnessByState: {},
					freshnessByPriority: {},
					dueNow: 3,
					metadataDue: 1,
					maxOverdueLagSec: 5,
				},
			},
			{
				sampledAt: toInstant(new Date(now - 15_000)),
				scope: "global",
				item: "queues",
				status: "success",
				data: {
					tracking: {
						waiting: 7,
						prioritized: 0,
						active: 1,
						delayed: 0,
						failed: 0,
						completed: 0,
						oldestWaitSec: 0,
						activeAgeSec: 0,
					},
				},
			},
		]);

		let liveTrackingCalls = 0;
		let liveQueueCalls = 0;
		const service = new CrawlerAdminStatsService(
			{ tracking: queueWith([]), discovery: queueWith([]) },
			collector,
			{
				async trackingState() {
					liveTrackingCalls++;
					return {
						total: 99,
						byState: { regular: 99 },
						byPriority: { "2": 99 },
						neverCaptured: 0,
						freshness: { count: 99, meanSec: 1, quantilesSec: {}, maxSec: 2 },
						freshnessByState: {},
						freshnessByPriority: {},
						dueNow: 0,
						metadataDue: 0,
						maxOverdueLagSec: 0,
					};
				},
				async queueCounts() {
					liveQueueCalls++;
					return {
						tracking: {
							waiting: 0,
							prioritized: 0,
							active: 0,
							delayed: 0,
							failed: 0,
							completed: 0,
							oldestWaitSec: 0,
							activeAgeSec: 0,
						},
						discovery: {
							waiting: 0,
							prioritized: 0,
							active: 0,
							delayed: 0,
							failed: 0,
							completed: 0,
							oldestWaitSec: 0,
							activeAgeSec: 0,
						},
					};
				},
			}
		);

		const fresh = await service.overview({ window: "5m" });
		expect(fresh.current.tracking.total).toBe(42);
		expect(fresh.current.queues.tracking?.waiting).toBe(7);
		expect(liveTrackingCalls).toBe(0);
		expect(liveQueueCalls).toBe(0);

		// Advance clock past freshness threshold -> falls back to live probes
		now += 180_000;
		const stale = await service.overview({ window: "5m" });
		expect(stale.current.tracking.total).toBe(99);
		expect(liveTrackingCalls).toBe(1);
		expect(liveQueueCalls).toBe(1);
	});
});

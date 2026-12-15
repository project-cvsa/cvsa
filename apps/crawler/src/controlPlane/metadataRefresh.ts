import { withBilibiliPurpose } from "../crawler/bilibili/requestContext";
import { RetryLaterError } from "../crawler/shared/retryLater";
import { appLogger } from "@cvsa/logger";
import { toInstant, type Temporal, type VideoTracking } from "@cvsa/snapshot-db";
import { createNoopStatsRecorder } from "../crawler/stats/types";
import type { StatsRecorder } from "../crawler/stats/types";
import { outcomeOfError } from "../crawler/stats/outcome";
import {
	computeNextMetadataAt,
	toMetadataInput,
	type BilibiliClient,
	type IDiscoveryRepository,
	type ITrackingRepository,
	type TrackingState,
} from "../crawler";

export interface MetadataRefreshSchedulerDeps {
	/** Tracking rows whose `nextMetadataAt` has elapsed. */
	listDueMetadata(now: Temporal.Instant, limit: number): Promise<VideoTracking[]>;
	trackingRepository: Pick<ITrackingRepository, "updateSchedule">;
	discoveryRepository: Pick<IDiscoveryRepository, "upsertMetadataWithResult">;
	bilibiliClient: Pick<BilibiliClient, "getVideoDetails">;
	stats?: StatsRecorder;
}

export interface MetadataRefreshSchedulerOptions {
	/** How often the due queue is drained. */
	intervalMs?: number;
	/** Maximum refreshes per tick, so a backlog cannot monopolise the API budget. */
	batchSize?: number;
	/** Live feature flag controlling automatic periodic metadata refreshes. */
	isAutoRefreshEnabled?: () => boolean;
}

const DEFAULT_INTERVAL_MS = 5 * 60 * 1_000;
const DEFAULT_BATCH_SIZE = 25;

function toTrackingState(value: string): TrackingState {
	switch (value) {
		case "new":
		case "milestone":
		case "archive":
			return value;
		default:
			return "regular";
	}
}

/**
 * Drains `video_tracking.next_metadata_at`.
 *
 * Snapshot sampling only books the next full-metadata refresh; without a
 * consumer the column would grow stale forever. This scheduler fetches the
 * detail payload for each due row, upserts the metadata, and advances the
 * deadline (or records the failure and retries on the same cadence).
 */
export class MetadataRefreshScheduler {
	private timer: ReturnType<typeof setInterval> | undefined;
	private inFlight: Promise<number> | undefined;
	private retryTimer: ReturnType<typeof setTimeout> | undefined;
	private retryAt = Infinity;
	private stopped = false;
	private scheduleRetry(delayMs: number): void {
		if (!this.timer || Date.now() + delayMs >= this.retryAt) return;
		if (this.retryTimer) clearTimeout(this.retryTimer);
		this.retryAt = Date.now() + delayMs;
		this.retryTimer = setTimeout(
			() => {
				this.retryTimer = undefined;
				this.retryAt = Infinity;
				void this.refreshDue().catch((error) =>
					appLogger.warn("Metadata retry failed", {
						component: "metadata-refresh",
						error,
					})
				);
			},
			Math.max(1, delayMs)
		);
	}
	private readonly intervalMs: number;
	private readonly batchSize: number;
	private readonly isAutoRefreshEnabled: () => boolean;

	constructor(
		private readonly deps: MetadataRefreshSchedulerDeps,
		options: MetadataRefreshSchedulerOptions = {}
	) {
		this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
		this.batchSize = Math.max(1, options.batchSize ?? DEFAULT_BATCH_SIZE);
		this.isAutoRefreshEnabled = options.isAutoRefreshEnabled ?? (() => true);
	}

	start(intervalMs = this.intervalMs): void {
		this.stopped = false;
		if (this.timer) return;
		this.timer = setInterval(() => {
			if (!this.isAutoRefreshEnabled()) {
				appLogger.debug("Auto metadata refresh is paused; skipping tick", {
					component: "metadata-refresh",
				});
				return;
			}
			void this.refreshDue().catch((error) => {
				appLogger.warn("Periodic metadata refresh failed", {
					component: "metadata-refresh",
					error: error instanceof Error ? error.message : String(error),
				});
			});
		}, intervalMs);
		appLogger.info("Metadata refresh scheduler started", {
			component: "metadata-refresh",
			intervalMs,
		});
	}

	stop(): void {
		this.stopped = true;
		if (this.retryTimer) clearTimeout(this.retryTimer);
		this.retryTimer = undefined;
		this.retryAt = Infinity;
		if (!this.timer) return;
		clearInterval(this.timer);
		this.timer = undefined;
		appLogger.info("Metadata refresh scheduler stopped", { component: "metadata-refresh" });
	}

	/** Refresh every due row up to the batch size, returning how many succeeded. */
	refreshDue(now: Temporal.Instant = toInstant(new Date())): Promise<number> {
		if (this.inFlight) return Promise.resolve(0);
		const pending = this.refreshBatch(now).finally(() => {
			this.inFlight = undefined;
		});
		this.inFlight = pending;
		return pending;
	}

	async close(): Promise<void> {
		this.stop();
		await this.inFlight;
	}

	private async refreshBatch(now: Temporal.Instant): Promise<number> {
		if (this.stopped) return 0;
		const due = await this.deps.listDueMetadata(now, this.batchSize);
		let refreshed = 0;
		for (const tracking of due) {
			if (this.stopped) break;
			const outcome = await this.refreshOne(tracking, now);
			if (outcome === "deferred") break;
			if (outcome === "refreshed") refreshed++;
		}
		return refreshed;
	}

	private async refreshOne(
		tracking: VideoTracking,
		now: Temporal.Instant
	): Promise<"refreshed" | "deferred" | "failed"> {
		const state = toTrackingState(tracking.state);
		const nextMetadataAt = toInstant(
			computeNextMetadataAt(state, new Date(now.epochMilliseconds))
		);
		const stats = this.deps.stats ?? createNoopStatsRecorder();
		const startedAt = performance.now();

		try {
			const details = await withBilibiliPurpose("tracking", () =>
				this.deps.bilibiliClient.getVideoDetails(tracking.aid)
			);
			const written = await this.deps.discoveryRepository.upsertMetadataWithResult(
				toMetadataInput(tracking.aid, details)
			);
			stats.recordMetadataRefresh("success", performance.now() - startedAt, {
				inserted: written.change === "inserted" ? 1 : 0,
				changed: written.change === "changed" ? 1 : 0,
				unchanged: written.change === "unchanged" ? 1 : 0,
			});
			await this.deps.trackingRepository.updateSchedule(tracking.aid, {
				nextMetadataAt,
			});
			appLogger.info("Refreshed tracked video metadata", {
				component: "metadata-refresh",
				aid: tracking.aid.toString(),
			});
			return "refreshed";
		} catch (error) {
			if (error instanceof RetryLaterError) {
				stats.recordMetadataRefresh("deferred", performance.now() - startedAt, {
					inserted: 0,
					changed: 0,
					unchanged: 0,
				});
				this.scheduleRetry(error.delayMs);
				await this.deps.trackingRepository.updateSchedule(tracking.aid, {
					nextMetadataAt: toInstant(
						new Date(Date.now() + error.delayMs + Math.floor(Math.random() * 2_000))
					),
				});
				return "deferred";
			}
			const message = error instanceof Error ? error.message : String(error);
			stats.recordMetadataRefresh(outcomeOfError(error), performance.now() - startedAt, {
				inserted: 0,
				changed: 0,
				unchanged: 0,
			});
			await this.deps.trackingRepository.updateSchedule(tracking.aid, {
				nextMetadataAt,
			});
			appLogger.warn("Failed to refresh tracked video metadata", {
				component: "metadata-refresh",
				aid: tracking.aid.toString(),
				error: message,
			});
			return "failed";
		}
	}
}

import { appLogger } from "@cvsa/logger";
import type { TrackingPolicyConfig } from "@cvsa/contracts/crawler/policies";
import { trackingRetryMs } from "../tracking/policy";
import { traceTask } from "@cvsa/observability";
import { toInstant, type VideoTracking } from "@cvsa/snapshot-db";
import type { BilibiliClient, VideoStatsSnapshot } from "../bilibili";
import { classifyBilibiliError, isTerminalVideoFailure } from "../bilibili/errors";
import { withBilibiliPurpose } from "../bilibili/requestContext";
import { createNoopStatsRecorder, type StatsRecorder } from "../stats/types";
import type { ITrackingRepository, UpdateScheduleInput } from "../tracking/repository.interface";
import {
	computeNextMetadataAt,
	evaluateNextSchedule,
	toScheduleReason,
} from "../tracking/scheduler";
import type { TrackingState } from "../tracking/types";
function trackingState(state: string | undefined): TrackingState {
	if (state === "new" || state === "milestone" || state === "archive") return state;
	return "regular";
}
import type { ISnapshotRepository } from "./repository.interface";
import type { MilestoneService } from "../milestone/service";

export interface BatchProcessSuccess {
	status: "success";
	inserted: number;
	missingCount: number;
	retryAids?: string[];
}

export interface BatchProcessApiError {
	status: "api_error";
	code: number;
}

export type BatchProcessResult = BatchProcessSuccess | BatchProcessApiError;

const DEFAULT_MAX_CONSECUTIVE_FAILS = 10;
const MIN_LOCAL_CAPACITY_LEASE_HEADROOM_MS = 2 * 60_000;
const MAX_RETRY_BACKOFF_MS = 5 * 60_000;

export class SnapshotService {
	private readonly stats: StatsRecorder;
	private policy: TrackingPolicyConfig = {};
	configure(policy: TrackingPolicyConfig): void {
		this.policy = policy;
	}

	constructor(
		private readonly bilibiliClient: BilibiliClient,
		private readonly snapshotRepo: ISnapshotRepository,
		private readonly trackingRepo: ITrackingRepository,
		stats: StatsRecorder = createNoopStatsRecorder(),
		private readonly milestones?: MilestoneService,
		private readonly transaction: <T>(work: () => Promise<T>) => Promise<T> = (work) => work(),
		private readonly maxConsecutiveFails = DEFAULT_MAX_CONSECUTIVE_FAILS
	) {
		this.stats = stats;
	}

	private buildSettledUpdate(
		aid: bigint,
		views: number,
		capturedAt: ReturnType<typeof toInstant>,
		capturedMs: number,
		tracking: VideoTracking | undefined,
		recentSnapshots: Array<{ capturedAt: Date; views: number }> | undefined
	): UpdateScheduleInput {
		const acceptedAt =
			tracking?.state === "new"
				? tracking.firstCapturedAt
					? new Date(tracking.firstCapturedAt.epochMilliseconds)
					: tracking.lastCapturedAt
						? new Date(tracking.lastCapturedAt.epochMilliseconds)
						: new Date(capturedMs)
				: undefined;
		const next = evaluateNextSchedule({
			aid,
			currentState: trackingState(tracking?.state),
			currentViews: views,
			previousViews: tracking?.lastViews,
			lastCapturedAt: tracking?.lastCapturedAt
				? new Date(tracking.lastCapturedAt.epochMilliseconds)
				: null,
			currentTime: capturedMs,
			publishedAt: tracking?.publishedAt
				? new Date(tracking.publishedAt.epochMilliseconds)
				: null,
			acceptedAt,
			targetMilestone: tracking?.targetMilestone,
			consecutiveFails: 0,
			policy: this.policy,
			recentSnapshots,
		});
		return {
			state: next.nextState,
			nextSnapshotAt: toInstant(next.nextSnapshotAt),
			lastViews: views,
			firstCapturedAt: tracking?.firstCapturedAt ?? tracking?.lastCapturedAt ?? capturedAt,
			lastCapturedAt: capturedAt,
			velocity: next.velocity,
			targetMilestone: next.targetMilestone,
			etaHours: next.etaHours,
			priority: next.priority,
			consecutiveFails: 0,
			// A committed sample fully settles the job: release the in-flight
			// lease, clear the failure, and book the next metadata refresh.
			leaseUntil: null,
			eligibleAt: null,
			lastError: null,
			scheduleReason: toScheduleReason(next),
			nextMetadataAt:
				tracking?.nextMetadataAt ??
				toInstant(computeNextMetadataAt(next.nextState, capturedMs)),
		};
	}

	private buildFailureUpdate(
		row: VideoTracking,
		nowMs: number,
		lastError: string,
		failureKind: "transient" | "unavailable"
	): UpdateScheduleInput {
		const nextFails = row.consecutiveFails + 1;
		const next = evaluateNextSchedule({
			aid: row.aid,
			currentState: trackingState(row.state),
			currentViews: row.lastViews,
			currentTime: nowMs,
			consecutiveFails: nextFails,
			failureKind,
			policy: this.policy,
		});
		return {
			state: next.nextState,
			nextSnapshotAt: toInstant(next.nextSnapshotAt),
			priority: next.priority,
			leaseUntil: null,
			eligibleAt: null,
			consecutiveFails: nextFails,
			lastError,
			scheduleReason: toScheduleReason(next),
			...(failureKind === "unavailable"
				? { nextMetadataAt: toInstant(computeNextMetadataAt(next.nextState, nowMs)) }
				: {}),
		};
	}

	async retryBatch(
		aids: Array<number | bigint | string>,
		requestedMs: number | undefined,
		reason: string,
		leaseUntil?: string
	): Promise<{ aids: string[]; leaseUntil: string; delayMs: number }> {
		const now = Date.now();
		if (
			reason === "local_capacity" &&
			leaseUntil &&
			requestedMs !== undefined &&
			Number.isFinite(Date.parse(leaseUntil)) &&
			Date.parse(leaseUntil) - (now + requestedMs) > MIN_LOCAL_CAPACITY_LEASE_HEADROOM_MS
		) {
			return {
				aids: aids.map(String),
				leaseUntil,
				delayMs: requestedMs,
			};
		}

		return this.transaction(async () => {
			const expected = leaseUntil ? toInstant(new Date(leaseUntil)) : undefined;
			const rows = (await this.trackingRepo.getTrackings(aids.map(BigInt))).filter(
				(row) =>
					!expected || row.leaseUntil?.epochMilliseconds === expected.epochMilliseconds
			);
			if (rows.length === 0) {
				const fallbackLease = leaseUntil ?? new Date(now + 5 * 60_000).toISOString();
				return { aids: [], leaseUntil: fallbackLease, delayMs: 0 };
			}

			const retryRows =
				reason === "local_capacity"
					? rows
					: rows.filter((row) => row.consecutiveFails + 1 < this.maxConsecutiveFails);
			const exhaustedRows =
				reason === "local_capacity"
					? []
					: rows.filter((row) => row.consecutiveFails + 1 >= this.maxConsecutiveFails);

			const computedDelay =
				retryRows.length === 0
					? 0
					: (requestedMs ??
						Math.min(
							...retryRows.map((row) => {
								const base = trackingRetryMs(row.state, this.policy);
								const failAttempt =
									reason === "local_capacity" ? 1 : row.consecutiveFails + 1;
								return Math.min(
									base * 2 ** Math.max(0, failAttempt - 1),
									MAX_RETRY_BACKOFF_MS
								);
							})
						));

			if (
				reason === "local_capacity" &&
				expected &&
				expected.epochMilliseconds - (now + computedDelay) >
					MIN_LOCAL_CAPACITY_LEASE_HEADROOM_MS
			) {
				return {
					aids: rows.map((row) => row.aid.toString()),
					leaseUntil: expected.toString(),
					delayMs: computedDelay,
				};
			}

			const renewed = new Date(now + computedDelay + 5 * 60_000);
			const updates: Array<{
				aid: bigint;
				update: UpdateScheduleInput;
				expectedLeaseUntil?: ReturnType<typeof toInstant>;
			}> = retryRows.map((row) => ({
				aid: row.aid,
				update: {
					leaseUntil: toInstant(renewed),
					eligibleAt: toInstant(new Date(now + computedDelay)),
					...(reason === "local_capacity"
						? {}
						: { consecutiveFails: row.consecutiveFails + 1, lastError: reason }),
				},
				expectedLeaseUntil: expected,
			}));

			const exhaustionKind =
				reason === "video_missing_from_stats_response" ? "unavailable" : "transient";
			for (const row of exhaustedRows) {
				appLogger.warn(
					exhaustionKind === "unavailable"
						? "Archiving video after exceeding consecutive missing-stats failure cap"
						: "Releasing snapshot batch lease after exceeding consecutive transient failure cap",
					{
						component: "snapshot-service",
						aid: row.aid.toString(),
						consecutiveFails: row.consecutiveFails + 1,
						lastError: reason,
					}
				);
				updates.push({
					aid: row.aid,
					update: this.buildFailureUpdate(row, now, reason, exhaustionKind),
					expectedLeaseUntil: expected,
				});
			}

			await this.trackingRepo.updateSchedules(updates);
			return {
				aids: retryRows.map((row) => row.aid.toString()),
				leaseUntil: renewed.toISOString(),
				delayMs: computedDelay,
			};
		});
	}

	private async commitStats(
		receivedStats: VideoStatsSnapshot[],
		capturedMs: number,
		requestedAids: bigint[],
		expectedLeaseUntil: ReturnType<typeof toInstant> | undefined,
		timing: { scheduledAt?: string; requestStartedAt: string }
	): Promise<number> {
		if (receivedStats.length === 0) return 0;
		const capturedAt = toInstant(new Date(capturedMs));
		const inserted = await this.snapshotRepo.createSnapshots(
			receivedStats.map((stat) => ({
				aid: BigInt(stat.aid),
				capturedAt,
				views: stat.views,
				coins: stat.coins,
				likes: stat.likes,
				favorites: stat.favorites,
				shares: stat.shares,
				danmakus: stat.danmakus,
				replies: stat.replies,
			}))
		);
		this.stats.record("videosRecorded", inserted);
		if (receivedStats.length > inserted)
			this.stats.record("videoInsertConflicts", receivedStats.length - inserted);

		const trackings = await this.trackingRepo.getTrackings(requestedAids);
		const trackingMap = new Map(trackings.map((t) => [t.aid, t]));

		if (this.milestones) {
			await this.milestones.observeBatch(
				receivedStats.map((stat) => {
					const aid = BigInt(stat.aid);
					const tracking = trackingMap.get(aid);
					return {
						aid,
						sample: { at: capturedAt.toString(), views: stat.views },
						previous: tracking?.lastCapturedAt
							? {
									at: tracking.lastCapturedAt.toString(),
									views: tracking.lastViews,
								}
							: undefined,
						source: "live" as const,
						extra: tracking?.targetMilestone,
						timing,
					};
				})
			);
		}

		const activeAids = receivedStats
			.map((s) => BigInt(s.aid))
			.filter((aid) => trackingMap.get(aid)?.state !== "archive");
		const historiesByAid =
			activeAids.length > 0 && this.snapshotRepo.getSchedulingHistories
				? await this.snapshotRepo.getSchedulingHistories(activeAids, capturedAt)
				: undefined;

		const scheduleUpdates: Array<{
			aid: bigint;
			update: UpdateScheduleInput;
			expectedLeaseUntil?: ReturnType<typeof toInstant>;
		}> = [];

		for (const stat of receivedStats) {
			const aid = BigInt(stat.aid);
			const tracking = trackingMap.get(aid);
			if (
				tracking &&
				tracking.state === "milestone" &&
				tracking.targetMilestone &&
				stat.views >= tracking.targetMilestone
			) {
				appLogger.info("Video achieved target milestone", {
					component: "snapshot-service",
					aid: aid.toString(),
					milestone: tracking.targetMilestone,
					views: stat.views,
				});
			}

			let recentSnapshots: Array<{ capturedAt: Date; views: number }> | undefined;
			if (tracking?.state !== "archive") {
				const history = historiesByAid
					? (historiesByAid.get(aid) ?? [])
					: await this.snapshotRepo.getSchedulingHistory(aid, capturedAt);
				recentSnapshots = history.map((h) => ({
					capturedAt: new Date(h.capturedAt.epochMilliseconds),
					views: h.views,
				}));
			}

			scheduleUpdates.push({
				aid,
				update: this.buildSettledUpdate(
					aid,
					stat.views,
					capturedAt,
					capturedMs,
					tracking,
					recentSnapshots
				),
				expectedLeaseUntil,
			});
		}

		await this.trackingRepo.updateSchedules(scheduleUpdates);
		return inserted;
	}

	async processBatch(
		aids: Array<number | bigint | string>,
		leaseUntil?: string,
		scheduledAt?: string
	): Promise<BatchProcessResult> {
		return traceTask("snapshot.processBatch", async () => {
			const expectedLeaseUntil = leaseUntil ? toInstant(new Date(leaseUntil)) : undefined;
			let uniqueBigIntAids = [...new Set(aids.map((aid) => BigInt(aid)))];
			if (expectedLeaseUntil) {
				const owned = await this.trackingRepo.getTrackings(uniqueBigIntAids);
				const valid = owned
					.filter(
						(row) =>
							row.leaseUntil?.epochMilliseconds ===
							expectedLeaseUntil.epochMilliseconds
					)
					.map((row) => row.aid);
				if (valid.length < uniqueBigIntAids.length)
					this.stats.record("staleLeaseItems", uniqueBigIntAids.length - valid.length);
				uniqueBigIntAids = valid;
			}
			if (uniqueBigIntAids.length === 0) {
				return { status: "success", inserted: 0, missingCount: 0 };
			}

			const requestStartedAt = new Date().toISOString();
			const response = await this.bilibiliClient.bulkGetVideoStats(
				uniqueBigIntAids.map((a) => a.toString())
			);

			if (typeof response === "number") {
				// API error code returned (e.g. -412, -509)
				appLogger.warn("Bilibili bulk stats API failure during batch processing", {
					component: "snapshot-service",
					code: response,
					batchSize: uniqueBigIntAids.length,
					sampleAids: uniqueBigIntAids.slice(0, 10).map((a) => a.toString()),
				});

				return { status: "api_error", code: response };
			}

			const result = await this.transaction(async (): Promise<BatchProcessSuccess> => {
				const receivedStats = response.data;
				const receivedAidSet = new Set(receivedStats.map((s) => BigInt(s.aid)));
				const inserted = await this.commitStats(
					receivedStats,
					response.time,
					uniqueBigIntAids,
					expectedLeaseUntil,
					{ scheduledAt, requestStartedAt }
				);

				// Handle videos missing from Bilibili's response (e.g. deleted or private)
				const missingAids = uniqueBigIntAids.filter((aid) => !receivedAidSet.has(aid));
				if (missingAids.length > 0) {
					appLogger.warn("Videos missing from bulk stats response", {
						component: "snapshot-service",
						count: missingAids.length,
						missingAids: missingAids.map((a) => a.toString()),
					});
				}

				return {
					status: "success",
					inserted,
					missingCount: missingAids.length,
					retryAids: missingAids.map(String),
				};
			});
			const pending = await this.trackingRepo.getTrackings(
				(result.retryAids ?? []).map(BigInt)
			);
			const settled = new Set<string>();
			let fallbackInserted = 0;
			for (const row of pending) {
				if (row.lastError !== "video_missing_from_stats_response") continue;
				try {
					const details = await withBilibiliPurpose("tracking", () =>
						this.bilibiliClient.getVideoDetails(row.aid)
					);
					const detailStat = details.View?.stat;
					const nowMs = Date.now();
					if (detailStat && typeof detailStat.view === "number") {
						fallbackInserted += await this.transaction(() =>
							this.commitStats(
								[
									{
										aid: Number(row.aid),
										views: detailStat.view,
										coins: detailStat.coin ?? 0,
										likes: detailStat.like ?? 0,
										favorites: detailStat.favorite ?? 0,
										shares: detailStat.share ?? 0,
										danmakus: detailStat.danmaku ?? 0,
										replies: detailStat.reply ?? 0,
									},
								],
								nowMs,
								[row.aid],
								expectedLeaseUntil,
								{ scheduledAt, requestStartedAt }
							)
						);
					} else {
						await this.trackingRepo.updateSchedule(
							row.aid,
							this.buildFailureUpdate(
								row,
								nowMs,
								"video_missing_from_stats_response",
								"unavailable"
							),
							expectedLeaseUntil
						);
					}
					settled.add(String(row.aid));
				} catch (error) {
					const failure = classifyBilibiliError(error);
					if (!isTerminalVideoFailure(failure)) throw error;
					await this.trackingRepo.updateSchedule(
						row.aid,
						this.buildFailureUpdate(
							row,
							Date.now(),
							`bilibili:video_${failure.kind}:${failure.code}`,
							"unavailable"
						),
						expectedLeaseUntil
					);
					settled.add(String(row.aid));
				}
			}
			return {
				...result,
				inserted: result.inserted + fallbackInserted,
				retryAids: result.retryAids?.filter((aid) => !settled.has(aid)),
			};
		});
	}
}

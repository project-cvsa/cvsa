import { traceTask } from "@cvsa/observability";
import {
	and,
	asc,
	count,
	desc,
	eq,
	exists,
	gt,
	gte,
	inArray,
	isNotNull,
	isNull,
	like,
	lte,
	notExists,
	or,
	sql,
	type SQL,
} from "drizzle-orm";
import { activeDatabase } from "../shared/databaseContext";
import type {
	BilibiliVideoMetadata,
	BilibiliVideoMetadataHistory,
	BilibiliVideoRelation,
	DatabaseClient,
	DiscoverySample,
	TxClient,
	VideoAnnotation,
	VideoCuration,
} from "@cvsa/snapshot-db";
import {
	bilibiliVideoMetadata,
	bilibiliVideoMetadataHistory,
	bilibiliVideoRelation,
	crawlerRuntimeConfig,
	discoverySample,
	discoverySearchWindow,
	toInstant,
	toJson,
	videoAnnotation,
	videoCuration,
	videoTracking,
} from "@cvsa/snapshot-db";
import { DiscoveryContextSchema } from "@cvsa/contracts";
import { createDatabaseTracer } from "../stats/databaseMetrics";
import type { StatsRecorder } from "../stats/types";
import type {
	IDiscoveryRepository,
	MetadataHistoryListItem,
	VideoMetadataSummary,
} from "./repository.interface";
import type {
	DiscoveryContext,
	HotSampleOptions,
	ListDiscoverySamplesOptions,
	MetadataChangeType,
	MetadataComparable,
	MetadataFieldDiff,
	RelationEdge,
	UpsertDiscoverySampleInput,
	UpsertMetadataInput,
} from "./types";

/** Fields whose change is worth a history row. */
const TRACKED_FIELDS: readonly (keyof MetadataComparable)[] = [
	"title",
	"description",
	"pic",
	"tid",
	"tname",
	"ownerName",
	"duration",
	"state",
	"videoStatus",
	"tags",
	"pages",
	"staff",
];

function stableJson(value: unknown): string {
	return JSON.stringify(toJson(value) ?? null);
}

function parseDiscoveryContext(value: unknown): DiscoveryContext | null {
	const parsed = DiscoveryContextSchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}

/**
 * Provenance is first-write-wins; the decision snapshot follows the latest
 * evaluation. A metadata refresh therefore cannot rewrite where a video came
 * from, while a re-evaluation can still update its classifier outcome.
 */
function mergeDiscoveryContext(
	existing: unknown,
	incoming: DiscoveryContext | null | undefined
): DiscoveryContext | null {
	const current = parseDiscoveryContext(existing);
	if (!incoming) return current;
	if (!current) return incoming;
	return {
		origin: current.origin,
		...((incoming.decision ?? current.decision)
			? { decision: incoming.decision ?? current.decision }
			: {}),
		...((incoming.job ?? current.job) ? { job: incoming.job ?? current.job } : {}),
	};
}

function comparableFromRow(row: BilibiliVideoMetadata): MetadataComparable {
	return {
		title: row.title,
		description: row.description,
		pic: row.pic,
		tid: row.tid,
		tname: row.tname,
		ownerName: row.ownerName,
		duration: row.duration,
		state: row.state,
		videoStatus: row.videoStatus,
		tags: row.tags,
		pages: row.pages,
		staff: row.staff,
	};
}

function comparableFromInput(
	row: BilibiliVideoMetadata,
	data: UpsertMetadataInput
): MetadataComparable {
	return {
		title: data.title,
		description: data.description !== undefined ? data.description : row.description,
		pic: data.pic !== undefined ? data.pic : row.pic,
		tid: data.tid !== undefined ? data.tid : row.tid,
		tname: data.tname !== undefined ? data.tname : row.tname,
		ownerName: data.ownerName !== undefined ? data.ownerName : row.ownerName,
		duration: data.duration ?? row.duration,
		state: data.state ?? row.state,
		videoStatus: data.videoStatus ?? row.videoStatus,
		tags: data.tags !== undefined ? toJson(data.tags) : row.tags,
		pages: data.pages !== undefined ? toJson(data.pages) : row.pages,
		staff: data.staff !== undefined ? toJson(data.staff) : row.staff,
	};
}

/**
 * Field-level diff between the stored row and the incoming payload.
 *
 * Values are compared through their JSON projection so arrays/objects (tags,
 * pages, staff) compare by value instead of by reference.
 */
export function diffMetadata(
	existing: BilibiliVideoMetadata,
	data: UpsertMetadataInput
): MetadataFieldDiff {
	const before = comparableFromRow(existing);
	const after = comparableFromInput(existing, data);
	const diff: MetadataFieldDiff = {};

	for (const field of TRACKED_FIELDS) {
		if (stableJson(before[field]) === stableJson(after[field])) continue;
		diff[field] = { old: before[field], new: after[field] };
	}

	return diff;
}

/** `status_changed` wins over `updated` when availability/takedown flags moved. */
export function changeTypeForDiff(diff: MetadataFieldDiff): MetadataChangeType | undefined {
	const fields = Object.keys(diff);
	if (fields.length === 0) return undefined;
	if (diff.state !== undefined || diff.videoStatus !== undefined) return "status_changed";
	return "updated";
}

const AID = bilibiliVideoMetadata.aid;

export class DiscoveryRepository implements IDiscoveryRepository {
	private readonly trace;
	constructor(
		private readonly db: DatabaseClient,
		stats?: StatsRecorder
	) {
		this.trace = createDatabaseTracer(stats, "discovery");
	}

	async upsertMetadata(data: UpsertMetadataInput): Promise<BilibiliVideoMetadata> {
		return (await this.upsertMetadataWithResult(data)).row;
	}

	async upsertMetadataWithResult(data: UpsertMetadataInput): Promise<{
		row: BilibiliVideoMetadata;
		change: "inserted" | "changed" | "unchanged";
	}> {
		return this.trace("discovery.upsertMetadata", async () => {
			const db = activeDatabase(this.db);
			const [existing] = await db
				.select()
				.from(bilibiliVideoMetadata)
				.where(eq(AID, data.aid))
				.limit(1);

			if (existing) {
				const diff = diffMetadata(existing, data);
				const changeType = changeTypeForDiff(diff);
				const discoveryContext = data.discoveryContext
					? mergeDiscoveryContext(existing.discoveryContext, data.discoveryContext)
					: undefined;

				const [updated] = await db
					.update(bilibiliVideoMetadata)
					.set({
						bvid: data.bvid,
						cid: data.cid !== undefined ? data.cid : existing.cid,
						videos: data.videos ?? existing.videos,
						tid: data.tid !== undefined ? data.tid : existing.tid,
						tidV2: data.tidV2 !== undefined ? data.tidV2 : existing.tidV2,
						tname: data.tname !== undefined ? data.tname : existing.tname,
						tnameV2: data.tnameV2 !== undefined ? data.tnameV2 : existing.tnameV2,
						copyright:
							data.copyright !== undefined ? data.copyright : existing.copyright,
						pic: data.pic !== undefined ? data.pic : existing.pic,
						title: data.title,
						pubdate: data.pubdate !== undefined ? data.pubdate : existing.pubdate,
						ctime: data.ctime !== undefined ? data.ctime : existing.ctime,
						description:
							data.description !== undefined
								? data.description
								: existing.description,
						...(data.descV2 !== undefined ? { descV2: toJson(data.descV2) } : {}),
						state: data.state ?? existing.state,
						duration: data.duration ?? existing.duration,
						Dynamic: data.Dynamic !== undefined ? data.Dynamic : existing.Dynamic,
						...(data.dimension !== undefined
							? { dimension: toJson(data.dimension) }
							: {}),
						mid: data.mid !== undefined ? data.mid : existing.mid,
						ownerName:
							data.ownerName !== undefined ? data.ownerName : existing.ownerName,
						ownerFace:
							data.ownerFace !== undefined ? data.ownerFace : existing.ownerFace,
						...(data.pages !== undefined ? { pages: toJson(data.pages) } : {}),
						...(data.staff !== undefined ? { staff: toJson(data.staff) } : {}),
						...(data.rights !== undefined ? { rights: toJson(data.rights) } : {}),
						...(data.honorReply !== undefined
							? { honorReply: toJson(data.honorReply) }
							: {}),
						...(data.tags !== undefined ? { tags: toJson(data.tags) } : {}),
						videoStatus: data.videoStatus ?? existing.videoStatus,
						filterDecision: data.filterDecision ?? existing.filterDecision,
						modelScore:
							data.modelScore !== undefined ? data.modelScore : existing.modelScore,
						modelVersion:
							data.modelVersion !== undefined
								? data.modelVersion
								: existing.modelVersion,
						// Provenance is first-write-wins: later evaluations and metadata
						// refreshes must not rewrite where the video was discovered.
						discoverySource: existing.discoverySource ?? data.discoverySource ?? null,
						...(discoveryContext !== undefined
							? {
									discoveryContext: discoveryContext
										? toJson(discoveryContext)
										: null,
								}
							: {}),
					})
					.where(eq(AID, data.aid))
					.returning();

				if (updated) {
					if (changeType) {
						await this.appendMetadataHistory(updated, changeType, diff);
					}
					return { row: updated, change: changeType ? "changed" : "unchanged" };
				}
				return { row: existing, change: "unchanged" };
			}

			const [created] = await db
				.insert(bilibiliVideoMetadata)
				.values({
					aid: data.aid,
					bvid: data.bvid,
					cid: data.cid ?? null,
					videos: data.videos ?? 1,
					tid: data.tid ?? null,
					tidV2: data.tidV2 ?? null,
					tname: data.tname ?? null,
					tnameV2: data.tnameV2 ?? null,
					copyright: data.copyright ?? null,
					pic: data.pic ?? null,
					title: data.title,
					pubdate: data.pubdate ?? null,
					ctime: data.ctime ?? null,
					description: data.description ?? null,
					descV2: data.descV2 !== undefined ? toJson(data.descV2) : null,
					state: data.state ?? 0,
					duration: data.duration ?? 0,
					Dynamic: data.Dynamic ?? null,
					dimension: data.dimension !== undefined ? toJson(data.dimension) : null,
					mid: data.mid ?? null,
					ownerName: data.ownerName ?? null,
					ownerFace: data.ownerFace ?? null,
					pages: data.pages !== undefined ? toJson(data.pages) : null,
					staff: data.staff !== undefined ? toJson(data.staff) : null,
					rights: data.rights !== undefined ? toJson(data.rights) : null,
					honorReply: data.honorReply !== undefined ? toJson(data.honorReply) : null,
					tags: data.tags !== undefined ? toJson(data.tags) : null,
					videoStatus: data.videoStatus ?? "normal",
					filterDecision: data.filterDecision ?? "accepted",
					modelScore: data.modelScore ?? null,
					modelVersion: data.modelVersion ?? null,
					discoverySource: data.discoverySource ?? null,
					discoveryContext: data.discoveryContext ? toJson(data.discoveryContext) : null,
					...(data.capturedAt ? { capturedAt: data.capturedAt } : {}),
				})
				.onConflictDoNothing()
				.returning();

			if (!created) {
				return this.upsertMetadataWithResult(data);
			}
			await this.appendMetadataHistory(created, "created", {});
			return { row: created, change: "inserted" };
		});
	}

	/**
	 * Persist a bulk of (typically shallow) metadata rows.
	 *
	 * Only rows that do not exist yet are inserted: recommendation and search
	 * payloads are far less complete than a detail fetch, so overwriting an
	 * existing row with them would drop `pages`/`staff`/`rights`/`tags` and reset
	 * `videoStatus`. Existing rows are refreshed through {@link upsertMetadata}.
	 */
	async bulkUpsertMetadata(data: UpsertMetadataInput[]): Promise<void> {
		if (data.length === 0) return;
		await this.trace("discovery.bulkUpsertMetadata", async () => {
			const unique = new Map<bigint, UpsertMetadataInput>();
			for (const item of data) {
				if (!unique.has(item.aid)) unique.set(item.aid, item);
			}

			const db = activeDatabase(this.db);
			const existingRows = await db
				.select({ aid: AID })
				.from(bilibiliVideoMetadata)
				.where(inArray(AID, [...unique.keys()]));
			const existingAids = new Set(existingRows.map((row) => row.aid));
			const missing = [...unique.values()].filter((item) => !existingAids.has(item.aid));
			if (missing.length === 0) return;

			await db
				.insert(bilibiliVideoMetadata)
				.values(
					missing.map((item) => ({
						aid: item.aid,
						bvid: item.bvid,
						cid: item.cid ?? null,
						videos: item.videos ?? 1,
						tid: item.tid ?? null,
						tidV2: item.tidV2 ?? null,
						tname: item.tname ?? null,
						tnameV2: item.tnameV2 ?? null,
						copyright: item.copyright ?? null,
						pic: item.pic ?? null,
						title: item.title,
						pubdate: item.pubdate ?? null,
						ctime: item.ctime ?? null,
						description: item.description ?? null,
						descV2: item.descV2 !== undefined ? toJson(item.descV2) : null,
						state: item.state ?? 0,
						duration: item.duration ?? 0,
						Dynamic: item.Dynamic ?? null,
						dimension: item.dimension !== undefined ? toJson(item.dimension) : null,
						mid: item.mid ?? null,
						ownerName: item.ownerName ?? null,
						ownerFace: item.ownerFace ?? null,
						pages: item.pages !== undefined ? toJson(item.pages) : null,
						staff: item.staff !== undefined ? toJson(item.staff) : null,
						rights: item.rights !== undefined ? toJson(item.rights) : null,
						honorReply: item.honorReply !== undefined ? toJson(item.honorReply) : null,
						tags: item.tags !== undefined ? toJson(item.tags) : null,
						videoStatus: item.videoStatus ?? "normal",
						filterDecision: item.filterDecision ?? "accepted",
						modelScore: item.modelScore ?? null,
						modelVersion: item.modelVersion ?? null,
						discoverySource: item.discoverySource ?? null,
						discoveryContext: item.discoveryContext
							? toJson(item.discoveryContext)
							: null,
						...(item.capturedAt ? { capturedAt: item.capturedAt } : {}),
					}))
				)
				.onConflictDoNothing({ target: [AID] });
		});
	}

	async deleteMetadata(aid: bigint): Promise<void> {
		await this.trace("discovery.deleteMetadata", async () => {
			await activeDatabase(this.db).delete(bilibiliVideoMetadata).where(eq(AID, aid));
		});
	}

	async getMetadata(aid: bigint): Promise<BilibiliVideoMetadata | null> {
		return this.trace("discovery.getMetadata", async () => {
			const [row] = await activeDatabase(this.db)
				.select()
				.from(bilibiliVideoMetadata)
				.where(eq(AID, aid))
				.limit(1);
			return row ?? null;
		});
	}

	async getMetadatas(aids: bigint[]): Promise<BilibiliVideoMetadata[]> {
		if (aids.length === 0) return [];
		return this.trace("discovery.getMetadatas", () =>
			activeDatabase(this.db).select().from(bilibiliVideoMetadata).where(inArray(AID, aids))
		);
	}

	async getMetadataSummaries(aids: bigint[]): Promise<VideoMetadataSummary[]> {
		if (aids.length === 0) return [];
		return this.trace("discovery.getMetadataSummaries", () =>
			activeDatabase(this.db)
				.select({
					aid: bilibiliVideoMetadata.aid,
					bvid: bilibiliVideoMetadata.bvid,
					title: bilibiliVideoMetadata.title,
					pic: bilibiliVideoMetadata.pic,
					ownerName: bilibiliVideoMetadata.ownerName,
					duration: bilibiliVideoMetadata.duration,
					videoStatus: bilibiliVideoMetadata.videoStatus,
					filterDecision: bilibiliVideoMetadata.filterDecision,
					discoverySource: bilibiliVideoMetadata.discoverySource,
					discoveryContext: bilibiliVideoMetadata.discoveryContext,
				})
				.from(bilibiliVideoMetadata)
				.where(inArray(AID, aids))
		);
	}

	async getMetadataHistory(aid: bigint, limit = 100): Promise<BilibiliVideoMetadataHistory[]> {
		return this.trace("discovery.getMetadataHistory", () =>
			activeDatabase(this.db)
				.select()
				.from(bilibiliVideoMetadataHistory)
				.where(eq(bilibiliVideoMetadataHistory.aid, aid))
				.orderBy(desc(bilibiliVideoMetadataHistory.capturedAt))
				.limit(Math.min(Math.max(limit, 1), 500))
		);
	}

	async listIncompleteMetadataAids(limit = 50): Promise<bigint[]> {
		return this.trace("discovery.listIncompleteMetadataAids", async () => {
			const safeLimit = Math.min(Math.max(limit, 1), 200);
			const db = activeDatabase(this.db);

			// 1. Check tracked videos with missing or incomplete metadata
			const trackingRows = await db
				.select({ aid: videoTracking.aid })
				.from(videoTracking)
				.leftJoin(bilibiliVideoMetadata, eq(videoTracking.aid, bilibiliVideoMetadata.aid))
				.where(
					or(
						isNull(bilibiliVideoMetadata.aid),
						isNull(bilibiliVideoMetadata.cid),
						eq(bilibiliVideoMetadata.duration, 0)
					)
				)
				.limit(safeLimit);

			const aids = new Set(trackingRows.map((r) => r.aid));
			if (aids.size >= safeLimit) {
				return Array.from(aids);
			}

			// 2. Also check accepted curation videos with missing metadata
			const curationRows = await db
				.select({ aid: videoCuration.aid })
				.from(videoCuration)
				.leftJoin(bilibiliVideoMetadata, eq(videoCuration.aid, bilibiliVideoMetadata.aid))
				.where(
					and(
						eq(videoCuration.status, "accepted"),
						or(
							isNull(bilibiliVideoMetadata.aid),
							isNull(bilibiliVideoMetadata.cid),
							eq(bilibiliVideoMetadata.duration, 0)
						)
					)
				)
				.limit(safeLimit - aids.size);

			for (const r of curationRows) {
				aids.add(r.aid);
			}

			return Array.from(aids);
		});
	}

	async listMetadataHistory(
		aid: bigint,
		options: { limit: number; offset: number }
	): Promise<{ items: MetadataHistoryListItem[]; total: number }> {
		return this.trace("discovery.listMetadataHistory", async () => {
			const db = activeDatabase(this.db);
			const limit = Math.min(Math.max(options.limit, 1), 500);
			const offset = Math.max(options.offset, 0);
			const [[totals], items] = await Promise.all([
				db
					.select({ total: count() })
					.from(bilibiliVideoMetadataHistory)
					.where(eq(bilibiliVideoMetadataHistory.aid, aid)),
				db
					.select({
						id: bilibiliVideoMetadataHistory.id,
						aid: bilibiliVideoMetadataHistory.aid,
						capturedAt: bilibiliVideoMetadataHistory.capturedAt,
						changeType: bilibiliVideoMetadataHistory.changeType,
						changedFields: bilibiliVideoMetadataHistory.changedFields,
					})
					.from(bilibiliVideoMetadataHistory)
					.where(eq(bilibiliVideoMetadataHistory.aid, aid))
					.orderBy(
						desc(bilibiliVideoMetadataHistory.capturedAt),
						desc(bilibiliVideoMetadataHistory.id)
					)
					.limit(limit)
					.offset(offset),
			]);
			return { items, total: totals?.total ?? 0 };
		});
	}

	async saveRelations(relations: RelationEdge[]): Promise<void> {
		if (relations.length === 0) return;
		await this.trace("discovery.saveRelations", async () => {
			await activeDatabase(this.db)
				.insert(bilibiliVideoRelation)
				.values(
					relations.map((rel) => ({
						sourceAid: rel.sourceAid,
						targetAid: rel.targetAid,
						position: rel.position,
						...(rel.capturedAt ? { capturedAt: rel.capturedAt } : {}),
					}))
				)
				.onConflictDoNothing({
					target: [
						bilibiliVideoRelation.sourceAid,
						bilibiliVideoRelation.targetAid,
						bilibiliVideoRelation.capturedAt,
					],
				});
		});
	}

	async getRelationsBySource(sourceAid: bigint): Promise<BilibiliVideoRelation[]> {
		return this.trace("discovery.getRelationsBySource", () =>
			activeDatabase(this.db)
				.select()
				.from(bilibiliVideoRelation)
				.where(eq(bilibiliVideoRelation.sourceAid, sourceAid))
				.orderBy(asc(bilibiliVideoRelation.position))
		);
	}

	async getIncomingRelations(targetAid: bigint, limit = 50): Promise<BilibiliVideoRelation[]> {
		return this.trace("discovery.getIncomingRelations", () =>
			activeDatabase(this.db)
				.select()
				.from(bilibiliVideoRelation)
				.where(eq(bilibiliVideoRelation.targetAid, targetAid))
				.orderBy(desc(bilibiliVideoRelation.capturedAt))
				.limit(limit)
		);
	}

	/**
	 * Seeds the next recommendation expansion round: the fastest-moving tracked
	 * videos whose recommendations were not collected within `cooldownMinutes`.
	 */
	async listHotSampleCandidates(options: HotSampleOptions): Promise<bigint[]> {
		return this.trace("discovery.listHotSampleCandidates", async () => {
			const cooldownCutoff = toInstant(
				new Date(options.now.epochMilliseconds - options.cooldownMinutes * 60_000)
			);
			const limit = Math.min(Math.max(options.limit, 1), 100);
			const db = activeDatabase(this.db);

			const conditions = [
				gt(videoTracking.velocity, 0),
				notExists(
					db
						.select({ one: sql`1` })
						.from(bilibiliVideoRelation)
						.where(
							and(
								eq(bilibiliVideoRelation.sourceAid, videoTracking.aid),
								gte(bilibiliVideoRelation.capturedAt, cooldownCutoff)
							)
						)
				),
			];
			if (options.timeWindowDays !== undefined && options.timeWindowDays > 0) {
				const publishedCutoff = toInstant(
					new Date(options.now.epochMilliseconds - options.timeWindowDays * 86_400_000)
				);
				conditions.push(gte(videoTracking.publishedAt, publishedCutoff));
			}

			const rows = await db
				.select({ aid: videoTracking.aid })
				.from(videoTracking)
				.where(and(...conditions))
				.orderBy(desc(videoTracking.velocity))
				.limit(limit);
			return rows.map((row) => row.aid);
		});
	}

	async upsertSample(sample: UpsertDiscoverySampleInput): Promise<DiscoverySample> {
		return this.trace("discovery.upsertSample", async () => {
			const db = activeDatabase(this.db);
			const updateSet: Record<string, unknown> = {
				bvid: sample.bvid,
				title: sample.title,
				decision: sample.decision,
				modelVersion: sample.modelVersion,
				probabilities: toJson(sample.probabilities),
				songProbability: sample.songProbability,
			};
			if (sample.description !== undefined) updateSet.description = sample.description;
			if (sample.tags !== undefined) updateSet.tags = toJson(sample.tags);
			if (sample.humanLabel !== undefined) updateSet.humanLabel = sample.humanLabel;
			if (sample.labeledAt !== undefined) updateSet.labeledAt = sample.labeledAt;

			const [row] = await db
				.insert(discoverySample)
				.values({
					aid: sample.aid,
					bvid: sample.bvid,
					title: sample.title,
					description: sample.description ?? null,
					tags: sample.tags !== undefined ? toJson(sample.tags) : null,
					decision: sample.decision,
					modelVersion: sample.modelVersion,
					probabilities: toJson(sample.probabilities),
					songProbability: sample.songProbability,
					humanLabel: sample.humanLabel ?? null,
					labeledAt: sample.labeledAt ?? null,
					...(sample.createdAt ? { createdAt: sample.createdAt } : {}),
				})
				.onConflictDoUpdate({
					target: discoverySample.aid,
					set: updateSet,
				})
				.returning();

			if (!row)
				throw new Error(
					`Failed to insert or update discovery sample for aid=${sample.aid}`
				);
			return row;
		});
	}

	/** WHERE clause shared by {@link listSamples} and {@link countSamples}. */
	private sampleWhere(
		db: DatabaseClient | TxClient,
		options: ListDiscoverySamplesOptions = {}
	): SQL | undefined {
		const search = options.search?.trim();
		const exactAid =
			search && /^(?:av)?\d+$/i.test(search) ? BigInt(search.replace(/^av/i, "")) : undefined;

		const conditions: SQL[] = [gte(discoverySample.aid, 0n)];
		if (options.decision) conditions.push(eq(discoverySample.decision, options.decision));
		if (options.labeled === true) conditions.push(isNotNull(discoverySample.humanLabel));
		if (options.labeled === false) conditions.push(isNull(discoverySample.humanLabel));
		if (options.minConfidence !== undefined)
			conditions.push(gte(discoverySample.songProbability, options.minConfidence));
		if (options.maxConfidence !== undefined)
			conditions.push(lte(discoverySample.songProbability, options.maxConfidence));
		if (exactAid !== undefined) conditions.push(eq(discoverySample.aid, exactAid));
		else if (search) {
			const searchCondition = or(
				eq(discoverySample.bvid, search),
				like(discoverySample.title, `%${search.replace(/[\\%_]/g, "\\$&")}%`)
			);
			if (searchCondition) conditions.push(searchCondition);
		}
		if (options.source) {
			conditions.push(
				exists(
					db
						.select({ one: sql`1` })
						.from(bilibiliVideoMetadata)
						.where(
							and(
								eq(bilibiliVideoMetadata.aid, discoverySample.aid),
								eq(bilibiliVideoMetadata.discoverySource, options.source)
							)
						)
				)
			);
		}

		return and(...conditions);
	}

	async listSamples(options: ListDiscoverySamplesOptions = {}): Promise<DiscoverySample[]> {
		return this.trace("discovery.listSamples", async () => {
			const db = activeDatabase(this.db);
			const where = this.sampleWhere(db, options);
			const ascending = options.sortOrder === "asc";
			const direction = ascending ? asc : desc;
			const order =
				options.sortBy === "confidence"
					? [direction(discoverySample.songProbability), desc(discoverySample.aid)]
					: options.sortBy === "aid"
						? [direction(discoverySample.aid)]
						: [direction(discoverySample.createdAt), desc(discoverySample.aid)];

			return db
				.select()
				.from(discoverySample)
				.where(where)
				.orderBy(...order)
				.limit(Math.max(options.limit ?? 50, 1))
				.offset(options.offset ?? 0);
		});
	}

	async countSamples(options: ListDiscoverySamplesOptions = {}): Promise<number> {
		return this.trace("discovery.countSamples", async () => {
			const db = activeDatabase(this.db);
			const where = this.sampleWhere(db, options);
			const [totals] = await db.select({ total: count() }).from(discoverySample).where(where);
			return totals?.total ?? 0;
		});
	}

	async getSample(aid: bigint): Promise<DiscoverySample | null> {
		return this.trace("discovery.getSample", async () => {
			const [row] = await activeDatabase(this.db)
				.select()
				.from(discoverySample)
				.where(eq(discoverySample.aid, aid))
				.limit(1);
			return row ?? null;
		});
	}

	async getSamples(aids: bigint[]): Promise<DiscoverySample[]> {
		if (aids.length === 0) return [];
		return this.trace("discovery.getSamples", () =>
			activeDatabase(this.db)
				.select()
				.from(discoverySample)
				.where(inArray(discoverySample.aid, aids))
		);
	}

	async labelSample(aid: bigint, humanLabel: number): Promise<DiscoverySample | null> {
		return this.trace("discovery.labelSample", async () => {
			const [row] = await activeDatabase(this.db)
				.update(discoverySample)
				.set({ humanLabel, labeledAt: toInstant(new Date()) })
				.where(eq(discoverySample.aid, aid))
				.returning();
			return row ?? null;
		});
	}

	async addAnnotation(input: {
		aid: bigint;
		bvid: string;
		userId: string;
		decision: string;
		tags?: string[] | null;
		notes?: string | null;
	}): Promise<VideoAnnotation> {
		return this.trace("discovery.addAnnotation", async () => {
			const [row] = await activeDatabase(this.db)
				.insert(videoAnnotation)
				.values({
					aid: input.aid,
					bvid: input.bvid,
					userId: input.userId,
					decision: input.decision,
					tags: input.tags ?? null,
					notes: input.notes ?? null,
					createdAt: toInstant(new Date()),
				})
				.returning();
			if (!row) throw new Error("Failed to insert video annotation");
			return row;
		});
	}

	async listAnnotations(aid: bigint): Promise<VideoAnnotation[]> {
		return this.trace("discovery.listAnnotations", async () => {
			return activeDatabase(this.db)
				.select()
				.from(videoAnnotation)
				.where(eq(videoAnnotation.aid, aid))
				.orderBy(desc(videoAnnotation.createdAt));
		});
	}

	async upsertCuration(input: {
		aid: bigint;
		bvid: string;
		status: string;
		curatedBy: string;
		reason?: string | null;
	}): Promise<VideoCuration> {
		return this.trace("discovery.upsertCuration", async () => {
			const now = toInstant(new Date());
			const [row] = await activeDatabase(this.db)
				.insert(videoCuration)
				.values({
					aid: input.aid,
					bvid: input.bvid,
					status: input.status,
					curatedBy: input.curatedBy,
					reason: input.reason ?? null,
					curatedAt: now,
					updatedAt: now,
				})
				.onConflictDoUpdate({
					target: videoCuration.aid,
					set: {
						status: input.status,
						curatedBy: input.curatedBy,
						reason: input.reason ?? null,
						updatedAt: now,
					},
				})
				.returning();
			if (!row) throw new Error("Failed to upsert video curation");
			return row;
		});
	}

	async getCuration(aid: bigint): Promise<VideoCuration | null> {
		return this.trace("discovery.getCuration", async () => {
			const [row] = await activeDatabase(this.db)
				.select()
				.from(videoCuration)
				.where(eq(videoCuration.aid, aid))
				.limit(1);
			return row ?? null;
		});
	}

	async getCurations(aids: bigint[]): Promise<Map<bigint, VideoCuration>> {
		return this.trace("discovery.getCurations", async () => {
			if (aids.length === 0) return new Map();
			const rows = await activeDatabase(this.db)
				.select()
				.from(videoCuration)
				.where(inArray(videoCuration.aid, aids));
			return new Map(rows.map((row) => [row.aid, row]));
		});
	}

	async getAnnotationCounts(aids: bigint[]): Promise<Map<bigint, number>> {
		return this.trace("discovery.getAnnotationCounts", async () => {
			if (aids.length === 0) return new Map();
			const rows = await activeDatabase(this.db)
				.select({ aid: videoAnnotation.aid, count: count() })
				.from(videoAnnotation)
				.where(inArray(videoAnnotation.aid, aids))
				.groupBy(videoAnnotation.aid);
			return new Map(rows.map((row) => [row.aid, Number(row.count)]));
		});
	}

	async getRuntimeConfig(key: string): Promise<{ revision: number; config: unknown } | null> {
		return this.trace("discovery.getRuntimeConfig", async () => {
			const [row] = await activeDatabase(this.db)
				.select()
				.from(crawlerRuntimeConfig)
				.where(eq(crawlerRuntimeConfig.key, key))
				.limit(1);
			if (!row) return null;
			return { revision: row.revision, config: row.config };
		});
	}

	async saveRuntimeConfig(
		key: string,
		config: unknown,
		expectedRevision?: number
	): Promise<{ revision: number; config: unknown }> {
		return this.trace("discovery.saveRuntimeConfig", async () => {
			const db = activeDatabase(this.db);
			const [existing] = await db
				.select()
				.from(crawlerRuntimeConfig)
				.where(eq(crawlerRuntimeConfig.key, key))
				.limit(1);
			if (existing) {
				if (expectedRevision !== undefined && existing.revision !== expectedRevision) {
					throw new Error(
						`Configuration revision conflict for key=${key}: expected ${expectedRevision}, got ${existing.revision}`
					);
				}
				const nextRevision = existing.revision + 1;
				const [updated] = await db
					.update(crawlerRuntimeConfig)
					.set({
						revision: nextRevision,
						config: toJson(config),
					})
					.where(eq(crawlerRuntimeConfig.key, key))
					.returning();
				return {
					revision: updated?.revision ?? nextRevision,
					config: updated?.config ?? config,
				};
			}

			const [created] = await db
				.insert(crawlerRuntimeConfig)
				.values({
					key,
					revision: 1,
					config: toJson(config),
				})
				.onConflictDoNothing()
				.returning();
			if (!created) {
				return this.saveRuntimeConfig(key, config, expectedRevision);
			}
			return { revision: created.revision, config: created.config };
		});
	}

	private async appendMetadataHistory(
		row: BilibiliVideoMetadata,
		changeType: MetadataChangeType,
		changedFields: MetadataFieldDiff
	): Promise<void> {
		await traceTask("discovery.appendMetadataHistory", async () => {
			await activeDatabase(this.db)
				.insert(bilibiliVideoMetadataHistory)
				.values({
					aid: row.aid,
					capturedAt: toInstant(new Date()),
					changeType,
					changedFields: toJson(changedFields),
					snapshot: toJson(row),
				});
		});
	}

	async markSearchWindowsExplored(
		windows: { keyword: string; windowStart: number }[]
	): Promise<void> {
		if (windows.length === 0) return;
		return this.trace("discovery.markSearchWindowsExplored", async () => {
			const db = activeDatabase(this.db);
			await db.insert(discoverySearchWindow).values(windows).onConflictDoNothing();
		});
	}

	async getExploredSearchWindows(
		keyword: string,
		fromWindow: number,
		toWindow: number
	): Promise<Set<number>> {
		return this.trace("discovery.getExploredSearchWindows", async () => {
			const db = activeDatabase(this.db);
			const rows = await db
				.select({ windowStart: discoverySearchWindow.windowStart })
				.from(discoverySearchWindow)
				.where(
					and(
						eq(discoverySearchWindow.keyword, keyword),
						gte(discoverySearchWindow.windowStart, fromWindow),
						lte(discoverySearchWindow.windowStart, toWindow)
					)
				);
			return new Set(rows.map((r) => r.windowStart));
		});
	}
}

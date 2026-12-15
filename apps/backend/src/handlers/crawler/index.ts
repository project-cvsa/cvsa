import {
	MilestoneAidParamsSchema,
	MilestoneListResponseSchema,
	MilestoneImportRequestSchema,
	MilestoneImportResponseSchema,
	MilestoneRecoveryRequestSchema,
	MilestoneQueuedResponseSchema,
	MilestoneBacktestRequestSchema,
	MilestoneBacktestResultSchema,
	CacheWindowAnalysisRequestSchema,
	CacheWindowAnalysisResultSchema,
	MilestoneRecoveryParamsSchema,
	MilestoneRecoveryStatusSchema,
} from "@cvsa/contracts";
import type { z } from "zod";
import { Elysia } from "elysia";
import {
	ActionQueuedResponseSchema,
	BilibiliVideoMetadataDtoSchema,
	BilibiliVideoRelationDtoSchema,
	ClassifierHealthDtoSchema,
	CrawlerAdapterIdParamsSchema,
	CrawlerIdentifierParamsSchema,
	CrawlerOverviewStatsSchema,
	CrawlerQueueJobDetailSchema,
	CrawlerQueueJobsQuerySchema,
	CrawlerQueueJobsResponseSchema,
	CrawlerStatsQuerySchema,
	CrawlerStatusDtoSchema,
	DeleteTrackingVideoResponseSchema,
	DiscoveryFilterConfigDtoSchema,
	DiscoverySampleItemSchema,
	DiscoverySampleListQuerySchema,
	DiscoverySampleListResponseSchema,
	DiscoveryStatusDtoSchema,
	DiscoverySweepRequestSchema,
	DiscoveryQueuedResponseSchema,
	TriggerHotSampleRequestSchema,
	type DiscoveryQueuedResponse,
	CrawlerQueueJobParamsSchema,
	CrawlerJobActionResponseSchema,
	DatasetExportQuerySchema,
	IngestVideoRequestSchema,
	IngestVideoResponseSchema,
	LabelDiscoverySampleRequestSchema,
	MetadataBackfillRequestSchema,
	MetadataBackfillResponseSchema,
	NetworkRuntimeConfigDocumentSchema,
	ProcessRecommendationsResponseSchema,
	PromoteTrackingVideoRequestSchema,
	RecommendationGraphResponseSchema,
	RegisterTrackingVideosRequestSchema,
	RegisterTrackingVideosResponseSchema,
	ReplaceNetworkRuntimeConfigRequestSchema,
	SubmitAnnotationRequestSchema,
	SubmitCurationRequestSchema,
	TestNetworkAdapterResponseSchema,
	TrackingVideoListQuerySchema,
	TrackingAidParamsSchema,
	TrackingVideoListResponseSchema,
	UpdateDiscoveryFilterConfigRequestSchema,
	VideoAnnotationDtoSchema,
	VideoCurationDtoSchema,
	VideoMetadataHistoryListQuerySchema,
	VideoMetadataHistoryListResponseSchema,
	VideoSnapshotListQuerySchema,
	VideoSnapshotListResponseSchema,
	QueueSnapshotQuerySchema,
	VideoTrackingDtoSchema,
	type ActionQueuedResponse,
	type BilibiliVideoMetadataDto,
	type ClassifierHealthDto,
	type BilibiliVideoRelationDto,
	type CrawlerOverviewStats,
	type CrawlerQueueJobDetail,
	type CrawlerQueueJobsResponse,
	type CrawlerStatusDto,
	type DeleteTrackingVideoResponse,
	type DiscoveryFilterConfigDto,
	type DiscoverySampleItem,
	type DiscoverySampleListResponse,
	type DiscoveryStatusDto,
	type IngestVideoResponse,
	type MetadataBackfillResponse,
	type NetworkRuntimeConfigDocument,
	type ProcessRecommendationsResponse,
	type RecommendationGraphResponse,
	type RegisterTrackingVideosResponse,
	type TestNetworkAdapterResponse,
	type TrackingVideoListResponse,
	type VideoAnnotationDto,
	type VideoCurationDto,
	type VideoMetadataHistoryListResponse,
	type VideoSnapshotListResponse,
	type VideoTrackingDto,
} from "@cvsa/contracts";
import { adminAuthMiddleware, crawlerAdminAuthMiddleware } from "@/middlewares";
import { callCrawlerApi, callCrawlerRaw } from "./client";

function buildStreamResponseHeaders(
	setHeaders: Record<string, string | number | string[] | undefined>,
	upstream: Response
): Headers {
	const headers = new Headers();
	for (const [key, value] of Object.entries(setHeaders)) {
		if (value === undefined) continue;
		if (Array.isArray(value)) {
			for (const entry of value) {
				headers.append(key, entry);
			}
		} else {
			headers.set(key, String(value));
		}
	}
	const contentType = upstream.headers.get("content-type");
	if (contentType) headers.set("content-type", contentType);
	const disposition = upstream.headers.get("content-disposition");
	if (disposition) headers.set("content-disposition", disposition);
	return headers;
}

const crawlerEditorRoutes = new Elysia()
	.use(adminAuthMiddleware)
	.get(
		"/status",
		async (): Promise<CrawlerStatusDto> => {
			return callCrawlerApi<CrawlerStatusDto>("/network-runtime/status");
		},
		{
			response: {
				200: CrawlerStatusDtoSchema,
			},
		}
	)
	.get(
		"/stats",
		async ({ query }): Promise<CrawlerOverviewStats> => {
			return callCrawlerApi<CrawlerOverviewStats>("/stats/overview", "GET", undefined, query);
		},
		{
			query: CrawlerStatsQuerySchema,
			response: {
				200: CrawlerOverviewStatsSchema,
			},
		}
	)
	.get(
		"/jobs",
		async ({ query }): Promise<CrawlerQueueJobsResponse> => {
			return callCrawlerApi<CrawlerQueueJobsResponse>("/stats/jobs", "GET", undefined, query);
		},
		{
			query: CrawlerQueueJobsQuerySchema,
			response: {
				200: CrawlerQueueJobsResponseSchema,
			},
		}
	)
	.get(
		"/jobs/:queue/:id",
		async ({ params }): Promise<CrawlerQueueJobDetail> => {
			return callCrawlerApi<CrawlerQueueJobDetail>(
				`/stats/jobs/${params.queue}/${encodeURIComponent(params.id)}`
			);
		},
		{
			params: CrawlerQueueJobParamsSchema,
			response: {
				200: CrawlerQueueJobDetailSchema,
			},
		}
	)
	.get(
		"/classifier",
		async (): Promise<ClassifierHealthDto> => {
			return callCrawlerApi<ClassifierHealthDto>("/discovery/classifier");
		},
		{
			response: {
				200: ClassifierHealthDtoSchema,
			},
		}
	)
	.get(
		"/config/discovery",
		async (): Promise<DiscoveryFilterConfigDto> => {
			return callCrawlerApi<DiscoveryFilterConfigDto>("/discovery/config");
		},
		{
			response: {
				200: DiscoveryFilterConfigDtoSchema,
			},
		}
	)
	.get(
		"/config/network",
		async (): Promise<NetworkRuntimeConfigDocument> => {
			return callCrawlerApi<NetworkRuntimeConfigDocument>("/network-runtime/config");
		},
		{
			response: {
				200: NetworkRuntimeConfigDocumentSchema,
			},
		}
	)
	.get(
		"/tracking/videos",
		async ({ query }): Promise<TrackingVideoListResponse> => {
			return callCrawlerApi<TrackingVideoListResponse>(
				"/tracking/videos",
				"GET",
				undefined,
				query
			);
		},
		{
			query: TrackingVideoListQuerySchema,
			response: {
				200: TrackingVideoListResponseSchema,
			},
		}
	)
	.get(
		"/tracking/:aid",
		async ({ params }): Promise<VideoTrackingDto> => {
			return callCrawlerApi<VideoTrackingDto>(
				`/tracking/videos/${encodeURIComponent(params.aid)}`
			);
		},
		{
			params: TrackingAidParamsSchema,
			response: {
				200: VideoTrackingDtoSchema,
			},
		}
	)
	.get(
		"/tracking/videos/:aid/snapshots",
		async ({ params, query }): Promise<VideoSnapshotListResponse> => {
			return callCrawlerApi<VideoSnapshotListResponse>(
				`/tracking/videos/${encodeURIComponent(params.aid)}/snapshots`,
				"GET",
				undefined,
				query
			);
		},
		{
			params: TrackingAidParamsSchema,
			query: VideoSnapshotListQuerySchema,
			response: {
				200: VideoSnapshotListResponseSchema,
			},
		}
	)
	.get(
		"/relations/:aid",
		async ({ params }): Promise<BilibiliVideoRelationDto[]> => {
			return callCrawlerApi<BilibiliVideoRelationDto[]>(
				`/discovery/relations/${encodeURIComponent(params.aid)}`
			);
		},
		{
			params: TrackingAidParamsSchema,
			response: {
				200: BilibiliVideoRelationDtoSchema.array(),
			},
		}
	)
	.get(
		"/graph/:identifier",
		async ({ params }): Promise<RecommendationGraphResponse> => {
			return callCrawlerApi<RecommendationGraphResponse>(
				`/discovery/graph/${encodeURIComponent(params.identifier)}`
			);
		},
		{
			params: CrawlerIdentifierParamsSchema,
			response: {
				200: RecommendationGraphResponseSchema,
			},
		}
	)
	.get(
		"/metadata/:aid/history",
		async ({ params, query }): Promise<VideoMetadataHistoryListResponse> => {
			return callCrawlerApi<VideoMetadataHistoryListResponse>(
				`/discovery/metadata/${encodeURIComponent(params.aid)}/history`,
				"GET",
				undefined,
				query
			);
		},
		{
			params: TrackingAidParamsSchema,
			query: VideoMetadataHistoryListQuerySchema,
			response: {
				200: VideoMetadataHistoryListResponseSchema,
			},
		}
	)
	.get(
		"/metadata/:aid",
		async ({ params }): Promise<BilibiliVideoMetadataDto> => {
			return callCrawlerApi<BilibiliVideoMetadataDto>(
				`/discovery/metadata/${encodeURIComponent(params.aid)}`
			);
		},
		{
			params: TrackingAidParamsSchema,
			response: {
				200: BilibiliVideoMetadataDtoSchema,
			},
		}
	)
	.get(
		"/discovery/status",
		async (): Promise<DiscoveryStatusDto> => {
			return callCrawlerApi<DiscoveryStatusDto>("/discovery/status");
		},
		{
			response: {
				200: DiscoveryStatusDtoSchema,
			},
		}
	)
	.get(
		"/discovery/samples",
		async ({ query }): Promise<DiscoverySampleListResponse> => {
			return callCrawlerApi<DiscoverySampleListResponse>(
				"/discovery/samples",
				"GET",
				undefined,
				query
			);
		},
		{
			query: DiscoverySampleListQuerySchema,
			response: {
				200: DiscoverySampleListResponseSchema,
			},
		}
	)
	.post(
		"/discovery/samples/:aid/label",
		async ({ params, body, user }): Promise<DiscoverySampleItem> => {
			return callCrawlerApi<DiscoverySampleItem>(
				`/discovery/samples/${encodeURIComponent(params.aid)}/label`,
				"POST",
				body,
				undefined,
				{ "x-user-id": user.id }
			);
		},
		{
			params: TrackingAidParamsSchema,
			body: LabelDiscoverySampleRequestSchema,
			response: {
				200: DiscoverySampleItemSchema,
			},
		}
	)
	.get(
		"/discovery/samples/:aid/annotations",
		async ({ params }): Promise<VideoAnnotationDto[]> => {
			return callCrawlerApi<VideoAnnotationDto[]>(
				`/discovery/samples/${encodeURIComponent(params.aid)}/annotations`,
				"GET"
			);
		},
		{
			params: TrackingAidParamsSchema,
			response: {
				200: VideoAnnotationDtoSchema.array(),
			},
		}
	)
	.post(
		"/discovery/samples/:aid/annotations",
		async ({ params, body, user }): Promise<VideoAnnotationDto> => {
			return callCrawlerApi<VideoAnnotationDto>(
				`/discovery/samples/${encodeURIComponent(params.aid)}/annotations`,
				"POST",
				body,
				undefined,
				{ "x-user-id": user.id }
			);
		},
		{
			params: TrackingAidParamsSchema,
			body: SubmitAnnotationRequestSchema,
			response: {
				200: VideoAnnotationDtoSchema,
			},
		}
	)
	.post(
		"/discovery/samples/:aid/curate",
		async ({ params, body, user }): Promise<VideoCurationDto> => {
			return callCrawlerApi<VideoCurationDto>(
				`/discovery/samples/${encodeURIComponent(params.aid)}/curate`,
				"POST",
				body,
				undefined,
				{ "x-user-id": user.id }
			);
		},
		{
			params: TrackingAidParamsSchema,
			body: SubmitCurationRequestSchema,
			response: {
				200: VideoCurationDtoSchema,
			},
		}
	)
	.post(
		"/discovery/samples/metadata/backfill",
		async ({ body }): Promise<MetadataBackfillResponse> => {
			return callCrawlerApi<MetadataBackfillResponse>(
				"/discovery/samples/metadata/backfill",
				"POST",
				body
			);
		},
		{
			body: MetadataBackfillRequestSchema.optional(),
			response: {
				200: MetadataBackfillResponseSchema,
			},
		}
	)
	.get(
		"/discovery/samples/dataset/export",
		async ({ query, set }) => {
			const upstream = await callCrawlerRaw("/discovery/samples/dataset/export", {
				format: query.format,
				minProbability: query.minProbability,
				status: query.status,
			});
			return new Response(upstream.body, {
				status: upstream.status,
				headers: buildStreamResponseHeaders(set.headers, upstream),
			});
		},
		{
			query: DatasetExportQuerySchema,
		}
	);

const crawlerOperatorRoutes = new Elysia()
	.use(crawlerAdminAuthMiddleware)
	.get(
		"/milestones/videos/:aid",
		({ params }) =>
			callCrawlerApi<z.infer<typeof MilestoneListResponseSchema>>(
				`/milestones/videos/${encodeURIComponent(params.aid)}`
			),
		{ params: MilestoneAidParamsSchema, response: { 200: MilestoneListResponseSchema } }
	)
	.get(
		"/milestones/recoveries/:id",
		({ params }) =>
			callCrawlerApi<z.infer<typeof MilestoneRecoveryStatusSchema>>(
				`/milestones/recoveries/${encodeURIComponent(params.id)}`
			),
		{ params: MilestoneRecoveryParamsSchema, response: { 200: MilestoneRecoveryStatusSchema } }
	)
	.post(
		"/milestones/records",
		({ body }) =>
			callCrawlerApi<z.infer<typeof MilestoneImportResponseSchema>>(
				"/milestones/records",
				"POST",
				body
			),
		{ body: MilestoneImportRequestSchema, response: { 200: MilestoneImportResponseSchema } }
	)
	.post(
		"/milestones/recoveries",
		({ body }) =>
			callCrawlerApi<z.infer<typeof MilestoneQueuedResponseSchema>>(
				"/milestones/recoveries",
				"POST",
				body
			),
		{ body: MilestoneRecoveryRequestSchema, response: { 200: MilestoneQueuedResponseSchema } }
	)
	.post(
		"/milestones/backtests",
		({ body }) =>
			callCrawlerApi<z.infer<typeof MilestoneBacktestResultSchema>>(
				"/milestones/backtests",
				"POST",
				body
			),
		{ body: MilestoneBacktestRequestSchema, response: { 200: MilestoneBacktestResultSchema } }
	)
	.post(
		"/milestones/cache-window-analyses",
		({ body }) =>
			callCrawlerApi<z.infer<typeof CacheWindowAnalysisResultSchema>>(
				"/milestones/cache-window-analyses",
				"POST",
				body
			),
		{
			body: CacheWindowAnalysisRequestSchema,
			response: { 200: CacheWindowAnalysisResultSchema },
		}
	)
	.post(
		"/jobs/:queue/:id/retries",
		async ({ params }): Promise<{ ok: true }> => {
			return callCrawlerApi<{ ok: true }>(
				`/stats/jobs/${params.queue}/${encodeURIComponent(params.id)}/retries`,
				"POST"
			);
		},
		{
			params: CrawlerQueueJobParamsSchema,
			response: {
				200: CrawlerJobActionResponseSchema,
			},
		}
	)
	.delete(
		"/jobs/:queue/:id",
		async ({ params }): Promise<{ ok: true }> => {
			return callCrawlerApi<{ ok: true }>(
				`/stats/jobs/${params.queue}/${encodeURIComponent(params.id)}`,
				"DELETE"
			);
		},
		{
			params: CrawlerQueueJobParamsSchema,
			response: {
				200: CrawlerJobActionResponseSchema,
			},
		}
	)
	.put(
		"/config/network",
		async ({ body }): Promise<NetworkRuntimeConfigDocument> => {
			return callCrawlerApi<NetworkRuntimeConfigDocument>(
				"/network-runtime/config",
				"PUT",
				body
			);
		},
		{
			body: ReplaceNetworkRuntimeConfigRequestSchema,
			response: {
				200: NetworkRuntimeConfigDocumentSchema,
			},
		}
	)
	.post(
		"/network/adapters/:id/test",
		async ({ params }): Promise<TestNetworkAdapterResponse> => {
			return callCrawlerApi<TestNetworkAdapterResponse>(
				`/network-runtime/adapters/${encodeURIComponent(params.id)}/test`,
				"POST"
			);
		},
		{
			params: CrawlerAdapterIdParamsSchema,
			response: {
				200: TestNetworkAdapterResponseSchema,
			},
		}
	)
	.put(
		"/config/discovery",
		async ({ body }): Promise<DiscoveryFilterConfigDto> => {
			return callCrawlerApi<DiscoveryFilterConfigDto>("/discovery/config", "PUT", body);
		},
		{
			body: UpdateDiscoveryFilterConfigRequestSchema,
			response: {
				200: DiscoveryFilterConfigDtoSchema,
			},
		}
	)
	.post(
		"/sweep",
		async ({ body }): Promise<DiscoveryQueuedResponse> => {
			return callCrawlerApi<DiscoveryQueuedResponse>("/discovery/sweep", "POST", body);
		},
		{
			body: DiscoverySweepRequestSchema,
			response: {
				200: DiscoveryQueuedResponseSchema,
			},
		}
	)
	.post(
		"/hot-sample",
		async ({ body }): Promise<DiscoveryQueuedResponse> => {
			return callCrawlerApi<DiscoveryQueuedResponse>("/discovery/hot-sample", "POST", body);
		},
		{
			body: TriggerHotSampleRequestSchema.optional(),
			response: {
				200: DiscoveryQueuedResponseSchema,
			},
		}
	)
	.post(
		"/detail/:aid",
		async ({ params }): Promise<ActionQueuedResponse> => {
			return callCrawlerApi<ActionQueuedResponse>(
				`/discovery/detail/${encodeURIComponent(params.aid)}`,
				"POST"
			);
		},
		{
			params: TrackingAidParamsSchema,
			response: {
				200: ActionQueuedResponseSchema,
			},
		}
	)
	.post(
		"/active/:aid",
		async ({ params }): Promise<ActionQueuedResponse> => {
			return callCrawlerApi<ActionQueuedResponse>(
				`/discovery/active/${encodeURIComponent(params.aid)}`,
				"POST"
			);
		},
		{
			params: TrackingAidParamsSchema,
			response: {
				200: ActionQueuedResponseSchema,
			},
		}
	)
	.post(
		"/recommendations/:aid",
		async ({ params }): Promise<ProcessRecommendationsResponse> => {
			return callCrawlerApi<ProcessRecommendationsResponse>(
				`/discovery/recommendations/${encodeURIComponent(params.aid)}`,
				"POST"
			);
		},
		{
			params: TrackingAidParamsSchema,
			response: {
				200: ProcessRecommendationsResponseSchema,
			},
		}
	)
	.delete(
		"/tracking/:aid",
		async ({ params }): Promise<DeleteTrackingVideoResponse> => {
			return callCrawlerApi<DeleteTrackingVideoResponse>(
				`/tracking/videos/${encodeURIComponent(params.aid)}`,
				"DELETE"
			);
		},
		{
			params: TrackingAidParamsSchema,
			response: {
				200: DeleteTrackingVideoResponseSchema,
			},
		}
	)
	.post(
		"/tracking/ingest",
		async ({ body }): Promise<IngestVideoResponse> => {
			return callCrawlerApi<IngestVideoResponse>("/tracking/ingest", "POST", body);
		},
		{
			body: IngestVideoRequestSchema,
			response: {
				200: IngestVideoResponseSchema,
			},
		}
	)
	.post(
		"/tracking/videos",
		async ({ body }): Promise<RegisterTrackingVideosResponse> => {
			return callCrawlerApi<RegisterTrackingVideosResponse>("/tracking/videos", "POST", body);
		},
		{
			body: RegisterTrackingVideosRequestSchema,
			response: {
				200: RegisterTrackingVideosResponseSchema,
			},
		}
	)
	.post(
		"/tracking/videos/:aid/snapshots",
		({ params, query }): Promise<ActionQueuedResponse> =>
			callCrawlerApi<ActionQueuedResponse>(
				`/tracking/videos/${encodeURIComponent(params.aid)}/snapshots`,
				"POST",
				undefined,
				query
			),
		{
			params: TrackingAidParamsSchema,
			query: QueueSnapshotQuerySchema,
			response: { 200: ActionQueuedResponseSchema },
		}
	)
	.post(
		"/tracking/videos/:aid/promote",
		async ({ params, body }): Promise<VideoTrackingDto> => {
			return callCrawlerApi<VideoTrackingDto>(
				`/tracking/videos/${encodeURIComponent(params.aid)}/promote`,
				"POST",
				body
			);
		},
		{
			params: TrackingAidParamsSchema,
			body: PromoteTrackingVideoRequestSchema,
			response: {
				200: VideoTrackingDtoSchema,
			},
		}
	)
	.post(
		"/metadata/:aid/refreshes",
		({ params }): Promise<ActionQueuedResponse> =>
			callCrawlerApi<ActionQueuedResponse>(
				`/discovery/metadata/${encodeURIComponent(params.aid)}/refresh`,
				"POST"
			),
		{ params: TrackingAidParamsSchema, response: { 200: ActionQueuedResponseSchema } }
	);

export const crawlerAdminHandler = new Elysia({ prefix: "/admin/crawler" })
	.use(crawlerEditorRoutes)
	.use(crawlerOperatorRoutes);

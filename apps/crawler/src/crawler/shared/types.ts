import type { JobType, JobsOptions, WorkerOptions } from "bullmq";
import type { DiscoveryJobProgress } from "@cvsa/contracts";

export interface CrawlerJob<T> {
	id: string | undefined;
	data: T;
	enqueuedAt?: number;
	startedAt?: number;
	delayMs?: number;
	attemptsMade?: number;
	updateData?: (data: T) => Promise<void>;
	updateProgress?: (progress: DiscoveryJobProgress) => Promise<void>;
}

export type CrawlerProcessor<T> = (job: CrawlerJob<T>) => Promise<void>;

export type CrawlerQueueJobSnapshot = {
	readyAt?: number;
	id: string;
	name: string;
	data: unknown;
	state: string;
	attempts: number;
	failedReason?: string | null;
	timestamp: number;
	progress?: unknown;
	processedOn?: number | null;
	finishedOn?: number | null;
};

export type CrawlerQueueJobFullDetail = CrawlerQueueJobSnapshot & {
	opts?: unknown;
	stacktrace?: string[] | null;
	returnvalue?: unknown;
	processedOn?: number | null;
	finishedOn?: number | null;
};

/** BullMQ job-state counts, normalized so callers never deal with partial maps. */
export interface CrawlerJobCounts {
	/** `waiting + prioritized`; the dispatcher's queue cap uses this total. */
	waiting: number;
	/** Subset of `waiting` that sits in BullMQ's prioritized list. */
	prioritized?: number;
	active: number;
	delayed: number;
	failed: number;
	completed: number;
}

export interface CrawlerQueue<T> {
	add(name: string, data: T, options?: JobsOptions): Promise<void>;
	getJobCounts(): Promise<CrawlerJobCounts>;
	getJobs(types?: JobType[], limit?: number, offset?: number): Promise<CrawlerQueueJobSnapshot[]>;
	getJobDetail(id: string): Promise<CrawlerQueueJobFullDetail | null>;
	retryJob(id: string): Promise<boolean>;
	removeJob(id: string): Promise<boolean>;
	close(): Promise<void>;
}

export interface CrawlerWorker {
	setTaskTimeout?: (timeoutMs: number) => void;
	setConcurrency?: (concurrency: number) => void;
	start?(): Promise<void>;
	close(): Promise<void>;
}

export interface CrawlerMq {
	setOperationTimeout?: (timeoutMs: number) => void;
	connect(): Promise<void>;
	startWorkers?(): Promise<void>;
	closeWorkers?(): Promise<void>;
	createQueue<T>(name: string, options?: JobsOptions): CrawlerQueue<T>;
	createWorker<T>(
		name: string,
		processor: CrawlerProcessor<T>,
		options?: Omit<WorkerOptions, "connection"> & {
			onDeadline?: (job: CrawlerJob<T>) => Promise<void>;
		}
	): CrawlerWorker;
	close(): Promise<void>;
}

export interface CrawlerObservability {
	init(): Promise<void>;
	shutdown(): Promise<void>;
}

export interface CrawlerMetric {
	add(value: number): void;
}

export interface CrawlerMetrics {
	runtimeStarts: CrawlerMetric;
	runtimeShutdowns: CrawlerMetric;
	dependencyFailures: CrawlerMetric;
}

export interface CrawlerRuntimeDependencies {
	observability: CrawlerObservability;
	mq: CrawlerMq;
	snapshotDb: {
		connect(): Promise<void>;
		disconnect(): Promise<void>;
		healthCheck(): Promise<void>;
	};
	metrics?: CrawlerMetrics;
	networkRuntime?: {
		load(): Promise<boolean>;
		startPolling(): void;
		stopPolling(): void;
		close?(): Promise<void>;
	};
	dispatcher?: {
		start(): void;
		stop(): void;
	};
	worker?: CrawlerWorker;
	discoveryWorker?: CrawlerWorker;
	discoveryScheduler?: {
		startScheduledSweeps(intervalMs?: number): Promise<void>;
	};
	/** Loads persisted runtime configuration (discovery filter) before polling starts. */
	discoveryFilter?: {
		initialize(): Promise<void>;
	};
	bilibiliClient?: {
		start(): Promise<void>;
		stop(): Promise<void>;
	};
	metadataRefresh?: {
		start(): void;
		stop(): void;
		close?(): Promise<void>;
	};
	statsCollector?: {
		startPeriodicFlush(intervalMs?: number): void;
		stopPeriodicFlush(): void;
		flush?(): Promise<number>;
		close?(): Promise<void>;
	};
}

import { Queue, Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import { env } from "@cvsa/env";
import { appLogger } from "@cvsa/logger";
import type { OutboxEntryDto } from "./dto";

const QUEUE_NAME = "outbox";

let queueConnection: IORedis | undefined;
const workerConnections = new Set<IORedis>();

/**
 * A Redis URL may embed a password (`redis://:secret@host:6379`), so only the
 * host and port are ever logged.
 */
function redisEndpoint(redisUrl: string): string {
	try {
		const parsed = new URL(redisUrl);
		return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
	} catch {
		return "unknown";
	}
}

function createRedisConnection(role: "queue" | "worker"): IORedis {
	appLogger.debug("Connecting to outbox Redis", {
		component: `outbox-${role}`,
		endpoint: redisEndpoint(env.REDIS_URL),
	});
	// BullMQ Worker requires a dedicated connection without commandTimeout so blocking
	// commands (BZPOPMIN/BLMOVE) never starve producer commands or trip spurious timeouts.
	const client = new IORedis(env.REDIS_URL, {
		maxRetriesPerRequest: null,
	});
	client.on("error", (err: Error) => {
		appLogger.error(`Outbox Redis ${role} connection error: ${err.message}`, {
			component: `outbox-${role}`,
			endpoint: redisEndpoint(env.REDIS_URL),
		});
	});
	return client;
}

function getQueueConnection(): IORedis {
	if (!queueConnection) {
		queueConnection = createRedisConnection("queue");
	}
	return queueConnection;
}

export const outboxQueue: Queue<OutboxEntryDto, unknown, string, OutboxEntryDto, unknown, string> =
	new Queue<OutboxEntryDto>(QUEUE_NAME, {
		connection: getQueueConnection(),
		defaultJobOptions: {
			attempts: 5,
			backoff: {
				type: "exponential",
				delay: 1000,
			},
			removeOnComplete: true,
			removeOnFail: {
				age: 24 * 3600,
				count: 1000,
			},
		},
	});

export function createOutboxWorker(
	processor: (job: Job<OutboxEntryDto>) => Promise<void>
): Worker<OutboxEntryDto> {
	const workerConnection = createRedisConnection("worker");
	workerConnections.add(workerConnection);

	const worker = new Worker<OutboxEntryDto>(QUEUE_NAME, processor, {
		connection: workerConnection,
		concurrency: 5,
	});

	worker.on("completed", (job) => {
		appLogger.info(`Outbox job ${job.id} completed`);
	});

	worker.on("failed", (job, err) => {
		appLogger.error(`Outbox job ${job?.id} failed: ${err.message}`);
	});

	worker.on("closed", () => {
		if (workerConnections.delete(workerConnection)) {
			void workerConnection.quit().catch(() => {
				workerConnection.disconnect();
			});
		}
	});

	return worker;
}

export async function closeOutboxInfrastructure(): Promise<void> {
	await outboxQueue.close();
	if (queueConnection) {
		const conn = queueConnection;
		queueConnection = undefined;
		await conn.quit().catch(() => {
			conn.disconnect();
		});
	}
	const pendingWorkerConns = [...workerConnections];
	workerConnections.clear();
	await Promise.all(
		pendingWorkerConns.map((conn) =>
			conn.quit().catch(() => {
				conn.disconnect();
			})
		)
	);
}

import type { Queue } from "bullmq";
import type { IOutboxRepository } from "./repository.interface";
import type { CreateOutboxEntryDto, OutboxEntryDto, PendingOutboxQueryDto } from "./dto";
import type { TxClient } from "@cvsa/db";
import { outboxQueue } from "./queue";
import { appLogger } from "@cvsa/logger";
import { traceTask } from "@cvsa/observability";

export const OUTBOX_MAX_RETRIES = 5;

export class OutboxNotFoundError extends Error {
	constructor(id: number) {
		super(`Outbox entry with id ${id} not found`);
		this.name = "OutboxNotFoundError";
	}
}

export class OutboxService {
	private readonly queue: Queue<OutboxEntryDto>;

	constructor(
		private readonly repository: IOutboxRepository,
		queue?: Queue<OutboxEntryDto>
	) {
		this.queue = queue ?? outboxQueue;
	}

	async createEntry(input: CreateOutboxEntryDto, tx: TxClient): Promise<OutboxEntryDto> {
		return traceTask("outbox.createEntry", () => this.repository.create(input, tx));
	}

	async enqueue(entry: OutboxEntryDto): Promise<void> {
		await traceTask("outbox.enqueue", async () => {
			await this.queue.add(`outbox-${entry.aggregateType}-${entry.aggregateId}`, entry, {
				jobId: `outbox-${entry.id}`,
				attempts: OUTBOX_MAX_RETRIES,
				backoff: { type: "exponential", delay: 1000 },
			});
		});
	}

	async processEntry(
		id: number,
		processor: (aggregateType: string, aggregateId: number, eventType: string) => Promise<void>
	): Promise<void> {
		try {
			const entry = await this.repository.markProcessing(id);
			try {
				await processor(entry.aggregateType, entry.aggregateId, entry.eventType);
				await this.repository.markProcessed(id);
			} catch (error) {
				const errorMessage = error instanceof Error ? error.message : String(error);
				appLogger.warn(`Outbox entry ${id} processing failed: ${errorMessage}`);
				const nextRetries = (entry.retryCount ?? 0) + 1;
				if (nextRetries >= OUTBOX_MAX_RETRIES) {
					await this.repository.markFailed(id, errorMessage, null);
				} else {
					const backoffMs = Math.min(60_000, 1000 * 2 ** nextRetries);
					const nextRetryAt = new Date(Date.now() + backoffMs);
					await this.repository.recordFailure(id, errorMessage, nextRetries, nextRetryAt);
					throw error;
				}
			}
		} catch (error) {
			// Handle case where outbox entry no longer exists (already processed or cleaned up)
			if (error instanceof OutboxNotFoundError) {
				appLogger.debug(
					`Outbox entry ${id} not found or already finalized, skipping processing`
				);
				return;
			}
			throw error;
		}
	}

	async recoverStaleEntries(limit: number = 100): Promise<void> {
		const query: PendingOutboxQueryDto = { limit };
		const entries = await this.repository.findPending(query);
		for (const entry of entries) {
			const jobId = `outbox-${entry.id}`;
			if (typeof this.queue.getJob === "function") {
				const existing = await this.queue.getJob(jobId);
				if (existing && (await existing.isFailed())) {
					await existing.remove();
				}
			}
			await this.queue.add(`outbox-${entry.aggregateType}-${entry.aggregateId}`, entry, {
				jobId,
				attempts: OUTBOX_MAX_RETRIES,
				backoff: { type: "exponential", delay: 1000 },
			});
		}
	}
}

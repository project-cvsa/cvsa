import { traceTask } from "@cvsa/observability";
import { appLogger } from "@cvsa/logger";
import type { CrawlerRuntimeDependencies } from "./shared/types";

export interface CrawlerRuntime {
	start(): Promise<void>;
	shutdown(): Promise<void>;
}

export function createCrawlerRuntime(deps: CrawlerRuntimeDependencies): CrawlerRuntime {
	let started = false;
	let shutdownComplete = false;
	const shutdown = async (): Promise<void> => {
		if (shutdownComplete) return;
		shutdownComplete = true;
		let firstError: unknown;
		const runStep = async (
			name: string,
			step: (() => Promise<unknown> | unknown) | undefined
		): Promise<void> => {
			if (!step) return;
			try {
				await step();
			} catch (error) {
				firstError ??= error;
				appLogger.warn("Crawler runtime shutdown step failed", {
					component: "crawler-runtime",
					step: name,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		};
		try {
			await traceTask("crawler.runtime.shutdown", async () => {
				deps.dispatcher?.stop();
				deps.metadataRefresh?.stop();
				deps.statsCollector?.stopPeriodicFlush();
				await runStep(
					"discoveryWorker.close",
					deps.discoveryWorker ? () => deps.discoveryWorker?.close() : undefined
				);
				await runStep("worker.close", deps.worker ? () => deps.worker?.close() : undefined);
				// Stop any remaining BullMQ workers (e.g. milestone maintenance) and
				// drain tasks whose deadline already rejected before flushing stats.
				await runStep(
					"mq.closeWorkers",
					deps.mq.closeWorkers ? () => deps.mq.closeWorkers?.() : undefined
				);
				await runStep(
					"metadataRefresh.close",
					deps.metadataRefresh?.close ? () => deps.metadataRefresh?.close?.() : undefined
				);
				await runStep(
					"bilibiliClient.stop",
					deps.bilibiliClient ? () => deps.bilibiliClient?.stop() : undefined
				);
				await runStep(
					"networkRuntime.close",
					deps.networkRuntime?.close
						? () => deps.networkRuntime?.close?.()
						: deps.networkRuntime
							? () => deps.networkRuntime?.stopPolling()
							: undefined
				);
				await runStep(
					"statsCollector.close",
					deps.statsCollector?.close
						? () => deps.statsCollector?.close?.()
						: deps.statsCollector?.flush
							? () => deps.statsCollector?.flush?.()
							: undefined
				);
				await runStep("mq.close", () => deps.mq.close());
				await runStep("snapshotDb.disconnect", () => deps.snapshotDb.disconnect());
				deps.metrics?.runtimeShutdowns.add(1);
				if (firstError !== undefined) throw firstError;
			});
		} finally {
			await deps.observability.shutdown();
		}
		appLogger.info("Crawler runtime shut down", { component: "crawler-runtime" });
	};

	return {
		async start(): Promise<void> {
			if (started) return;

			try {
				await deps.observability.init();
				await traceTask("crawler.runtime.start", async () => {
					await deps.snapshotDb.connect();
					await deps.snapshotDb.healthCheck();
					await deps.mq.connect();
					// Operator-tuned filter config lives in the database, so it must be
					// restored before the first discovery job is consumed.
					await deps.discoveryFilter?.initialize();
					await deps.networkRuntime?.load();
					deps.networkRuntime?.startPolling();
					await deps.bilibiliClient?.start();
					deps.statsCollector?.startPeriodicFlush();
					deps.dispatcher?.start();
					if (deps.discoveryScheduler) {
						await deps.discoveryScheduler.startScheduledSweeps();
					}
					deps.metadataRefresh?.start();
					if (deps.mq.startWorkers) {
						await deps.mq.startWorkers();
					} else {
						await deps.discoveryWorker?.start?.();
						await deps.worker?.start?.();
					}
				});
				started = true;
				deps.metrics?.runtimeStarts.add(1);
				appLogger.info("Crawler runtime started", { component: "crawler-runtime" });
			} catch (error) {
				deps.metrics?.dependencyFailures.add(1);
				appLogger.error("Crawler runtime failed to start", {
					component: "crawler-runtime",
					error,
				});
				await shutdown();
				throw error;
			}
		},

		shutdown,
	};
}

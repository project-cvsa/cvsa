import { appLogger } from "@cvsa/logger";
import type { treaty } from "@elysiajs/eden";
import { createEmbeddingApp } from "./app";
import { embeddingManager } from "./embedding";

const EMBEDDING_HOST = process.env.HOST ?? "0.0.0.0";
const EMBEDDING_PORT = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 14900;

export const app = createEmbeddingApp(embeddingManager);

if (process.env.NODE_ENV !== "test") {
	app.listen({ hostname: EMBEDDING_HOST, port: EMBEDDING_PORT });

	let shuttingDown = false;
	const shutdown = async (signal: string): Promise<void> => {
		if (shuttingDown) return;
		shuttingDown = true;
		appLogger.info(`Received ${signal}, shutting down embedding service...`);
		try {
			await app.stop();
		} catch (e) {
			appLogger.warn("Failed to stop embedding HTTP server cleanly", { error: String(e) });
		}
		process.exit(0);
	};

	process.once("SIGTERM", () => void shutdown("SIGTERM"));
	process.once("SIGINT", () => void shutdown("SIGINT"));
}

export type EmbeddingApp = typeof app;
export type EmbeddingAppApi = ReturnType<typeof treaty<EmbeddingApp>>;

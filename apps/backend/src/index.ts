import { Elysia } from "elysia";
import { onAfterHandler } from "./onAfterHandle";
import { getBindingInfo, logStartup } from "./startMessage";
import pkg from "../package.json";
import {
	authHandler,
	songHandler,
	engineHandler,
	artistHandler,
	artistRoleHandler,
	singerHandler,
	crawlerAdminHandler,
	invitationAdminHandler,
	devHandler,
} from "@handlers/index";
import { errorHandler } from "./errorHandler";
import { openapi } from "@elysiajs/openapi";
import { cors } from "@elysiajs/cors";
import { requestLoggerMiddleware } from "@/middlewares";
import { opentelemetry } from "@elysiajs/opentelemetry";
import {
	createOutboxWorker,
	closeOutboxInfrastructure,
	processOutboxEntry,
	outboxService,
} from "./outbox";
import { catalogCache } from "@cvsa/catalog";
import { db } from "@cvsa/db";
import { appLogger } from "@cvsa/logger";
import { env } from "@cvsa/env";
import { initOtelSdk } from "@cvsa/observability";

const isTest = process.env.NODE_ENV === "test";

catalogCache.setLogger(appLogger);

// Initialize the single shared OpenTelemetry NodeSDK before mounting the Elysia
// plugin so `@elysiajs/opentelemetry` attaches to it instead of starting a second SDK.
const otelSdk = !isTest
	? await initOtelSdk({
			serviceName: env.OTEL_SERVICE_NAME,
			serviceVersion: env.OTEL_SERVICE_VERSION,
			nodeEnv: env.NODE_ENV,
		})
	: undefined;

const [host, port] = getBindingInfo();
logStartup(host, port);

const BASE_CORS_ORIGIN_PATTERNS = [
	/^https?:\/\/([a-z0-9-]+\.)*projectcvsa\.com(?::\d+)?$/,
	/^https?:\/\/(localhost|127\.0\.0\.1)(?::\d+)?$/,
];

function toCorsOriginPattern(entry: string): RegExp | undefined {
	const value = entry.trim().replace(/\/+$/, "");
	if (value.length === 0) return undefined;
	const hostPart = value.replace(/^https?:\/\//, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`^https?://${hostPart}(?::\\d+)?$`);
}

const corsOriginPatterns = [
	...BASE_CORS_ORIGIN_PATTERNS,
	...[process.env.WEB_ORIGINS, process.env.SITE_ADDRESS]
		.flatMap((value) => value?.split(",") ?? [])
		.map(toCorsOriginPattern)
		.filter((pattern): pattern is RegExp => pattern !== undefined),
];

const drainPendingOutbox = () => {
	outboxService.recoverStaleEntries().catch((e) => {
		appLogger.warn(
			`Failed to recover stale outbox entries: ${e instanceof Error ? e.message : String(e)}`
		);
	});
};

const outboxWorker = isTest ? undefined : createOutboxWorker(processOutboxEntry);
const outboxPollTimer = isTest ? undefined : setInterval(drainPendingOutbox, 5_000);
if (!isTest) drainPendingOutbox();

const telemetry = opentelemetry({ serviceName: env.OTEL_SERVICE_NAME, spanProcessors: [] });

export const app = new Elysia({ serve: { hostname: host }, prefix: "/v2" })
	.use(telemetry)
	.use(
		cors({
			origin: corsOriginPatterns,
			methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
			allowedHeaders: ["content-type", "x-locale", "authorization", "accept-language"],
			exposeHeaders: ["x-trace-id", "X-Trace-ID"],
			credentials: true,
		})
	)
	.use(onAfterHandler)
	.use(requestLoggerMiddleware)
	.use(errorHandler)
	.use(openapi())
	.get("/health", () => ({ status: "ok", version: pkg.version }))
	.use(authHandler)
	.use(songHandler)
	.use(engineHandler)
	.use(artistHandler)
	.use(artistRoleHandler)
	.use(singerHandler)
	.use(devHandler)
	.use(crawlerAdminHandler)
	.use(invitationAdminHandler);

if (!isTest) {
	app.listen({ hostname: host, port });
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
	if (shuttingDown) return;
	shuttingDown = true;
	appLogger.info(`Received ${signal}, shutting down gracefully...`);
	if (outboxPollTimer) clearInterval(outboxPollTimer);
	try {
		if (!isTest) await app.stop();
	} catch (e) {
		appLogger.warn("Failed to stop HTTP server cleanly", { error: String(e) });
	}
	// Drain in-flight outbox jobs before closing DB, cache, and queue connections.
	await outboxWorker?.close();
	await Promise.allSettled([
		closeOutboxInfrastructure(),
		catalogCache.close(),
		db.$client.close(),
	]);
	await otelSdk?.shutdown();
	process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

export const VERSION = pkg.version;

export type App = typeof app;

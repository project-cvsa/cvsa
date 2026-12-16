import Elysia, { ElysiaCustomStatusResponse } from "elysia";
import type { Logger } from "pino";
import { env } from "@cvsa/env";
import { pinoLogger } from "@cvsa/logger";
import { ip } from "elysia-ip";
import { formatGinLog, getLogLevelForRequest } from "@common/log";
import { getRequestMeta, initRequestMeta } from "@/common/requestContext";

function resolveHttpStatus(responseValue: unknown, setStatus: number | string | undefined): number {
	if (responseValue instanceof Response) {
		return responseValue.status;
	}
	if (responseValue instanceof ElysiaCustomStatusResponse) {
		return typeof responseValue.code === "number" ? responseValue.code : 200;
	}
	if (typeof setStatus === "number") {
		return setStatus;
	}
	return 200;
}

export function createRequestLoggerMiddleware(logger: Logger<never>) {
	return new Elysia({ name: "requestLoggerMiddleware" })
		.use(ip())
		.onRequest(function setRequestStart({ request }) {
			initRequestMeta(request);
		})
		.onAfterHandle({ as: "global" }, function afterResponseLog(context) {
			const { request, ip: clientIp, responseValue, set } = context;
			const requestPath = new URL(request.url).pathname;
			const status = resolveHttpStatus(responseValue, set.status);
			const userAgent = request.headers.get("user-agent") ?? undefined;
			const meta = getRequestMeta(request);
			const latencyMs = Number((Bun.nanoseconds() / 1_000_000 - meta.startTime).toFixed(3));
			const level = getLogLevelForRequest(status);

			const logData = {
				type: "http_request",
				method: request.method,
				path: requestPath,
				status,
				latencyMs,
				latency: `${latencyMs.toFixed(3)}ms`,
				userAgent,
				ip: clientIp,
				traceId: meta.traceId,
			};

			if (env.NODE_ENV === "production") {
				logger[level](logData, `${request.method} ${requestPath} ${status}`);
			} else {
				logger[level](formatGinLog(logData));
			}
		});
}

export const requestLoggerMiddleware = createRequestLoggerMiddleware(pinoLogger);

import { Elysia, ElysiaCustomStatusResponse } from "elysia";
import { AppError, ErrorCodeEnum, type ErrorCode, type ErrorResponseDto } from "@cvsa/contracts";
import { extractPgErrorCode } from "@cvsa/db";
import { env } from "@cvsa/env";
import { appLogger, pinoLogger } from "@cvsa/logger";
import { getErrorResponse } from "@/common/error";
import { getRequestMeta, initRequestMeta } from "@/common/requestContext";
import { resolveLocaleFromRequest } from "@/middlewares/i18n";
import { ip } from "elysia-ip";
import { formatGinLog, getLogLevelForRequest } from "@common/log";

function toValidErrorCode(rawCode: string, statusCode: number): ErrorCode {
	const parsed = ErrorCodeEnum.safeParse(rawCode);
	if (parsed.success) {
		return parsed.data;
	}
	return statusCode >= 500 ? "INTERNAL_SERVER_ERROR" : "VALIDATION_ERROR";
}

function mapCustomStatusResponse(error: ElysiaCustomStatusResponse<number, unknown>): {
	status: number;
	data: ErrorResponseDto;
	known: boolean;
} {
	const status = typeof error.code === "number" ? error.code : 500;
	const rawMessage = typeof error.response === "string" ? error.response : undefined;

	if (
		typeof error.response === "object" &&
		error.response !== null &&
		"code" in error.response &&
		typeof error.response.code === "string"
	) {
		const parsedCode = ErrorCodeEnum.safeParse(error.response.code);
		if (parsedCode.success) {
			const msg =
				"message" in error.response && typeof error.response.message === "string"
					? error.response.message
					: undefined;
			return {
				status,
				data: {
					code: parsedCode.data,
					message: msg,
				},
				known: status < 500,
			};
		}
	}

	switch (status) {
		case 401:
			return {
				status,
				data: { code: "UNAUTHORIZED", message: rawMessage ?? "error.unauthorized" },
				known: true,
			};
		case 403:
			return {
				status,
				data: { code: "FORBIDDEN", message: rawMessage ?? "error.forbidden" },
				known: true,
			};
		case 404:
			return {
				status,
				data: { code: "NOT_FOUND", message: rawMessage ?? "error.not-found" },
				known: true,
			};
		case 409:
			return {
				status,
				data: { code: "ENTITY_CONFLICT", message: rawMessage ?? "error.validation" },
				known: true,
			};
		case 429:
			return {
				status,
				data: {
					code: "RATE_LIMIT_ERROR",
					message: rawMessage ?? "Request rate limit exceeded",
				},
				known: true,
			};
		case 400:
		case 422:
			return {
				status,
				data: { code: "VALIDATION_ERROR", message: rawMessage ?? "error.validation" },
				known: true,
			};
		default:
			return {
				status,
				data: {
					code: status >= 500 ? "INTERNAL_SERVER_ERROR" : "VALIDATION_ERROR",
					message: rawMessage ?? (status >= 500 ? "error.internal" : "error.validation"),
				},
				known: status < 500,
			};
	}
}

export const errorHandler = new Elysia({ name: "errorHandler" })
	.error({
		AppError,
	})
	.use(ip())
	.onRequest(function setRequestMeta({ request }) {
		initRequestMeta(request);
	})
	.onError(
		{ as: "global" },
		({ code, error, set, request, status: statusFunc, ip: clientIp }) => {
			const meta = getRequestMeta(request);
			const { traceId, startTime } = meta;
			set.headers["X-Trace-ID"] = traceId;

			const locale = resolveLocaleFromRequest(request);

			let status: number;
			let data: ErrorResponseDto;
			let known = true;

			if (AppError.isAppError(error)) {
				status = error.statusCode;
				data = {
					code: toValidErrorCode(error.code, error.statusCode),
					message: error.message,
				};
			} else if (code === "NOT_FOUND") {
				status = 404;
				data = {
					code: "NOT_FOUND",
					message: "error.not-found",
				};
			} else if (code === "VALIDATION") {
				status = 422;
				data = {
					code: "VALIDATION_ERROR",
					message: "error.validation",
				};
			} else if (code === "PARSE") {
				status = 400;
				data = {
					code: "VALIDATION_ERROR",
					message: "error.validation",
				};
			} else if (error instanceof ElysiaCustomStatusResponse) {
				const mapped = mapCustomStatusResponse(error);
				status = mapped.status;
				data = mapped.data;
				known = mapped.known;
			} else {
				const pgCode = extractPgErrorCode(error);
				if (pgCode === "23505") {
					status = 409;
					data = {
						code: "ENTITY_CONFLICT",
						message: "error.validation",
					};
				} else if (pgCode === "23503") {
					status = 400;
					data = {
						code: "VALIDATION_ERROR",
						message: "error.validation",
					};
				} else {
					status = 500;
					data = {
						code: "INTERNAL_SERVER_ERROR",
						message: "error.internal",
					};
					known = false;
				}
			}

			const requestPath = new URL(request.url).pathname;
			const userAgent = request.headers.get("user-agent") ?? undefined;
			const latencyMs = Number((Bun.nanoseconds() / 1_000_000 - startTime).toFixed(3));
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
				traceId,
				error: Bun.inspect(error),
				errorCode: data.code,
			};

			if (!known) {
				appLogger[level](logData.error, {
					code: data.code,
					path: requestPath,
					traceId,
				});
			}
			if (env.NODE_ENV === "production") {
				pinoLogger[level](logData, `${request.method} ${requestPath} ${status}`);
			} else {
				pinoLogger[level](formatGinLog(logData));
			}

			return getErrorResponse(statusFunc, status, locale, data, traceId);
		}
	);

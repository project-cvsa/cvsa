import { getTraceId } from "./trace";

export interface RequestMeta {
	startTime: number;
	traceId: string;
}

const requestMetaMap = new WeakMap<Request, RequestMeta>();

function generateFallbackTraceId(): string {
	return crypto.randomUUID().replaceAll("-", "");
}

/**
 * Initializes per-request timing and trace metadata bound to the `Request` instance.
 * Using a WeakMap avoids Elysia global `.state()` cross-request leakage and lets
 * entries be garbage-collected automatically once the request finishes.
 */
export function initRequestMeta(request: Request): RequestMeta {
	const existing = requestMetaMap.get(request);
	const activeTraceId = getTraceId();
	if (existing) {
		if (activeTraceId) {
			existing.traceId = activeTraceId;
		}
		return existing;
	}
	const meta: RequestMeta = {
		startTime: Bun.nanoseconds() / 1_000_000,
		traceId: activeTraceId ?? generateFallbackTraceId(),
	};
	requestMetaMap.set(request, meta);
	return meta;
}

/** Retrieves per-request metadata, creating it lazily if `onRequest` did not run. */
export function getRequestMeta(request: Request): RequestMeta {
	const existing = requestMetaMap.get(request);
	const activeTraceId = getTraceId();
	if (existing) {
		if (activeTraceId) {
			existing.traceId = activeTraceId;
		}
		return existing;
	}
	return initRequestMeta(request);
}

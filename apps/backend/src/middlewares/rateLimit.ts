import { Elysia } from "elysia";
import { RateLimitError } from "@/common/error";

export interface RateLimitOptions {
	name: string;
	keyPrefix: string;
	max: number;
	windowMs: number;
	skipInTest?: boolean;
	maxTrackedKeys?: number;
}

interface Bucket {
	count: number;
	resetAt: number;
}

const DEFAULT_MAX_TRACKED_KEYS = 10_000;

function isTrustedProxyAddress(address: string): boolean {
	const normalized = address.startsWith("::ffff:") ? address.slice(7) : address;
	return (
		normalized === "127.0.0.1" ||
		normalized === "::1" ||
		normalized.startsWith("10.") ||
		normalized.startsWith("192.168.") ||
		/^172\.(1[6-9]|2\d|3[0-1])\./.test(normalized) ||
		normalized.startsWith("fc") ||
		normalized.startsWith("fd")
	);
}

/**
 * Resolves a spoof-resistant client IP key:
 * - Direct public socket connections use the socket IP directly (ignoring headers).
 * - Connections from a local/private reverse proxy (or unit tests without a socket)
 *   prefer single-value edge headers (`cf-connecting-ip`, `x-real-ip`), then the
 *   rightmost `x-forwarded-for` hop appended by the trusted proxy (never the spoofable
 *   leftmost value), falling back to socket IP / `"local"`.
 */
export function resolveRateLimitClientIp(request: Request, socketIp: string | null): string {
	if (socketIp && !isTrustedProxyAddress(socketIp)) {
		return socketIp;
	}

	const cfIp = request.headers.get("cf-connecting-ip")?.trim();
	if (cfIp) return cfIp;

	const realIp = request.headers.get("x-real-ip")?.trim();
	if (realIp) return realIp;

	const forwardedHeader = request.headers.get("x-forwarded-for");
	if (forwardedHeader) {
		const hops = forwardedHeader
			.split(",")
			.map((hop) => hop.trim())
			.filter((hop) => hop.length > 0);
		const rightmost = hops.at(-1);
		if (rightmost) return rightmost;
	}

	return socketIp ?? "local";
}

export function createRateLimitMiddleware(options: RateLimitOptions) {
	const buckets = new Map<string, Bucket>();
	const skipInTest = options.skipInTest ?? true;
	const maxTrackedKeys = Math.max(1, options.maxTrackedKeys ?? DEFAULT_MAX_TRACKED_KEYS);

	const pruneAndBound = (now: number) => {
		for (const [key, bucket] of buckets) {
			if (bucket.resetAt <= now) {
				buckets.delete(key);
			}
		}
		while (buckets.size >= maxTrackedKeys) {
			const oldestKey = buckets.keys().next().value;
			if (oldestKey === undefined) break;
			buckets.delete(oldestKey);
		}
	};

	return new Elysia({ name: options.name }).onBeforeHandle(
		{ as: "scoped" },
		({ request, server, set }) => {
			if (skipInTest && process.env.NODE_ENV === "test") {
				return;
			}

			const now = Date.now();
			const socketIp = server?.requestIP(request)?.address ?? null;
			const key = `${options.keyPrefix}:${resolveRateLimitClientIp(request, socketIp)}`;
			const existing = buckets.get(key);

			if (!existing || existing.resetAt <= now) {
				if (existing) {
					buckets.delete(key);
				} else if (buckets.size >= maxTrackedKeys) {
					pruneAndBound(now);
				}
				buckets.set(key, {
					count: 1,
					resetAt: now + options.windowMs,
				});
				return;
			}

			if (existing.count >= options.max) {
				const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
				set.headers["Retry-After"] = String(retryAfterSeconds);
				throw new RateLimitError();
			}

			existing.count += 1;
		}
	);
}

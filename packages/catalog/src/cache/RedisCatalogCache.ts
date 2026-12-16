import Redis from "ioredis";
import type { ICatalogCache } from "./CatalogCache";

const DEFAULT_TTL_SECONDS = 86_400;

export interface CatalogCacheLogger {
	warn(message: string, attributes?: Record<string, unknown>): void;
}

export interface RedisCatalogCacheOptions {
	logger?: CatalogCacheLogger;
}

export class RedisCatalogCache implements ICatalogCache {
	private readonly redis: Redis;
	private readonly ownsClient: boolean;
	private logger: CatalogCacheLogger | undefined;
	private connectPromise: Promise<void> | undefined;

	constructor(redisOrUrl?: Redis | string, options?: RedisCatalogCacheOptions) {
		this.logger = options?.logger;
		if (typeof redisOrUrl === "string" || !redisOrUrl) {
			this.ownsClient = true;
			this.redis = new Redis(redisOrUrl ?? "redis://127.0.0.1:6379", {
				lazyConnect: true,
				enableOfflineQueue: false,
				connectTimeout: 2000,
				maxRetriesPerRequest: 1,
				retryStrategy: (times) => Math.min(times * 200, 5000),
			});
			this.redis.on("error", (err: Error) => {
				this.logger?.warn("Catalog Redis cache error", {
					component: "catalog-cache",
					error: err.message,
				});
			});
		} else {
			this.ownsClient = false;
			this.redis = redisOrUrl;
		}
	}

	setLogger(logger: CatalogCacheLogger): void {
		this.logger = logger;
	}

	logWarn(message: string, attributes?: Record<string, unknown>): void {
		this.logger?.warn(message, {
			component: "catalog-cache",
			...attributes,
		});
	}

	/**
	 * Connects lazily on first cache operation so importing `@cvsa/catalog` never
	 * opens a live socket, while awaiting the handshake so `enableOfflineQueue: false`
	 * never drops the initial command.
	 */
	private async ensureConnected(): Promise<void> {
		if (!this.ownsClient || this.redis.status !== "wait") {
			return;
		}
		if (!this.connectPromise) {
			this.connectPromise = this.redis.connect().finally(() => {
				this.connectPromise = undefined;
			});
		}
		await this.connectPromise;
	}

	async get<T>(key: string): Promise<T | null> {
		try {
			await this.ensureConnected();
			const raw = await this.redis.get(key);
			if (!raw) {
				return null;
			}
			const parsed: T = JSON.parse(raw);
			return parsed;
		} catch (err) {
			this.logWarn("Catalog Redis cache get failed", {
				key,
				error: err instanceof Error ? err.message : String(err),
			});
			return null;
		}
	}

	async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
		try {
			await this.ensureConnected();
			const serialized = JSON.stringify(value);
			const ttl =
				typeof ttlSeconds === "number" && Number.isFinite(ttlSeconds) && ttlSeconds > 0
					? Math.floor(ttlSeconds)
					: DEFAULT_TTL_SECONDS;
			await this.redis.set(key, serialized, "EX", ttl);
		} catch (err) {
			this.logWarn("Catalog Redis cache set failed", {
				key,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	async delete(key: string): Promise<void> {
		try {
			await this.ensureConnected();
			await this.redis.del(key);
		} catch (err) {
			this.logWarn("Catalog Redis cache delete failed", {
				key,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	async close(): Promise<void> {
		if (!this.ownsClient || this.redis.status === "wait" || this.redis.status === "end") {
			return;
		}
		try {
			await this.redis.quit();
		} catch {
			this.redis.disconnect();
		}
	}
}

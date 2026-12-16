import { describe, expect, it } from "bun:test";
import { type DatabaseClient, Temporal, toInstant } from "@cvsa/db";
import type { ICatalogCache } from "../../src/cache";
import { SongReader } from "../../src/song/SongReader";
import type { SongDetails } from "../../src/song/songTypes";

describe("SongReader", () => {
	it("returns cached details when present in cache", async () => {
		const cachedDetails: SongDetails = {
			id: 42,
			name: "Cached Song",
			type: "ORIGINAL",
			originalSongId: null,
			language: "zh",
			localizedNames: null,
			duration: 200,
			description: "Cached desc",
			localizedDescriptions: null,
			bilibiliAid: null,
			bilibiliBvid: null,
			vocadbId: null,
			vcpediaId: null,
			moegirlId: null,
			coverUrl: null,
			publishedAt: null,
			createdAt: toInstant(new Date()),
			updatedAt: toInstant(new Date()),
			deletedAt: null,
			singers: [],
			artists: [],
			lyrics: [],
			externalLinks: [],
		};

		const mockCache: ICatalogCache = {
			get: async <T>(_key: string): Promise<T | null> => {
				return cachedDetails as unknown as T;
			},
			set: async () => {},
			delete: async () => {},
		};

		let dbCalled = false;
		const mockDb = {
			query: {
				song: {
					findFirst: async () => {
						dbCalled = true;
						return null;
					},
				},
			},
		};

		const reader = new SongReader(mockDb as unknown as DatabaseClient, mockCache);
		const result = await reader.getDetails(42);

		expect(result).toEqual(cachedDetails);
		expect(dbCalled).toBe(false);
	});

	it("fetches from DB and populates cache on cache miss", async () => {
		let cachedKey = "";
		let cachedVal: unknown = null;

		const mockCache: ICatalogCache = {
			get: async () => null,
			set: async (key, val) => {
				cachedKey = key;
				cachedVal = val;
			},
			delete: async () => {},
		};

		const dbSong = {
			id: 10,
			name: "DB Song",
			type: "ORIGINAL" as const,
			originalSongId: null,
			language: "zh",
			localizedNames: null,
			duration: 180,
			description: "DB desc",
			localizedDescriptions: null,
			bilibiliAid: 123456789n,
			bilibiliBvid: "BV1xx411c7mD",
			vocadbId: null,
			vcpediaId: null,
			moegirlId: null,
			coverUrl: null,
			publishedAt: toInstant("2025-01-01T00:00:00Z"),
			createdAt: toInstant("2025-01-02T00:00:00Z"),
			updatedAt: toInstant("2025-01-03T00:00:00Z"),
			deletedAt: null,
			performances: [
				{
					deletedAt: null,
					singer: {
						id: 1,
						name: "Luo Tianyi",
						avatarUrl: null,
						description: null,
						localizedNames: null,
						localizedDescriptions: null,
						language: "zh",
						createdAt: toInstant("2025-01-02T00:00:00Z"),
						updatedAt: toInstant("2025-01-03T00:00:00Z"),
						deletedAt: null,
					},
					svsEngine: { name: "VOCALOID", deletedAt: null },
					svsEngineVersion: { versionString: "3", deletedAt: null },
				},
				{
					deletedAt: toInstant("2025-02-01T00:00:00Z"),
					singer: {
						id: 99,
						name: "Soft Deleted Perf Singer",
						avatarUrl: null,
						description: null,
						localizedNames: null,
						localizedDescriptions: null,
						language: "zh",
						createdAt: toInstant("2025-01-02T00:00:00Z"),
						updatedAt: toInstant("2025-01-03T00:00:00Z"),
						deletedAt: null,
					},
					svsEngine: null,
					svsEngineVersion: null,
				},
				{
					deletedAt: null,
					singer: {
						id: 100,
						name: "Soft Deleted Singer",
						avatarUrl: null,
						description: null,
						localizedNames: null,
						localizedDescriptions: null,
						language: "zh",
						createdAt: toInstant("2025-01-02T00:00:00Z"),
						updatedAt: toInstant("2025-01-03T00:00:00Z"),
						deletedAt: toInstant("2025-02-01T00:00:00Z"),
					},
					svsEngine: null,
					svsEngineVersion: null,
				},
			],
			creations: [
				{
					deletedAt: null,
					artist: {
						id: 2,
						name: "Producer",
						avatarUrl: null,
						description: null,
						localizedNames: null,
						localizedDescriptions: null,
						userId: null,
						createdAt: toInstant("2025-01-02T00:00:00Z"),
						updatedAt: toInstant("2025-01-03T00:00:00Z"),
						deletedAt: null,
					},
					role: {
						id: 3,
						name: "Composer",
						description: null,
						createdAt: toInstant("2025-01-02T00:00:00Z"),
						updatedAt: toInstant("2025-01-03T00:00:00Z"),
						deletedAt: null,
					},
				},
				{
					deletedAt: null,
					artist: {
						id: 200,
						name: "Deleted Artist",
						avatarUrl: null,
						description: null,
						localizedNames: null,
						localizedDescriptions: null,
						userId: null,
						createdAt: toInstant("2025-01-02T00:00:00Z"),
						updatedAt: toInstant("2025-01-03T00:00:00Z"),
						deletedAt: toInstant("2025-02-01T00:00:00Z"),
					},
					role: {
						id: 3,
						name: "Composer",
						description: null,
						createdAt: toInstant("2025-01-02T00:00:00Z"),
						updatedAt: toInstant("2025-01-03T00:00:00Z"),
						deletedAt: null,
					},
				},
			],
			lyrics: [],
			externalLinks: [],
		};

		const mockDb = {
			query: {
				song: {
					findFirst: async () => dbSong,
				},
			},
		};

		const reader = new SongReader(mockDb as unknown as DatabaseClient, mockCache);
		const result = await reader.getDetails(10);

		expect(result).not.toBeNull();
		expect(result?.name).toBe("DB Song");
		expect(result?.singers).toHaveLength(1);
		expect(result?.singers[0]?.engine).toBe("VOCALOID 3");
		expect(result?.artists).toHaveLength(1);
		expect(result?.artists[0]?.role?.name).toBe("Composer");
		expect(cachedKey).toBe("catalog:song:10:details");

		// Simulate a real Redis JSON round-trip and verify Temporal.Instant and bigint survive intact
		const jsonRoundTripped = JSON.parse(JSON.stringify(cachedVal));
		const roundTripCache: ICatalogCache = {
			get: async <T>() => jsonRoundTripped as T,
			set: async () => {},
			delete: async () => {},
		};
		const cachedReader = new SongReader(
			{
				query: {
					song: {
						findFirst: async () => {
							throw new Error("DB should not be queried on cache hit");
						},
					},
				},
			} as unknown as DatabaseClient,
			roundTripCache
		);
		const hydrated = await cachedReader.getDetails(10);
		expect(hydrated).not.toBeNull();
		expect(hydrated?.createdAt).toBeInstanceOf(Temporal.Instant);
		expect(hydrated?.updatedAt).toBeInstanceOf(Temporal.Instant);
		expect(hydrated?.publishedAt).toBeInstanceOf(Temporal.Instant);
		expect(hydrated?.bilibiliAid).toBe(123456789n);
		expect(hydrated?.singers[0]?.createdAt).toBeInstanceOf(Temporal.Instant);
		expect(hydrated?.artists[0]?.role.createdAt).toBeInstanceOf(Temporal.Instant);
	});

	it("logs and evicts corrupt cache entries before falling back to DB", async () => {
		const deletedKeys: string[] = [];
		const warnings: string[] = [];
		const corruptCache: ICatalogCache = {
			get: async <T>() => ({ id: 10, createdAt: "not-a-valid-instant" }) as unknown as T,
			set: async () => {},
			delete: async (key: string) => {
				deletedKeys.push(key);
			},
			logWarn: (message: string) => {
				warnings.push(message);
			},
		};
		const mockDb = {
			query: {
				song: {
					findFirst: async () => null,
				},
			},
		};

		const reader = new SongReader(mockDb as unknown as DatabaseClient, corruptCache);
		const result = await reader.getDetails(10);

		expect(result).toBeNull();
		expect(deletedKeys).toEqual(["catalog:song:10:details"]);
		expect(warnings).toHaveLength(1);
	});
});

import { describe, expect, test } from "bun:test";
import type { MeiliSearch } from "meilisearch";
import { ISearchService, type LocalizableEntity } from "../src/search/interface";
import { SearchManager, areIndexSettingsEqual } from "../src/search/manager";
import { SongSearchService } from "../src/search/catalog/song";

type RepositoryArg = ConstructorParameters<
	typeof ISearchService<LocalizableEntity, { id: number; name: string }>
>[0];
type ManagerArg = ConstructorParameters<
	typeof ISearchService<LocalizableEntity, { id: number; name: string }>
>[1];
type EmbeddingArg = ConstructorParameters<
	typeof ISearchService<LocalizableEntity, { id: number; name: string }>
>[2];

class TestSearchService extends ISearchService<LocalizableEntity, { id: number; name: string }> {
	protected entityType = "test_entity";

	protected async getDocument(entity: LocalizableEntity, _language: string) {
		return {
			id: entity.id,
			name: entity.name ?? "unnamed",
		};
	}
}

describe("SearchService Unit Tests", () => {
	test("throws error when searchManager is not available during sync", async () => {
		const repo = {
			getDetails: async () => ({ id: 1, name: "test" }),
		};
		const service = new TestSearchService(
			repo as unknown as RepositoryArg,
			undefined,
			undefined as unknown as EmbeddingArg
		);

		await expect(service.sync(1)).rejects.toThrow(
			"Search service not available; skipping sync for test_entity 1"
		);
	});

	test("deletes document from all localized indexes when entity is not found", async () => {
		const repo = {
			getDetails: async () => null,
		};
		const deletedIndexes: string[] = [];
		const deletedIds: number[] = [];
		const fakeAdminIndex = {
			deleteDocument: async (id: number) => {
				deletedIds.push(id);
				return { taskUid: 123 };
			},
		};
		const fakeSearchManager = {
			getLocalizedIndexesOfEntity: async () => ["test_entity_zh", "test_entity_en"],
			getAdminIndex: async (indexName: string) => {
				deletedIndexes.push(indexName);
				return fakeAdminIndex;
			},
			waitForTask: async () => {},
		};

		const service = new TestSearchService(
			repo as unknown as RepositoryArg,
			fakeSearchManager as unknown as ManagerArg,
			undefined as unknown as EmbeddingArg
		);
		await service.sync(42);

		expect(deletedIndexes).toEqual(["test_entity_zh", "test_entity_en"]);
		expect(deletedIds).toEqual([42, 42]);
	});

	test("cleans up stale index if language translation was removed", async () => {
		const repo = {
			getDetails: async () => ({
				id: 50,
				language: "zh",
				localizedNames: {
					zh: "中文名",
				},
			}),
		};
		const deletedIndexes: string[] = [];
		const addedToIndex: string[] = [];
		const fakeAdminIndex = {
			deleteDocument: async (_id: number) => {
				return { taskUid: 101 };
			},
			addDocuments: async (_docs: unknown[]) => {
				return { taskUid: 102 };
			},
		};
		const fakeSearchManager = {
			// Pre-existing indexes include 'en' which was removed from localizedNames
			getLocalizedIndexesOfEntity: async () => ["test_entity_zh", "test_entity_en"],
			ensureIndexSettings: async () => {},
			getAdminIndex: async (indexName: string) => {
				if (indexName === "test_entity_en") {
					deletedIndexes.push(indexName);
				} else {
					addedToIndex.push(indexName);
				}
				return fakeAdminIndex;
			},
			waitForTask: async () => {},
		};

		const service = new TestSearchService(
			repo as unknown as RepositoryArg,
			fakeSearchManager as unknown as ManagerArg,
			undefined as unknown as EmbeddingArg
		);
		await service.sync(50);

		// 'en' index should have deleteDocument called
		expect(deletedIndexes).toEqual(["test_entity_en"]);
		// 'zh' index should have document added
		expect(addedToIndex).toContain("test_entity_zh");
	});

	test("calls ensureIndexSettings before indexing documents into localized index", async () => {
		const repo = {
			getDetails: async () => ({
				id: 51,
				name: "New Locale Entity",
				language: "ja",
			}),
		};
		const ensuredIndexes: string[] = [];
		const fakeAdminIndex = {
			addDocuments: async () => ({ taskUid: 201 }),
		};
		const fakeSearchManager = {
			getLocalizedIndexesOfEntity: async () => [],
			ensureIndexSettings: async (indexUid: string) => {
				ensuredIndexes.push(indexUid);
			},
			getAdminIndex: async () => fakeAdminIndex,
			waitForTask: async () => {},
		};

		const service = new TestSearchService(
			repo as unknown as RepositoryArg,
			fakeSearchManager as unknown as ManagerArg,
			undefined as unknown as EmbeddingArg
		);
		await service.sync(51);

		expect(ensuredIndexes).toEqual(["test_entity_ja"]);
	});

	test("degrades gracefully to lexical search when embedding service fails", async () => {
		const searchCalls: Array<{ query: string; options: Record<string, unknown> }> = [];
		const fakeSearchIndex = {
			search: async (query: string, options: Record<string, unknown>) => {
				searchCalls.push({ query, options });
				return { hits: [{ id: 1, name: "Fallback Hit" }], query };
			},
		};
		const fakeSearchManager = {
			getSearchIndex: async () => fakeSearchIndex,
		};
		const failingEmbedding = {
			embeddings: {
				post: async () => {
					throw new Error("Embedding connection refused");
				},
			},
		};

		const service = new TestSearchService(
			{ getDetails: async () => null } as unknown as RepositoryArg,
			fakeSearchManager as unknown as ManagerArg,
			failingEmbedding as unknown as EmbeddingArg
		);

		const res = await service.search("天依", "zh");
		expect(res.hits).toHaveLength(1);
		expect(searchCalls).toHaveLength(1);
		expect(searchCalls[0]?.options.vector).toBeUndefined();
		expect(searchCalls[0]?.options.hybrid).toBeUndefined();
		expect(searchCalls[0]?.options.showRankingScore).toBe(true);
	});

	test("areIndexSettingsEqual enforces ordered equality for rankingRules and searchableAttributes", () => {
		expect(
			areIndexSettingsEqual(
				{
					searchableAttributes: ["name", "lyrics"],
					rankingRules: ["words", "typo"],
					filterableAttributes: ["type", "tags"],
				},
				{
					searchableAttributes: ["name", "lyrics"],
					rankingRules: ["words", "typo"],
					filterableAttributes: ["tags", "type"],
				}
			)
		).toBe(true);

		expect(
			areIndexSettingsEqual(
				{ rankingRules: ["words", "typo"] },
				{ rankingRules: ["typo", "words"] }
			)
		).toBe(false);

		expect(
			areIndexSettingsEqual(
				{ searchableAttributes: ["name", "lyrics"] },
				{ searchableAttributes: ["lyrics", "name"] }
			)
		).toBe(false);
	});

	test("SongSearchService.sync propagates embedding failures so outbox retries", async () => {
		const fakeAdminIndex = {
			addDocuments: async () => ({ taskUid: 301 }),
		};
		const fakeSearchManager = {
			getLocalizedIndexesOfEntity: async () => [],
			ensureIndexSettings: async () => {},
			getAdminIndex: async () => fakeAdminIndex,
			waitForTask: async () => ({ uid: 301, status: "succeeded" }),
		};
		const failingEmbedding = {
			embeddings: {
				post: async () => {
					throw new Error("Embedding service unavailable");
				},
			},
		};
		const songRepo = {
			getDetails: async () => ({
				id: 99,
				name: "Retry Song",
				language: "zh",
				type: "ORIGINAL" as const,
				createdAt: "2026-01-01T00:00:00Z",
				updatedAt: "2026-01-01T00:00:00Z",
				singers: [],
				artists: [],
				lyrics: [],
				externalLinks: [],
			}),
		};

		const service = new SongSearchService(
			songRepo,
			fakeSearchManager as unknown as ManagerArg,
			failingEmbedding as unknown as EmbeddingArg
		);

		await expect(service.sync(99)).rejects.toThrow("Embedding service unavailable");
	});

	test("SearchManager.ensureIndexSettings deduplicates concurrent calls and rejects failed tasks without caching", async () => {
		let updateCalls = 0;
		let shouldFailTask = true;

		const fakeAdminClient = {
			index: () => ({
				getSettings: async () => ({ rankingRules: ["different"] }),
				updateSettings: async () => {
					updateCalls += 1;
					await Bun.sleep(10);
					return { taskUid: updateCalls };
				},
			}),
			tasks: {
				waitForTask: async (uid: number) => ({
					uid,
					status: shouldFailTask ? "failed" : "succeeded",
					error: shouldFailTask ? { message: "invalid setting" } : null,
				}),
			},
		};

		const manager = await SearchManager.create(
			{} as unknown as MeiliSearch,
			fakeAdminClient as unknown as MeiliSearch
		);

		// Concurrent failing calls share one in-flight attempt and do not cache the failed index
		const [r1, r2] = await Promise.allSettled([
			manager.ensureIndexSettings("song_zh"),
			manager.ensureIndexSettings("song_zh"),
		]);
		expect(r1.status).toBe("rejected");
		expect(r2.status).toBe("rejected");
		expect(updateCalls).toBe(1);

		// Subsequent retry succeeds and caches the index so a third call skips updateSettings
		shouldFailTask = false;
		await manager.ensureIndexSettings("song_zh");
		await manager.ensureIndexSettings("song_zh");
		expect(updateCalls).toBe(2);
	});
});

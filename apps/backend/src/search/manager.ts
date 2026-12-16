import { MeiliSearch, type Settings, type RecordAny, type IndexOptions } from "meilisearch";
import { env } from "@cvsa/env";
import { INDEX_SETTINGS } from "./config";
import { deepEqualUnordered } from "./deepEqualUnordered";
import { appLogger } from "@cvsa/logger";

const ORDERED_SETTING_KEYS: ReadonlySet<string> = new Set(["rankingRules", "searchableAttributes"]);

function deepEqualOrdered(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (Array.isArray(a) && Array.isArray(b)) {
		if (a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) {
			if (!deepEqualOrdered(a[i], b[i])) return false;
		}
		return true;
	}
	if (
		a !== null &&
		b !== null &&
		typeof a === "object" &&
		typeof b === "object" &&
		!Array.isArray(a) &&
		!Array.isArray(b)
	) {
		const entriesA = Object.entries(a);
		const entriesB = Object.entries(b);
		if (entriesA.length !== entriesB.length) return false;
		const mapB = new Map(entriesB);
		for (const [k, v] of entriesA) {
			if (!mapB.has(k) || !deepEqualOrdered(v, mapB.get(k))) return false;
		}
		return true;
	}
	return false;
}

export function areIndexSettingsEqual(expected: Settings, current: Settings): boolean {
	const currentMap = new Map<string, unknown>(Object.entries(current));
	for (const [key, expectedValue] of Object.entries(expected)) {
		const actualValue = currentMap.get(key);
		const matches = ORDERED_SETTING_KEYS.has(key)
			? deepEqualOrdered(expectedValue, actualValue)
			: deepEqualUnordered(expectedValue, actualValue);
		if (!matches) {
			return false;
		}
	}
	return true;
}

function isIndexNotFoundError(error: unknown): boolean {
	let current: unknown = error;
	for (let depth = 0; depth < 3 && current && typeof current === "object"; depth++) {
		if ("code" in current && current.code === "index_not_found") {
			return true;
		}
		current = "cause" in current ? current.cause : undefined;
	}
	return false;
}

function assertTaskSucceeded(
	task: { uid: number; status: string; error?: { message?: string } | null },
	operation: string
): void {
	if (task.status !== "succeeded") {
		throw new Error(
			`MeiliSearch task ${task.uid} (${operation}) failed with status ${task.status}: ${task.error?.message ?? "unknown error"}`
		);
	}
}

export class SearchManager {
	private initPromise: Promise<void> | undefined;
	private readonly configuredIndexes = new Set<string>();
	private readonly pendingIndexSettings = new Map<string, Promise<void>>();

	private constructor(
		private client?: MeiliSearch,
		private adminClient?: MeiliSearch
	) {}

	/**
	 * Creates a new SearchManager instance with separate search and admin clients.
	 * Initializes MeiliSearch clients using API keys retrieved from the master client.
	 * The search client has only search permissions, while the admin client has full permissions.
	 * Returns a SearchManager instance even if initialization fails - methods will retry initialization on each call.
	 * @returns A promise that resolves to a new SearchManager instance
	 */
	public static async create(customClient?: MeiliSearch, customAdminClient?: MeiliSearch) {
		if (customClient && customAdminClient) {
			return new SearchManager(customClient, customAdminClient);
		}

		const manager = new SearchManager(undefined, undefined);
		await manager.initializeClients();
		return manager;
	}

	/**
	 * Attempts to initialize the MeiliSearch clients using a single-flight promise
	 * so concurrent callers do not duplicate key discovery or settings sync.
	 * Safe to call multiple times - will retry if previous initialization failed.
	 */
	private initializeClients(): Promise<void> {
		if (this.initPromise) {
			return this.initPromise;
		}
		if (this.client !== undefined && this.adminClient !== undefined) {
			return Promise.resolve();
		}

		const promise = (async () => {
			try {
				const masterClient = new MeiliSearch({
					host: env.MEILI_API_URL,
					apiKey: env.MEILI_MASTER_KEY,
				});
				const adminKey = await SearchManager.getAdminKey(masterClient);
				const searchKey = await SearchManager.getSearchKey(masterClient);
				const nextSearchClient = new MeiliSearch({
					host: env.MEILI_API_URL,
					apiKey: searchKey,
				});
				const nextAdminClient = new MeiliSearch({
					host: env.MEILI_API_URL,
					apiKey: adminKey,
				});
				await this.syncAllSettingsForClient(nextAdminClient);
				this.client = nextSearchClient;
				this.adminClient = nextAdminClient;
			} catch (e) {
				this.client = undefined;
				this.adminClient = undefined;
				appLogger.warn("Cannot initialize SearchManager clients.");
				appLogger.error(Bun.inspect(e));
			} finally {
				this.initPromise = undefined;
			}
		})();

		this.initPromise = promise;
		return promise;
	}

	private requireAdminClient(): MeiliSearch {
		if (this.client === undefined || this.adminClient === undefined) {
			throw new Error("SearchManager not initialized");
		}
		return this.adminClient;
	}

	private requireSearchClient(): MeiliSearch {
		if (this.client === undefined || this.adminClient === undefined) {
			throw new Error("SearchManager not initialized");
		}
		return this.client;
	}

	private static async getOrCreateKey(
		client: MeiliSearch,
		params: { actions: string[]; indexes: string[]; name: string }
	): Promise<string> {
		const { results: keys } = await client.getKeys({ limit: 1000 });

		const existingKey = keys.find(
			(key) =>
				deepEqualUnordered(key.actions, params.actions) &&
				deepEqualUnordered(key.indexes, params.indexes)
		);

		if (existingKey) {
			return existingKey.key;
		}

		const newKey = await client.createKey({
			...params,
			expiresAt: null,
		});

		return newKey.key;
	}

	private static async getAdminKey(client: MeiliSearch): Promise<string> {
		return SearchManager.getOrCreateKey(client, {
			actions: ["*"],
			indexes: ["*"],
			name: "Admin API Key",
		});
	}

	private static async getSearchKey(client: MeiliSearch): Promise<string> {
		return SearchManager.getOrCreateKey(client, {
			actions: ["search"],
			indexes: ["*"],
			name: "Search API Key",
		});
	}

	/**
	 * Waits for a MeiliSearch task to complete.
	 * @param taskUid - The unique identifier of the task to wait for
	 * @returns A promise that resolves to the completed task
	 */
	public async waitForTask(taskUid: number) {
		await this.initializeClients();
		const adminClient = this.requireAdminClient();
		return await adminClient.tasks.waitForTask(taskUid, {
			timeout: 10000,
			interval: 100,
		});
	}

	/**
	 * Retrieves a specific task by its UID.
	 * @param taskUid - The unique identifier of the task
	 * @returns A promise that resolves to the task details
	 */
	public async getTask(taskUid: number) {
		await this.initializeClients();
		const adminClient = this.requireAdminClient();
		return await adminClient.tasks.getTask(taskUid);
	}

	/**
	 * Returns an admin-index for the specified index name.
	 * Admin index has full permissions including write and delete operations.
	 * @param indexName - The name of the index
	 * @returns The admin MeiliSearch index instance
	 */
	public async getAdminIndex<T extends RecordAny = RecordAny>(indexName: string) {
		await this.initializeClients();
		const adminClient = this.requireAdminClient();
		return adminClient.index<T>(indexName);
	}

	/**
	 * Returns a search-index for the specified index name.
	 * Search index has read-only permissions for search operations only.
	 * @param indexName - The name of the index
	 * @returns The search-only MeiliSearch index instance
	 */
	public async getSearchIndex<T extends RecordAny = RecordAny>(indexName: string) {
		await this.initializeClients();
		const client = this.requireSearchClient();
		return client.index<T>(indexName);
	}

	/**
	 * Lists all indexes in the MeiliSearch instance.
	 * @returns A promise that resolves to the list of all indexes
	 */
	public async listIndexes() {
		await this.initializeClients();
		const adminClient = this.requireAdminClient();
		return adminClient.getIndexes({ limit: 1000 });
	}

	/**
	 * Gets all localized indexes for a given entity name.
	 *
	 * Expects index UIDs in the format `{entityName}_{locale}` (e.g., `artist_zh-CN`).
	 * @param name - The entity name to filter indexes by
	 * @returns A promise that resolves to an array of matching index UIDs
	 */
	public async getLocalizedIndexesOfEntity(name: string) {
		const { results: indexes } = await this.listIndexes();
		const results: string[] = [];
		for (const index of indexes) {
			const [indexName] = index.uid.split("_");
			if (indexName === name) results.push(index.uid);
		}
		return results;
	}

	/**
	 * Lazily ensures a localized index has its configured `INDEX_SETTINGS` applied,
	 * deduplicating concurrent calls per index UID and caching configured UIDs in memory
	 * only after settings tasks succeed.
	 */
	public ensureIndexSettings(indexUid: string): Promise<void> {
		if (this.configuredIndexes.has(indexUid)) {
			return Promise.resolve();
		}
		const pending = this.pendingIndexSettings.get(indexUid);
		if (pending) {
			return pending;
		}

		const taskPromise = (async () => {
			await this.initializeClients();
			const adminClient = this.requireAdminClient();

			const [name, lang] = indexUid.split("_");
			if (!name || !lang || !(name in INDEX_SETTINGS)) {
				this.configuredIndexes.add(indexUid);
				return;
			}

			const settings = INDEX_SETTINGS[name];
			if (!settings) {
				this.configuredIndexes.add(indexUid);
				return;
			}

			const index = adminClient.index(indexUid);
			try {
				const currentSettings = await index.getSettings();
				if (!areIndexSettingsEqual(settings, currentSettings)) {
					const updateTask = await index.updateSettings(settings);
					const finished = await adminClient.tasks.waitForTask(updateTask.taskUid, {
						timeout: 10000,
						interval: 100,
					});
					assertTaskSucceeded(finished, `updateSettings(${indexUid})`);
				}
			} catch (error) {
				if (!isIndexNotFoundError(error)) {
					throw error;
				}
				const createTask = await adminClient.createIndex(indexUid, { primaryKey: "id" });
				const created = await adminClient.tasks.waitForTask(createTask.taskUid, {
					timeout: 10000,
					interval: 100,
				});
				assertTaskSucceeded(created, `createIndex(${indexUid})`);
				const updateTask = await index.updateSettings(settings);
				const updated = await adminClient.tasks.waitForTask(updateTask.taskUid, {
					timeout: 10000,
					interval: 100,
				});
				assertTaskSucceeded(updated, `updateSettings(${indexUid})`);
			}

			this.configuredIndexes.add(indexUid);
		})().finally(() => {
			this.pendingIndexSettings.delete(indexUid);
		});

		this.pendingIndexSettings.set(indexUid, taskPromise);
		return taskPromise;
	}

	private async syncAllSettingsForClient(adminClient: MeiliSearch): Promise<void> {
		const { results: indexes } = await adminClient.getIndexes({ limit: 1000 });
		for (const index of indexes) {
			const uid = index.uid;
			const [name, lang] = uid.split("_");
			if (!name || !lang || !(name in INDEX_SETTINGS)) continue;
			const settings = INDEX_SETTINGS[name];
			if (!settings) continue;
			const currentSettings = await index.getSettings();
			if (!areIndexSettingsEqual(settings, currentSettings)) {
				const updateTask = await index.updateSettings(settings);
				const finished = await adminClient.tasks.waitForTask(updateTask.taskUid, {
					timeout: 10000,
					interval: 100,
				});
				assertTaskSucceeded(finished, `updateSettings(${uid})`);
			}
			this.configuredIndexes.add(uid);
		}
	}

	/**
	 * Synchronizes settings for all existing indexes with the configured INDEX_SETTINGS.
	 * Uses ordered equality for `rankingRules` and `searchableAttributes`, and applies
	 * `updateSettings` directly without a redundant `resetSettings` double-reindex.
	 */
	public async syncAllSettings() {
		if (this.adminClient === undefined) {
			return;
		}
		await this.syncAllSettingsForClient(this.adminClient);
	}

	/**
	 * Deletes all search indexes in the MeiliSearch instance.
	 * This is a destructive operation that removes all indexes and their data.
	 * Safely no-ops if the admin client is not initialized.
	 */
	public async clearAllIndex() {
		if (this.adminClient === undefined) {
			return;
		}

		const { results: indexes } = await this.listIndexes();
		for (const index of indexes) {
			await this.adminClient.deleteIndexIfExists(index.uid);
			appLogger.info(`Deleted search index ${index.uid}`);
		}
		this.configuredIndexes.clear();
	}

	/**
	 * Creates a new search index with the given UID and optional configuration.
	 * Safely no-ops if the admin client is not initialized.
	 * @param uid - The unique identifier for the index
	 * @param options - Optional index configuration (primary key, etc.)
	 * @returns A promise that resolves to the created index task, or undefined if not initialized
	 */
	public async createIndex(uid: string, options?: IndexOptions) {
		if (this.adminClient === undefined) {
			return;
		}
		return this.adminClient.createIndex(uid, options);
	}
}

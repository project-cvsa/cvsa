export interface IRepositoryWithGetDetails<T> {
	getDetails(id: number): Promise<T | null>;
}
import type { SearchManager } from "./manager";
import type { SearchResponse } from "meilisearch";
import type { EmbeddingAppApi } from "@embedding-contract";
import { appLogger } from "@cvsa/logger";
import { unique, keys } from "remeda";

export interface LocalizableEntity {
	id: number;
	name?: string | null;
	language?: string | null;
	description?: string | null;
	localizedNames?: Record<string, string> | null;
	localizedDescriptions?: Record<string, string> | null;
}

export abstract class ISearchService<T extends LocalizableEntity, TIndex extends { id: number }> {
	protected abstract readonly entityType: string;

	constructor(
		protected readonly repository: IRepositoryWithGetDetails<T>,
		protected readonly searchManager: SearchManager | undefined,
		protected readonly embeddingManager: EmbeddingAppApi
	) {}

	protected abstract getDocument(entity: T, language: string): Promise<TIndex>;

	protected getName(entity: T, language: string): string | undefined {
		if (language === entity.language) return entity.name ?? undefined;
		return entity.localizedNames?.[language];
	}

	protected getDescription(entity: T, language: string): string | undefined {
		if (language === entity.language) return entity.description ?? undefined;
		return entity.localizedDescriptions?.[language];
	}

	protected collectLanguages(entity: T): string[] {
		const langs = [
			...keys(entity.localizedNames ?? {}),
			...keys(entity.localizedDescriptions ?? {}),
			entity.language,
		].filter((l): l is string => Boolean(l));
		return unique(langs);
	}

	protected buildVectors(embedding: number[] | undefined): {
		"potion-multilingual-128M": number[] | null;
	} {
		return embedding
			? { "potion-multilingual-128M": embedding }
			: { "potion-multilingual-128M": null };
	}

	/**
	 * Fetches a document embedding during outbox indexing. Propagates errors so the
	 * outbox worker retries instead of permanently indexing documents with null vectors.
	 */
	protected async getEmbedding(text: string): Promise<number[] | undefined> {
		const response = await this.embeddingManager.embeddings.post({
			texts: [text],
		});
		if (response?.error) {
			throw new Error(`Embedding request failed with status ${response.error.status}`);
		}
		const vector = response?.data?.embeddings?.[0];
		return vector && vector.length > 0 ? vector : undefined;
	}

	/**
	 * Fetches a query embedding for search, degrading gracefully to lexical search on failure.
	 */
	protected async tryGetEmbedding(text: string): Promise<number[] | undefined> {
		try {
			return await this.getEmbedding(text);
		} catch (error) {
			appLogger.warn("Embedding request failed; degrading gracefully to lexical search", {
				entityType: this.entityType,
				error: error instanceof Error ? error.message : String(error),
			});
			return undefined;
		}
	}

	public async sync(id: number): Promise<void> {
		if (!this.searchManager) {
			throw new Error(
				`Search service not available; skipping sync for ${this.entityType} ${id}`
			);
		}
		const entity = await this.repository.getDetails(id);

		if (!entity) {
			const indexes = await this.searchManager.getLocalizedIndexesOfEntity(this.entityType);
			for (const indexName of indexes) {
				const adminIndex = await this.searchManager.getAdminIndex(indexName);
				const task = await adminIndex.deleteDocument(id);
				await this.searchManager.waitForTask(task.taskUid);
			}
			return;
		}

		const languages = this.collectLanguages(entity);
		const currentLanguageSet = new Set(languages);
		const existingIndexes = await this.searchManager.getLocalizedIndexesOfEntity(
			this.entityType
		);
		for (const indexName of existingIndexes) {
			const lang = indexName.slice(this.entityType.length + 1);
			if (!currentLanguageSet.has(lang)) {
				const adminIndex = await this.searchManager.getAdminIndex(indexName);
				const task = await adminIndex.deleteDocument(id);
				await this.searchManager.waitForTask(task.taskUid);
			}
		}

		for (const language of languages) {
			const indexUid = `${this.entityType}_${language}`;
			await this.searchManager.ensureIndexSettings(indexUid);
			const index = await this.searchManager.getAdminIndex<TIndex>(indexUid);
			const document = await this.getDocument(entity, language);
			const task = await index.addDocuments([document], {
				primaryKey: "id",
			});
			await this.searchManager.waitForTask(task.taskUid);
		}
	}

	public async search(query: string, language: string = "zh"): Promise<SearchResponse> {
		if (!this.searchManager) {
			throw new Error("Search or embedding service not available");
		}

		const index = await this.searchManager.getSearchIndex(`${this.entityType}_${language}`);
		const vector = await this.tryGetEmbedding(query);

		if (vector) {
			return index.search(query, {
				vector,
				hybrid: {
					embedder: "potion-multilingual-128M",
					semanticRatio: 0.25,
				},
				showRankingScore: true,
			});
		}

		return index.search(query, {
			showRankingScore: true,
		});
	}
}

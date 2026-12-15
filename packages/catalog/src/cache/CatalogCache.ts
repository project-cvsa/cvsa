export interface ICatalogCache {
	get<T>(key: string): Promise<T | null>;
	set<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
	delete(key: string): Promise<void>;
	logWarn?(message: string, attributes?: Record<string, unknown>): void;
	close?(): Promise<void>;
}

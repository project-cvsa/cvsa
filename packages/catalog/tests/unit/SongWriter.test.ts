import { describe, expect, it } from "bun:test";
import { createUserPrincipal } from "@cvsa/authentication";
import { AppError } from "@cvsa/contracts";
import {
	type DatabaseClient,
	type Song,
	type TxClient,
	history,
	outbox,
	toInstant,
} from "@cvsa/db";
import type { ICatalogCache } from "../../src/cache";
import { SongWriter } from "../../src/song/SongWriter";

describe("SongWriter", () => {
	const existingSong: Song = {
		id: 10,
		name: "Original Name",
		type: "ORIGINAL",
		originalSongId: null,
		language: "zh",
		localizedNames: null,
		duration: 180,
		description: "Desc",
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
	};

	function createMockEnv() {
		let historyCreated: unknown = null;
		let outboxCreated: unknown = null;
		let invalidatedKey = "";

		const mockTx = {
			select: () => ({
				from: () => ({
					where: () => ({
						limit: async () => [existingSong],
					}),
				}),
			}),
			update: () => ({
				set: (data: Partial<Song>) => ({
					where: () => ({
						returning: async () => [{ ...existingSong, ...data }],
					}),
				}),
			}),
			insert: (table: unknown) => ({
				values: (args: unknown) => {
					if (table === history) historyCreated = args;
					if (table === outbox) outboxCreated = args;
					const chain = { returning: async () => [{ id: 1 }] };
					return Object.assign(Promise.resolve(chain), chain);
				},
			}),
		};

		const mockDb = {
			transaction: async <T>(cb: (tx: TxClient) => Promise<T>): Promise<T> => {
				return cb(mockTx as unknown as TxClient);
			},
		};

		const mockCache: ICatalogCache = {
			get: async () => null,
			set: async () => {},
			delete: async (key: string) => {
				invalidatedKey = key;
			},
		};

		const writer = new SongWriter(mockDb as unknown as DatabaseClient, mockCache);
		return {
			writer,
			getHistoryCreated: () => historyCreated,
			getOutboxCreated: () => outboxCreated,
			getInvalidatedKey: () => invalidatedKey,
		};
	}

	it("updates song in transaction, writes history and outbox, and invalidates cache", async () => {
		const { writer, getHistoryCreated, getOutboxCreated, getInvalidatedKey } = createMockEnv();
		const actor = createUserPrincipal({
			userId: "user-editor-1",
			roles: ["editor"],
		});

		const result = await writer.update(actor, 10, {
			name: "Updated Name",
		});

		expect(result.name).toBe("Updated Name");
		expect(getHistoryCreated()).toMatchObject({
			userId: "user-editor-1",
			table: "song",
			objectId: 10,
			type: "UPDATE",
		});
		expect(getOutboxCreated()).toMatchObject({
			aggregateType: "song",
			aggregateId: 10,
			eventType: "song.updated",
			status: "PENDING",
		});
		expect(getInvalidatedKey()).toBe("catalog:song:10:details");
	});

	it("prevents standard editor from modifying restricted field publishedAt", async () => {
		const { writer } = createMockEnv();
		const actor = createUserPrincipal({
			userId: "user-editor-2",
			roles: ["editor"],
		});

		let caughtError: AppError | null = null;
		try {
			await writer.update(actor, 10, {
				publishedAt: new Date().toISOString(),
			});
		} catch (err) {
			caughtError = err as AppError;
		}

		expect(caughtError).toBeInstanceOf(AppError);
		expect(caughtError?.statusCode).toBe(403);
		expect(caughtError?.code).toBe("FORBIDDEN");
		expect(caughtError?.meta?.field).toBe("publishedAt");
	});

	it("allows privileged editor to modify restricted field publishedAt", async () => {
		const { writer } = createMockEnv();
		const privilegedActor = createUserPrincipal({
			userId: "user-editor-priv",
			roles: ["editor"],
			permissions: ["catalog:privileged_fields"],
		});

		const result = await writer.update(privilegedActor, 10, {
			name: "Updated Name Privileged",
			publishedAt: new Date().toISOString(),
		});

		expect(result.name).toBe("Updated Name Privileged");
		expect(result.publishedAt).toBeDefined();
	});

	it("allows admin to modify any field including publishedAt and type", async () => {
		const { writer } = createMockEnv();
		const admin = createUserPrincipal({
			userId: "user-admin",
			roles: ["admin"],
		});

		const result = await writer.update(admin, 10, {
			type: "COVER",
			publishedAt: new Date().toISOString(),
		});

		expect(result.type).toBe("COVER");
		expect(result.publishedAt).toBeDefined();
	});

	it("returns existing song as a no-op on empty update without writing history, outbox, or invalidating cache", async () => {
		const { writer, getHistoryCreated, getOutboxCreated, getInvalidatedKey } = createMockEnv();
		const editor = createUserPrincipal({
			userId: "user-editor-noop",
			roles: ["editor"],
		});

		const result = await writer.update(editor, 10, {});
		expect(result).toEqual(existingSong);
		expect(getHistoryCreated()).toBeNull();
		expect(getOutboxCreated()).toBeNull();
		expect(getInvalidatedKey()).toBe("");
	});

	it("preserves explicit null to clear nullable fields while omitting undefined", async () => {
		const { writer, getOutboxCreated } = createMockEnv();
		const admin = createUserPrincipal({
			userId: "user-admin-clear",
			roles: ["admin"],
		});

		const result = await writer.update(admin, 10, {
			description: null,
			publishedAt: null,
			name: undefined,
		});

		expect(result.description).toBeNull();
		expect(result.publishedAt).toBeNull();
		expect(result.name).toBe("Original Name");
		expect(getOutboxCreated()).toMatchObject({
			payload: { id: 10, updatedFields: ["description", "publishedAt"] },
		});
	});
});

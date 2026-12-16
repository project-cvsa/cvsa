import {
	type DatabaseClient,
	type Singer,
	type TxClient,
	history,
	singer,
	Temporal,
	toJson,
} from "@cvsa/db";
import { and, eq, isNull } from "drizzle-orm";
import type { Principal } from "@cvsa/authentication";
import { AppError } from "@cvsa/contracts";
import type { ICatalogCache } from "../cache";
import { recordOutboxEvent } from "../outbox";
import { withPgErrorMapping } from "../pgErrors";
import {
	assertCanCreateSinger,
	assertCanDeleteSinger,
	assertCanUpdateSinger,
} from "./singerPolicy";
import type { CreateSingerInput, SingerId, UpdateSingerInput } from "./singerTypes";

export class SingerWriter {
	constructor(
		private readonly db: DatabaseClient,
		private readonly cache?: ICatalogCache
	) {}

	async create(actor: Principal, input: CreateSingerInput): Promise<Singer> {
		return withPgErrorMapping(() =>
			this.db.transaction((tx) => this.createInTransaction(tx, actor, input))
		);
	}

	async update(actor: Principal, id: SingerId, input: UpdateSingerInput): Promise<Singer> {
		const { record, changed } = await withPgErrorMapping(() =>
			this.db.transaction((tx) => this.updateInTransaction(tx, actor, id, input))
		);
		if (changed) {
			await this.invalidateCache(id);
		}
		return record;
	}

	async delete(actor: Principal, id: SingerId): Promise<void> {
		await withPgErrorMapping(() =>
			this.db.transaction((tx) => this.deleteInTransaction(tx, actor, id))
		);
		await this.invalidateCache(id);
	}

	private async createInTransaction(
		tx: TxClient,
		actor: Principal,
		input: CreateSingerInput
	): Promise<Singer> {
		assertCanCreateSinger(actor);

		const [created] = await tx
			.insert(singer)
			.values({
				name: input.name,
				avatarUrl: input.avatarUrl,
				language: input.language ?? "zh",
				localizedNames: input.localizedNames ? toJson(input.localizedNames) : undefined,
				description: input.description,
				localizedDescriptions: input.localizedDescriptions
					? toJson(input.localizedDescriptions)
					: undefined,
			})
			.returning();
		if (!created) throw new Error("Failed to insert singer");

		await tx.insert(history).values({
			userId: actor.auditUserId,
			table: "singer",
			objectId: created.id,
			type: "CREATE",
			new: toJson(created),
		});

		await recordOutboxEvent(tx, {
			aggregateType: "singer",
			aggregateId: created.id,
			eventType: "singer.created",
			payload: toJson(created),
		});

		return created;
	}

	private async updateInTransaction(
		tx: TxClient,
		actor: Principal,
		id: SingerId,
		input: UpdateSingerInput
	): Promise<{ record: Singer; changed: boolean }> {
		assertCanUpdateSinger(actor);

		const [existing] = await tx
			.select()
			.from(singer)
			.where(and(eq(singer.id, id), isNull(singer.deletedAt)))
			.limit(1);
		if (!existing) {
			throw new AppError("error.singer.notfound", "NOT_FOUND", 404);
		}

		const updateData: {
			name?: string | null;
			avatarUrl?: string | null;
			language?: string;
			localizedNames?: ReturnType<typeof toJson> | null;
			description?: string | null;
			localizedDescriptions?: ReturnType<typeof toJson> | null;
		} = {};
		if (input.name !== undefined) updateData.name = input.name;
		if (input.avatarUrl !== undefined) updateData.avatarUrl = input.avatarUrl;
		if (input.language !== undefined) updateData.language = input.language;
		if (input.localizedNames !== undefined) {
			updateData.localizedNames =
				input.localizedNames === null ? null : toJson(input.localizedNames);
		}
		if (input.description !== undefined) updateData.description = input.description;
		if (input.localizedDescriptions !== undefined) {
			updateData.localizedDescriptions =
				input.localizedDescriptions === null ? null : toJson(input.localizedDescriptions);
		}

		if (Object.keys(updateData).length === 0) {
			return { record: existing, changed: false };
		}

		const [updated] = await tx
			.update(singer)
			.set(updateData)
			.where(eq(singer.id, id))
			.returning();

		if (!updated) {
			throw new AppError("error.singer.notfound", "NOT_FOUND", 404);
		}

		await tx.insert(history).values({
			userId: actor.auditUserId,
			table: "singer",
			objectId: id,
			type: "UPDATE",
			old: toJson(existing),
			new: toJson(updated),
		});

		await recordOutboxEvent(tx, {
			aggregateType: "singer",
			aggregateId: id,
			eventType: "singer.updated",
			payload: toJson(updated),
		});

		return { record: updated, changed: true };
	}

	private async deleteInTransaction(tx: TxClient, actor: Principal, id: SingerId): Promise<void> {
		assertCanDeleteSinger(actor);

		const [existing] = await tx
			.select()
			.from(singer)
			.where(and(eq(singer.id, id), isNull(singer.deletedAt)))
			.limit(1);
		if (!existing) {
			throw new AppError("error.singer.notfound", "NOT_FOUND", 404);
		}

		await tx.update(singer).set({ deletedAt: Temporal.Now.instant() }).where(eq(singer.id, id));

		await tx.insert(history).values({
			userId: actor.auditUserId,
			table: "singer",
			objectId: id,
			type: "DELETE",
			old: toJson(existing),
		});

		await recordOutboxEvent(tx, {
			aggregateType: "singer",
			aggregateId: id,
			eventType: "singer.deleted",
			payload: { id },
		});
	}

	private async invalidateCache(id: SingerId): Promise<void> {
		if (this.cache) {
			await this.cache.delete(`catalog:singer:details:${id}`);
		}
	}
}

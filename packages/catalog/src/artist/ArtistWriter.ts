import {
	type Artist,
	type DatabaseClient,
	type TxClient,
	artist,
	history,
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
	assertCanCreateArtist,
	assertCanDeleteArtist,
	assertCanUpdateArtist,
} from "./artistPolicy";
import type { ArtistId, CreateArtistInput, UpdateArtistInput } from "./artistTypes";

export class ArtistWriter {
	constructor(
		private readonly db: DatabaseClient,
		private readonly cache?: ICatalogCache
	) {}

	async create(actor: Principal, input: CreateArtistInput): Promise<Artist> {
		return withPgErrorMapping(() =>
			this.db.transaction((tx) => this.createInTransaction(tx, actor, input))
		);
	}

	async update(actor: Principal, id: ArtistId, input: UpdateArtistInput): Promise<Artist> {
		const { record, changed } = await withPgErrorMapping(() =>
			this.db.transaction((tx) => this.updateInTransaction(tx, actor, id, input))
		);
		if (changed) {
			await this.invalidateCache(id);
		}
		return record;
	}

	async delete(actor: Principal, id: ArtistId): Promise<void> {
		await withPgErrorMapping(() =>
			this.db.transaction((tx) => this.deleteInTransaction(tx, actor, id))
		);
		await this.invalidateCache(id);
	}

	private async createInTransaction(
		tx: TxClient,
		actor: Principal,
		input: CreateArtistInput
	): Promise<Artist> {
		assertCanCreateArtist(actor);

		const [created] = await tx
			.insert(artist)
			.values({
				name: input.name,
				localizedNames: input.localizedNames ? toJson(input.localizedNames) : undefined,
				language: input.language ?? "zh",
				aliases: input.aliases ?? [],
				description: input.description,
				localizedDescriptions: input.localizedDescriptions
					? toJson(input.localizedDescriptions)
					: undefined,
				userId: input.userId,
			})
			.returning();
		if (!created) throw new Error("Failed to insert artist");

		await tx.insert(history).values({
			userId: actor.auditUserId,
			table: "artist",
			objectId: created.id,
			type: "CREATE",
			new: toJson(created),
		});

		await recordOutboxEvent(tx, {
			aggregateType: "artist",
			aggregateId: created.id,
			eventType: "artist.created",
			payload: toJson(created),
		});

		return created;
	}

	private async updateInTransaction(
		tx: TxClient,
		actor: Principal,
		id: ArtistId,
		input: UpdateArtistInput
	): Promise<{ record: Artist; changed: boolean }> {
		assertCanUpdateArtist(actor);

		const [existing] = await tx
			.select()
			.from(artist)
			.where(and(eq(artist.id, id), isNull(artist.deletedAt)))
			.limit(1);
		if (!existing) {
			throw new AppError("error.artist.notfound", "NOT_FOUND", 404);
		}

		const updateData: {
			name?: string | null;
			localizedNames?: ReturnType<typeof toJson> | null;
			language?: string;
			aliases?: string[];
			description?: string | null;
			localizedDescriptions?: ReturnType<typeof toJson> | null;
			userId?: string | null;
		} = {};
		if (input.name !== undefined) updateData.name = input.name;
		if (input.localizedNames !== undefined) {
			updateData.localizedNames =
				input.localizedNames === null ? null : toJson(input.localizedNames);
		}
		if (input.language !== undefined) updateData.language = input.language;
		if (input.aliases !== undefined) updateData.aliases = input.aliases;
		if (input.description !== undefined) updateData.description = input.description;
		if (input.localizedDescriptions !== undefined) {
			updateData.localizedDescriptions =
				input.localizedDescriptions === null ? null : toJson(input.localizedDescriptions);
		}
		if (input.userId !== undefined) updateData.userId = input.userId;

		if (Object.keys(updateData).length === 0) {
			return { record: existing, changed: false };
		}

		const [updated] = await tx
			.update(artist)
			.set(updateData)
			.where(eq(artist.id, id))
			.returning();

		if (!updated) {
			throw new AppError("error.artist.notfound", "NOT_FOUND", 404);
		}

		await tx.insert(history).values({
			userId: actor.auditUserId,
			table: "artist",
			objectId: id,
			type: "UPDATE",
			old: toJson(existing),
			new: toJson(updated),
		});

		await recordOutboxEvent(tx, {
			aggregateType: "artist",
			aggregateId: id,
			eventType: "artist.updated",
			payload: toJson(updated),
		});

		return { record: updated, changed: true };
	}

	private async deleteInTransaction(tx: TxClient, actor: Principal, id: ArtistId): Promise<void> {
		assertCanDeleteArtist(actor);

		const [existing] = await tx
			.select()
			.from(artist)
			.where(and(eq(artist.id, id), isNull(artist.deletedAt)))
			.limit(1);
		if (!existing) {
			throw new AppError("error.artist.notfound", "NOT_FOUND", 404);
		}

		await tx.update(artist).set({ deletedAt: Temporal.Now.instant() }).where(eq(artist.id, id));

		await tx.insert(history).values({
			userId: actor.auditUserId,
			table: "artist",
			objectId: id,
			type: "DELETE",
			old: toJson(existing),
		});

		await recordOutboxEvent(tx, {
			aggregateType: "artist",
			aggregateId: id,
			eventType: "artist.deleted",
			payload: { id },
		});
	}

	private async invalidateCache(id: ArtistId): Promise<void> {
		if (this.cache) {
			await this.cache.delete(`catalog:artist:details:${id}`);
		}
	}
}

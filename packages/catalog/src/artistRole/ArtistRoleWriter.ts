import {
	type ArtistRole,
	type DatabaseClient,
	type TxClient,
	artistRole,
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
	assertCanCreateArtistRole,
	assertCanDeleteArtistRole,
	assertCanUpdateArtistRole,
} from "./artistRolePolicy";
import type { ArtistRoleId, CreateArtistRoleInput, UpdateArtistRoleInput } from "./artistRoleTypes";

export class ArtistRoleWriter {
	constructor(
		private readonly db: DatabaseClient,
		private readonly cache?: ICatalogCache
	) {}

	async create(actor: Principal, input: CreateArtistRoleInput): Promise<ArtistRole> {
		return withPgErrorMapping(() =>
			this.db.transaction((tx) => this.createInTransaction(tx, actor, input))
		);
	}

	async update(
		actor: Principal,
		id: ArtistRoleId,
		input: UpdateArtistRoleInput
	): Promise<ArtistRole> {
		const { record, changed } = await withPgErrorMapping(() =>
			this.db.transaction((tx) => this.updateInTransaction(tx, actor, id, input))
		);
		if (changed) {
			await this.invalidateCache(id);
		}
		return record;
	}

	async delete(actor: Principal, id: ArtistRoleId): Promise<void> {
		await withPgErrorMapping(() =>
			this.db.transaction((tx) => this.deleteInTransaction(tx, actor, id))
		);
		await this.invalidateCache(id);
	}

	private async createInTransaction(
		tx: TxClient,
		actor: Principal,
		input: CreateArtistRoleInput
	): Promise<ArtistRole> {
		assertCanCreateArtistRole(actor);

		const [created] = await tx
			.insert(artistRole)
			.values({
				name: input.name,
				language: input.language ?? "zh",
				localizedNames: input.localizedNames ? toJson(input.localizedNames) : undefined,
			})
			.returning();
		if (!created) throw new Error("Failed to insert artist role");

		await tx.insert(history).values({
			userId: actor.auditUserId,
			table: "artist_role",
			objectId: created.id,
			type: "CREATE",
			new: toJson(created),
		});

		await recordOutboxEvent(tx, {
			aggregateType: "artistRole",
			aggregateId: created.id,
			eventType: "artistRole.created",
			payload: toJson(created),
		});

		return created;
	}

	private async updateInTransaction(
		tx: TxClient,
		actor: Principal,
		id: ArtistRoleId,
		input: UpdateArtistRoleInput
	): Promise<{ record: ArtistRole; changed: boolean }> {
		assertCanUpdateArtistRole(actor);

		const [existing] = await tx
			.select()
			.from(artistRole)
			.where(and(eq(artistRole.id, id), isNull(artistRole.deletedAt)))
			.limit(1);
		if (!existing) {
			throw new AppError("error.artistRole.notfound", "NOT_FOUND", 404);
		}

		const updateData: {
			name?: string;
			language?: string;
			localizedNames?: ReturnType<typeof toJson> | null;
		} = {};
		if (input.name !== undefined) updateData.name = input.name;
		if (input.language !== undefined) updateData.language = input.language;
		if (input.localizedNames !== undefined) {
			updateData.localizedNames =
				input.localizedNames === null ? null : toJson(input.localizedNames);
		}

		if (Object.keys(updateData).length === 0) {
			return { record: existing, changed: false };
		}

		const [updated] = await tx
			.update(artistRole)
			.set(updateData)
			.where(eq(artistRole.id, id))
			.returning();

		if (!updated) {
			throw new AppError("error.artistRole.notfound", "NOT_FOUND", 404);
		}

		await tx.insert(history).values({
			userId: actor.auditUserId,
			table: "artist_role",
			objectId: id,
			type: "UPDATE",
			old: toJson(existing),
			new: toJson(updated),
		});

		await recordOutboxEvent(tx, {
			aggregateType: "artistRole",
			aggregateId: id,
			eventType: "artistRole.updated",
			payload: toJson(updated),
		});

		return { record: updated, changed: true };
	}

	private async deleteInTransaction(
		tx: TxClient,
		actor: Principal,
		id: ArtistRoleId
	): Promise<void> {
		assertCanDeleteArtistRole(actor);

		const [existing] = await tx
			.select()
			.from(artistRole)
			.where(and(eq(artistRole.id, id), isNull(artistRole.deletedAt)))
			.limit(1);
		if (!existing) {
			throw new AppError("error.artistRole.notfound", "NOT_FOUND", 404);
		}

		await tx
			.update(artistRole)
			.set({ deletedAt: Temporal.Now.instant() })
			.where(eq(artistRole.id, id));

		await tx.insert(history).values({
			userId: actor.auditUserId,
			table: "artist_role",
			objectId: id,
			type: "DELETE",
			old: toJson(existing),
		});

		await recordOutboxEvent(tx, {
			aggregateType: "artistRole",
			aggregateId: id,
			eventType: "artistRole.deleted",
			payload: { id },
		});
	}

	private async invalidateCache(id: ArtistRoleId): Promise<void> {
		if (this.cache) {
			await this.cache.delete(`catalog:artistRole:details:${id}`);
		}
	}
}

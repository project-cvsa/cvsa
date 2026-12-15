import { type JsonValue, type Outbox, type OutboxStatus, type TxClient, outbox } from "@cvsa/db";

/** Canonical aggregate types indexed in search and dispatched by the outbox worker. */
export const OUTBOX_AGGREGATE_TYPES = ["song", "artist", "singer", "artistRole"] as const;

export type OutboxAggregateType = (typeof OUTBOX_AGGREGATE_TYPES)[number];

/** All catalog aggregate types recorded in `meta.outbox` (including unindexed aggregates). */
export type CatalogOutboxAggregateType = OutboxAggregateType | "engine";

const OUTBOX_AGGREGATE_TYPE_SET: ReadonlySet<string> = new Set(OUTBOX_AGGREGATE_TYPES);

export function isOutboxAggregateType(value: string): value is OutboxAggregateType {
	return OUTBOX_AGGREGATE_TYPE_SET.has(value);
}

export interface RecordOutboxEventParams {
	aggregateType: CatalogOutboxAggregateType;
	aggregateId: number;
	eventType: string;
	payload?: JsonValue;
}

/** Append one catalog domain event to the transactional outbox. */
export async function recordOutboxEvent(
	tx: TxClient,
	params: RecordOutboxEventParams
): Promise<Outbox> {
	const status: OutboxStatus = "PENDING";
	const [row] = await tx
		.insert(outbox)
		.values({
			aggregateType: params.aggregateType,
			aggregateId: params.aggregateId,
			eventType: params.eventType,
			payload: params.payload ?? null,
			status,
		})
		.returning();
	if (!row) throw new Error("Failed to append outbox event");
	return row;
}

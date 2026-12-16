import {
	EmbeddingErrorSchema,
	EmbeddingRequestSchema,
	EmbeddingResponseSchema,
} from "@cvsa/contracts";
import { Elysia } from "elysia";

export interface EmbeddingProvider {
	getEmbedding(texts: string[]): Promise<number[][]>;
}

export function createEmbeddingApp(manager: EmbeddingProvider | undefined) {
	return new Elysia()
		.get("/health", ({ status }) => {
			if (!manager) {
				return status(503, { status: "degraded" });
			}
			return status(200, { status: "ok" });
		})
		.post(
			"/embeddings",
			async ({ body, status }) => {
				const { texts } = body;
				const embeddings = await manager?.getEmbedding(texts);
				if (!embeddings) {
					return status(500, { message: "cannot generate embedding" });
				}
				return status(200, {
					embeddings,
				});
			},
			{
				body: EmbeddingRequestSchema,
				response: { 200: EmbeddingResponseSchema, 500: EmbeddingErrorSchema },
			}
		);
}

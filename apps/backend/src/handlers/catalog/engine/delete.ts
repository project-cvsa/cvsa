import { Elysia } from "elysia";
import { z } from "zod";
import { ErrorResponseSchema } from "@cvsa/contracts";
import { engineWriter } from "@cvsa/catalog";
import { createUserPrincipal } from "@cvsa/authentication";
import { authMiddleware } from "@/middlewares";
import { traceTask } from "@/common/trace";

export const engineDeleteHandler = new Elysia({ name: "engineDeleteHandler" })
	.use(authMiddleware)
	.delete(
		"/engine/:id",
		async ({ params, set, user, roleName, permissions }) => {
			const actor = createUserPrincipal({
				userId: user.id,
				roles: roleName ? [roleName] : [],
				permissions,
			});
			await traceTask("engineWriter.delete", async () => {
				await engineWriter.delete(actor, params.id);
			});
			set.status = 204;
			return null;
		},
		{
			params: z.object({
				id: z.coerce.number().int().positive(),
			}),
			detail: {
				summary: "Delete Engine",
				description:
					"Soft delete an SVS engine from the catalog. Requires authentication. The engine record is marked as deleted but retained in the database for data integrity.",
			},
			response: {
				204: z.null(),
				400: ErrorResponseSchema,
				401: ErrorResponseSchema,
				404: ErrorResponseSchema,
			},
		}
	);

import { AppError } from "@cvsa/contracts";
import { extractPgErrorCode } from "@cvsa/db";

export { extractPgErrorCode };

export async function withPgErrorMapping<T>(fn: () => Promise<T>): Promise<T> {
	try {
		return await fn();
	} catch (error) {
		if (AppError.isAppError(error)) {
			throw error;
		}
		const pgCode = extractPgErrorCode(error);
		if (pgCode === "23505") {
			throw new AppError("error.validation", "ENTITY_CONFLICT", 409);
		}
		if (pgCode === "23503") {
			throw new AppError("error.validation", "VALIDATION_ERROR", 400);
		}
		throw error;
	}
}

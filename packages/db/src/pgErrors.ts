const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

/**
 * Extracts a 5-character PostgreSQL SQLSTATE code (e.g. `23505`, `23503`) from a
 * Drizzle / Bun SQL / node-postgres error or its nested `.cause` chain.
 */
export function extractPgErrorCode(error: unknown): string | undefined {
	let current: unknown = error;
	for (let depth = 0; depth < 4 && current && typeof current === "object"; depth++) {
		if (
			"errno" in current &&
			typeof current.errno === "string" &&
			SQLSTATE_PATTERN.test(current.errno)
		) {
			return current.errno;
		}
		if (
			"code" in current &&
			typeof current.code === "string" &&
			SQLSTATE_PATTERN.test(current.code)
		) {
			return current.code;
		}
		current = "cause" in current ? current.cause : undefined;
	}
	return undefined;
}

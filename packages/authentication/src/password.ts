let dummyHashPromise: Promise<string> | undefined;

function getDummyPasswordHash(): Promise<string> {
	if (!dummyHashPromise) {
		dummyHashPromise = hashPassword("cvsa-dummy-timing-guard-password");
	}
	return dummyHashPromise;
}

export async function hashPassword(password: string): Promise<string> {
	return Bun.password.hash(password, { algorithm: "argon2id" });
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
	try {
		return await Bun.password.verify(password, hash);
	} catch {
		return false;
	}
}

/**
 * Performs an Argon2id verification against a dummy hash so unknown-user
 * login attempts spend comparable CPU time to real password checks.
 */
export async function verifyDummyPassword(password: string): Promise<void> {
	const dummyHash = await getDummyPasswordHash();
	await verifyPassword(password, dummyHash);
}

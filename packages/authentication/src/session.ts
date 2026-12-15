import {
	type Session,
	type User,
	db,
	permission,
	role,
	rolePermission,
	session,
	toInstant,
	user,
} from "@cvsa/db";
import { and, eq, isNull } from "drizzle-orm";
import { getRandomId } from "./randomId";
import { generateSessionToken } from "./token";
import { parseTokenFromHeaders, SESSION_MAX_AGE_SECONDS } from "./cookies";

export interface SessionWithUser {
	session: Session;
	user: User;
	roleName: string | null;
	permissions: readonly string[];
}

export async function createSession(
	userId: string,
	options?: { ipAddress?: string | null; userAgent?: string | null }
): Promise<Session> {
	const id = getRandomId(12);
	const token = generateSessionToken();
	const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);

	const [created] = await db
		.insert(session)
		.values({
			id,
			token,
			userId,
			ipAddress: options?.ipAddress ?? null,
			userAgent: options?.userAgent ?? null,
			expiresAt: toInstant(expiresAt),
		})
		.returning();
	if (!created) throw new Error("Failed to create session");
	return created;
}

export async function getSessionByToken(token: string): Promise<SessionWithUser | null> {
	const rows = await db
		.select({
			session,
			user,
			roleName: role.name,
			permissionAction: permission.action,
		})
		.from(session)
		.innerJoin(user, eq(session.userId, user.id))
		.leftJoin(role, and(eq(user.roleId, role.id), isNull(role.deletedAt)))
		.leftJoin(rolePermission, eq(role.id, rolePermission.roleId))
		.leftJoin(
			permission,
			and(eq(rolePermission.permissionId, permission.id), isNull(permission.deletedAt))
		)
		.where(eq(session.token, token));

	const first = rows[0];
	if (!first) {
		return null;
	}

	const now = Date.now();
	const expiresEpoch = first.session.expiresAt.epochMilliseconds;
	if (expiresEpoch <= now) {
		await db.delete(session).where(eq(session.token, token));
		return null;
	}

	const permissions = [
		...new Set(
			rows
				.map((row) => row.permissionAction)
				.filter(
					(action): action is string => typeof action === "string" && action.length > 0
				)
		),
	];

	return {
		session: first.session,
		user: first.user,
		roleName: first.roleName ?? null,
		permissions,
	};
}

export async function deleteSessionByToken(token: string): Promise<void> {
	await db.delete(session).where(eq(session.token, token));
}

export async function resolveAuthFromHeaders(
	headers: Headers | Record<string, string | undefined>
): Promise<SessionWithUser | null> {
	const token = parseTokenFromHeaders(headers);
	if (!token) {
		return null;
	}
	return getSessionByToken(token);
}

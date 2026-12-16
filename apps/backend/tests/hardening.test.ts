import { describe, expect, test } from "bun:test";
import { Elysia, ElysiaCustomStatusResponse } from "elysia";
import { treaty } from "@elysiajs/eden";
import { cors } from "@elysiajs/cors";
import { app } from "@/index";
import { errorHandler } from "@/errorHandler";
import { onAfterHandler } from "@/onAfterHandle";
import { createLoginHandler } from "@/handlers/auth/login";
import { createSignupHandler } from "@/handlers/auth/signup";
import { createRateLimitMiddleware, resolveRateLimitClientIp } from "@/middlewares/rateLimit";
import {
	artist as artistTable,
	artistRole as artistRoleTable,
	creation as creationTable,
	db,
	outbox as outboxTable,
	performance as performanceTable,
	permission as permissionTable,
	role as roleTable,
	rolePermission as rolePermissionTable,
	singer as singerTable,
	song as songTable,
	toInstant,
	user as userTable,
} from "@cvsa/db";
import { createSession, ensureEditorRole } from "@cvsa/authentication";
import { and, desc, eq } from "drizzle-orm";

const api = treaty(app);
const rand = () => Math.random().toString(36).slice(2, 8);

async function createAuthToken() {
	const signup = await api.v2.user.post({
		username: `harden_${rand()}`,
		password: "password123",
	});
	const token = signup.data?.data.token;
	if (!token) throw new Error("Failed to create test auth token");
	return token;
}

describe("Backend Hardening E2E & Behavioral Tests", () => {
	describe("Per-request state isolation & error handling", () => {
		test("isolates locale, status, and X-Trace-ID across concurrent failing requests", async () => {
			const testApp = new Elysia()
				.use(errorHandler)
				.get("/fail-401", async () => {
					await Bun.sleep(10);
					throw new ElysiaCustomStatusResponse(401, "error.unauthorized");
				})
				.get("/fail-403", async () => {
					await Bun.sleep(5);
					throw new ElysiaCustomStatusResponse(403, "error.forbidden");
				})
				.get("/fail-429", () => {
					throw new ElysiaCustomStatusResponse(429, "Too many requests");
				});

			const requests = Array.from({ length: 20 }, (_, i) => {
				const isZh = i % 2 === 0;
				const path = i % 3 === 0 ? "/fail-401" : i % 3 === 1 ? "/fail-403" : "/fail-429";
				return testApp
					.handle(
						new Request(`http://localhost${path}`, {
							headers: { "x-locale": isZh ? "zh-CN" : "en-US" },
						})
					)
					.then(async (res) => ({
						index: i,
						isZh,
						path,
						status: res.status,
						traceHeader: res.headers.get("X-Trace-ID"),
						body: (await res.json()) as {
							code: string;
							message?: string;
							traceId?: string;
						},
					}));
			});

			const results = await Promise.all(requests);
			const traceIds = new Set<string>();

			for (const r of results) {
				expect(r.traceHeader).toBeTruthy();
				expect(r.body.traceId).toBe(r.traceHeader ?? undefined);
				if (r.traceHeader) traceIds.add(r.traceHeader);

				if (r.path === "/fail-401") {
					expect(r.status).toBe(401);
					expect(r.body.code).toBe("UNAUTHORIZED");
					expect(r.body.message).toBe(r.isZh ? "未登录" : "Unauthorized");
				} else if (r.path === "/fail-403") {
					expect(r.status).toBe(403);
					expect(r.body.code).toBe("FORBIDDEN");
					expect(r.body.message).toBe(
						r.isZh
							? "无权访问此资源"
							: "You do not have permission to access this resource."
					);
				} else {
					expect(r.status).toBe(429);
					expect(r.body.code).toBe("RATE_LIMIT_ERROR");
				}
			}

			expect(traceIds.size).toBe(20);
		});

		test("full app with telemetry emits distinct non-zero 32-hex X-Trace-ID headers", async () => {
			const res1 = await app.handle(new Request("http://localhost/v2/health"));
			const res2 = await app.handle(new Request("http://localhost/v2/health"));

			expect(res1.status).toBe(200);
			expect(res2.status).toBe(200);

			const id1 = res1.headers.get("X-Trace-ID");
			const id2 = res2.headers.get("X-Trace-ID");
			expect(id1).toMatch(/^[0-9a-f]{32}$/i);
			expect(id2).toMatch(/^[0-9a-f]{32}$/i);
			expect(id1).not.toBe("00000000000000000000000000000000");
			expect(id2).not.toBe("00000000000000000000000000000000");
			expect(id1).not.toBe(id2);
		});
	});

	describe("onAfterHandle browser formatting & header integrity", () => {
		test("preserves normal JSON objects containing .code and keeps X-Trace-ID, Set-Cookie, and CORS headers", async () => {
			const testApp = new Elysia()
				.use(
					cors({
						origin: /^https?:\/\/localhost(?::\d+)?$/,
						exposeHeaders: ["x-trace-id", "X-Trace-ID"],
						credentials: true,
					})
				)
				.use(onAfterHandler)
				.get("/invitation-dto", ({ set }) => {
					set.headers["Set-Cookie"] = "demo=1; HttpOnly; Path=/";
					return {
						id: 7,
						code: "CVSA-ABCD1234",
						roleName: "editor",
					};
				});

			const res = await testApp.handle(
				new Request("http://localhost/invitation-dto", {
					headers: {
						Accept: "text/html,application/xhtml+xml",
						Origin: "http://localhost:3000",
					},
				})
			);

			expect(res.status).toBe(200);
			expect(res.headers.get("X-Trace-ID")).toBeTruthy();
			expect(res.headers.get("Set-Cookie")).toContain("demo=1");
			expect(res.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:3000");
			const json = await res.json();
			expect(json).toEqual({
				id: 7,
				code: "CVSA-ABCD1234",
				roleName: "editor",
			});
		});
	});

	describe("Auth rate limiting, malformed cookies, and CASL DB permissions", () => {
		test("rate limits POST /v2/session and POST /v2/user with 429 RATE_LIMIT_ERROR and Retry-After", async () => {
			const rateLimitedApp = new Elysia({ prefix: "/v2" })
				.use(errorHandler)
				.use(createLoginHandler({ max: 2, windowMs: 60_000, skipInTest: false }))
				.use(createSignupHandler({ max: 2, windowMs: 60_000, skipInTest: false }));

			const loginReq = (ipAddr: string) =>
				rateLimitedApp.handle(
					new Request("http://localhost/v2/session", {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"x-forwarded-for": ipAddr,
						},
						body: JSON.stringify({ email: "nobody@example.com", password: "wrong" }),
					})
				);

			expect((await loginReq("203.0.113.10")).status).toBe(401);
			expect((await loginReq("203.0.113.10")).status).toBe(401);
			const limitedLogin = await loginReq("203.0.113.10");
			expect(limitedLogin.status).toBe(429);
			expect(Number(limitedLogin.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
			expect(await limitedLogin.json()).toMatchObject({ code: "RATE_LIMIT_ERROR" });

			// A different client IP is unaffected
			expect((await loginReq("203.0.113.11")).status).toBe(401);

			const signupReq = (ipAddr: string) =>
				rateLimitedApp.handle(
					new Request("http://localhost/v2/user", {
						method: "POST",
						headers: {
							"content-type": "application/json",
							"x-forwarded-for": ipAddr,
						},
						body: JSON.stringify({
							username: `rl_${rand()}`,
							password: "password123",
						}),
					})
				);

			expect((await signupReq("203.0.113.20")).status).toBe(200);
			expect((await signupReq("203.0.113.20")).status).toBe(200);
			const limitedSignup = await signupReq("203.0.113.20");
			expect(limitedSignup.status).toBe(429);
			expect(await limitedSignup.json()).toMatchObject({ code: "RATE_LIMIT_ERROR" });
		});

		test("rate limiter resists leftmost X-Forwarded-For spoofing and bounds tracked keys", async () => {
			// Public socket IP ignores spoofed headers
			const spoofedReq = new Request("http://localhost/v2/session", {
				headers: {
					"x-forwarded-for": "1.2.3.4, 198.51.100.7",
					"x-real-ip": "5.6.7.8",
				},
			});
			expect(resolveRateLimitClientIp(spoofedReq, "203.0.113.5")).toBe("203.0.113.5");
			// Behind a local reverse proxy, rightmost X-Forwarded-For hop is used when x-real-ip is absent
			const xffOnlyReq = new Request("http://localhost/v2/session", {
				headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.7" },
			});
			expect(resolveRateLimitClientIp(xffOnlyReq, "127.0.0.1")).toBe("198.51.100.7");

			const boundedApp = new Elysia()
				.use(errorHandler)
				.use(
					createRateLimitMiddleware({
						name: "boundedTestLimiter",
						keyPrefix: "test:bounded",
						max: 1,
						windowMs: 60_000,
						skipInTest: false,
						maxTrackedKeys: 2,
					})
				)
				.get("/ping", () => ({ ok: true }));

			// Attacker rotates leftmost XFF while real proxy hop stays 198.51.100.7 -> still blocked
			expect(
				(
					await boundedApp.handle(
						new Request("http://localhost/ping", {
							headers: { "x-forwarded-for": "10.0.0.1, 198.51.100.7" },
						})
					)
				).status
			).toBe(200);
			expect(
				(
					await boundedApp.handle(
						new Request("http://localhost/ping", {
							headers: { "x-forwarded-for": "10.0.0.2, 198.51.100.7" },
						})
					)
				).status
			).toBe(429);

			// Inserting 2 more unique IPs evicts the oldest key (198.51.100.7) to honor maxTrackedKeys: 2
			expect(
				(
					await boundedApp.handle(
						new Request("http://localhost/ping", {
							headers: { "x-real-ip": "198.51.100.8" },
						})
					)
				).status
			).toBe(200);
			expect(
				(
					await boundedApp.handle(
						new Request("http://localhost/ping", {
							headers: { "x-real-ip": "198.51.100.9" },
						})
					)
				).status
			).toBe(200);
			// Oldest IP was evicted when cap was reached, so it is no longer trapped in memory
			expect(
				(
					await boundedApp.handle(
						new Request("http://localhost/ping", {
							headers: { "x-real-ip": "198.51.100.7" },
						})
					)
				).status
			).toBe(200);
		});

		test("malformed percent-encoded session cookie returns 401 UNAUTHORIZED instead of 500", async () => {
			const res = await app.handle(
				new Request("http://localhost/v2/me", {
					headers: {
						cookie: "cvsa.session_token=%E0%A4%A",
					},
				})
			);
			expect(res.status).toBe(401);
			expect(await res.json()).toMatchObject({ code: "UNAUTHORIZED" });
		});

		test("loads DB meta.permission into CASL over HTTP for privileged song fields", async () => {
			const [song] = await db
				.insert(songTable)
				.values({ name: `CASL Song ${rand()}` })
				.returning();
			if (!song) throw new Error("Failed to insert song");

			// Standard editor without privileged permission -> 403
			const editorRole = await ensureEditorRole();
			const [plainEditor] = await db
				.insert(userTable)
				.values({
					id: `u_ed_${rand()}`,
					username: `ed_${rand()}`,
					displayUsername: `ed_${rand()}`,
					roleId: editorRole.id,
					emailVerified: false,
					reputation: 0,
				})
				.returning();
			if (!plainEditor) throw new Error("Failed to insert editor");
			const plainSession = await createSession(plainEditor.id);

			const denied = await api.v2
				.song({ id: song.id })
				.patch(
					{ publishedAt: "2025-05-01T00:00:00.000Z" },
					{ headers: { authorization: `Bearer ${plainSession.token}` } }
				);
			expect(denied.status).toBe(403);

			// Custom role granted `catalog:song:field:publishedAt` via meta.role_permission -> 200
			const [privRole] = await db
				.insert(roleTable)
				.values({ name: `priv_editor_${rand()}` })
				.returning();
			const [perm] = await db
				.insert(permissionTable)
				.values({ action: "catalog:song:field:publishedAt" })
				.returning();
			if (!privRole || !perm) throw new Error("Failed to create role/permission");
			await db.insert(rolePermissionTable).values({
				roleId: privRole.id,
				permissionId: perm.id,
			});

			const [privUser] = await db
				.insert(userTable)
				.values({
					id: `u_priv_${rand()}`,
					username: `priv_${rand()}`,
					displayUsername: `priv_${rand()}`,
					roleId: privRole.id,
					emailVerified: false,
					reputation: 0,
				})
				.returning();
			if (!privUser) throw new Error("Failed to insert privileged user");
			const privSession = await createSession(privUser.id);

			const allowed = await api.v2
				.song({ id: song.id })
				.patch(
					{ publishedAt: "2025-05-01T00:00:00.000Z" },
					{ headers: { authorization: `Bearer ${privSession.token}` } }
				);
			expect(allowed.status).toBe(200);
			expect(allowed.data?.publishedAt).toBeTruthy();
			expect(new Date(String(allowed.data?.publishedAt)).toISOString()).toBe(
				"2025-05-01T00:00:00.000Z"
			);
		});
	});

	describe("Contract-to-DB alignment, URL safety, PATCH hygiene, and outbox keys", () => {
		test("GET /v2/song/:id/details handles nullable singer/artist names and excludes soft-deleted relations", async () => {
			const [song] = await db
				.insert(songTable)
				.values({ name: `Nullable Relations ${rand()}` })
				.returning();
			const [unnamedSinger] = await db
				.insert(singerTable)
				.values({ name: null, localizedNames: { zh: "无主名歌手" } })
				.returning();
			const [deletedSinger] = await db
				.insert(singerTable)
				.values({ name: "Deleted Singer", deletedAt: toInstant(new Date()) })
				.returning();
			const [unnamedArtist] = await db
				.insert(artistTable)
				.values({ name: null, aliases: [], localizedNames: { zh: "无主名创作者" } })
				.returning();
			const [role] = await db
				.insert(artistRoleTable)
				.values({ name: `Role_${rand()}` })
				.returning();
			if (!song || !unnamedSinger || !deletedSinger || !unnamedArtist || !role) {
				throw new Error("Failed to seed song details fixture");
			}

			await db.insert(performanceTable).values([
				{ songId: song.id, singerId: unnamedSinger.id },
				{ songId: song.id, singerId: deletedSinger.id },
			]);
			await db
				.insert(creationTable)
				.values([{ songId: song.id, artistId: unnamedArtist.id, artistRoleId: role.id }]);

			const { data, status } = await api.v2.song({ id: song.id }).details.get();
			expect(status).toBe(200);
			expect(data?.singers).toHaveLength(1);
			expect(data?.singers[0]?.name).toBeNull();
			expect(data?.artists).toHaveLength(1);
			expect(data?.artists[0]?.name).toBeNull();
		});

		test("rejects javascript: URLs on coverUrl, avatarUrl, and song external links with 422", async () => {
			const token = await createAuthToken();
			const headers = { authorization: `Bearer ${token}` };

			const badCover = await api.v2.song.post(
				{ name: "XSS Song", coverUrl: "javascript:alert(1)" },
				{ headers }
			);
			expect(badCover.status).toBe(422);

			const badAvatar = await api.v2.singer.post(
				{ name: "XSS Singer", avatarUrl: "javascript:alert(1)" },
				{ headers }
			);
			expect(badAvatar.status).toBe(422);

			const [song] = await db
				.insert(songTable)
				.values({ name: `Link Song ${rand()}` })
				.returning();
			if (!song) throw new Error("Failed to create song");

			const badLink = await api.v2
				.song({ id: song.id })
				["external-link"].post({ url: "javascript:alert(1)" }, { headers });
			expect(badLink.status).toBe(422);

			const goodLink = await api.v2
				.song({ id: song.id })
				["external-link"].post(
					{ url: "https://www.bilibili.com/video/BV1xx411c7mD", platform: "BILIBILI" },
					{ headers }
				);
			expect(goodLink.status).toBe(201);
			expect(goodLink.data?.platform).toBe("BILIBILI");

			// Explicitly clearing platform with null works (not turned into undefined)
			const linkId = goodLink.data?.id;
			if (!linkId) throw new Error("Missing link id");
			const clearedLink = await api.v2
				.song({ id: song.id })
				["external-link"]({ linkId })
				.patch({ platform: null }, { headers });
			expect(clearedLink.status).toBe(200);
			expect(clearedLink.data?.platform).toBeNull();
		});

		test("empty PATCH {} returns 200 no-op instead of Drizzle 500, and null clears fields", async () => {
			const token = await createAuthToken();
			const headers = { authorization: `Bearer ${token}` };

			const [song] = await db
				.insert(songTable)
				.values({ name: "Empty Patch Song", description: "Initial desc" })
				.returning();
			if (!song) throw new Error("Failed to create song");

			const noopRes = await api.v2.song({ id: song.id }).patch({}, { headers });
			expect(noopRes.status).toBe(200);
			expect(noopRes.data?.name).toBe("Empty Patch Song");
			expect(noopRes.data?.description).toBe("Initial desc");

			const clearRes = await api.v2
				.song({ id: song.id })
				.patch({ description: null }, { headers });
			expect(clearRes.status).toBe(200);
			expect(clearRes.data?.description).toBeNull();
			expect(clearRes.data?.name).toBe("Empty Patch Song");
		});

		test("catalog writers emit canonical lowercase aggregateType keys in meta.outbox", async () => {
			const token = await createAuthToken();
			const headers = { authorization: `Bearer ${token}` };

			const artistRes = await api.v2.artist.post(
				{ name: `OutboxArtist_${rand()}` },
				{ headers }
			);
			const singerRes = await api.v2.singer.post(
				{ name: `OutboxSinger_${rand()}` },
				{ headers }
			);
			const roleRes = await api.v2["artist-role"].post(
				{ name: `OutboxRole_${rand()}` },
				{ headers }
			);

			expect(artistRes.status).toBe(201);
			expect(singerRes.status).toBe(201);
			expect(roleRes.status).toBe(201);

			const [artistOutbox] = await db
				.select()
				.from(outboxTable)
				.where(
					and(
						eq(outboxTable.aggregateType, "artist"),
						eq(outboxTable.aggregateId, artistRes.data?.id ?? -1)
					)
				)
				.orderBy(desc(outboxTable.id))
				.limit(1);
			const [singerOutbox] = await db
				.select()
				.from(outboxTable)
				.where(
					and(
						eq(outboxTable.aggregateType, "singer"),
						eq(outboxTable.aggregateId, singerRes.data?.id ?? -1)
					)
				)
				.orderBy(desc(outboxTable.id))
				.limit(1);
			const [roleOutbox] = await db
				.select()
				.from(outboxTable)
				.where(
					and(
						eq(outboxTable.aggregateType, "artistRole"),
						eq(outboxTable.aggregateId, roleRes.data?.id ?? -1)
					)
				)
				.orderBy(desc(outboxTable.id))
				.limit(1);

			expect(artistOutbox?.aggregateType).toBe("artist");
			expect(singerOutbox?.aggregateType).toBe("singer");
			expect(roleOutbox?.aggregateType).toBe("artistRole");
		});

		test("maps Postgres foreign-key (23503) and unique (23505) violations to 400 and 409", async () => {
			const token = await createAuthToken();
			const headers = { authorization: `Bearer ${token}` };

			// Nonexistent singerId triggers Postgres FK violation (23503) -> 400 VALIDATION_ERROR
			const fkRes = await api.v2.song.post(
				{
					name: "FK Violation Song",
					performances: [{ singerId: 2_000_000_000 }],
				},
				{ headers }
			);
			expect(fkRes.status).toBe(400);
			expect(fkRes.error?.value).toMatchObject({ code: "VALIDATION_ERROR" });

			// Duplicate custom invitation code triggers Postgres unique violation (23505) -> 409 ENTITY_CONFLICT
			const dupCode = `DUP-${rand().toUpperCase()}`;
			const firstInv = await api.v2.admin.invitations.post(
				{ code: dupCode, roleName: "editor", maxUses: 1 },
				{ headers }
			);
			expect(firstInv.status).toBe(200);

			const secondInv = await api.v2.admin.invitations.post(
				{ code: dupCode, roleName: "editor", maxUses: 1 },
				{ headers }
			);
			expect(secondInv.status).toBe(409);
			expect(secondInv.error?.value).toMatchObject({ code: "ENTITY_CONFLICT" });
		});
	});
});

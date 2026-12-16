import { timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import { DeployRequestSchema } from "@cvsa/contracts";
import { DeploymentService } from "./deploymentService";

export const MAX_BODY_BYTES = 16_384;

export function createDeployFetchHandler(service: DeploymentService, secret: string) {
	return async function fetch(req: Request): Promise<Response> {
		const path = new URL(req.url).pathname.replace(/^\/_deploy/, "") || "/";
		if (path === "/health") return Response.json({ status: "ok" });
		const auth = Buffer.from(req.headers.get("authorization") ?? "");
		const expected = Buffer.from(`Bearer ${secret}`);
		if (!secret || auth.length !== expected.length || !timingSafeEqual(auth, expected))
			return new Response("Unauthorized", { status: 401 });
		if (req.method === "GET" && path === "/status") return Response.json(service.status);
		if (req.method === "POST" && (path === "/deploy" || path === "/")) {
			const contentLengthHeader = req.headers.get("content-length");
			if (contentLengthHeader !== null) {
				const contentLength = Number(contentLengthHeader);
				if (!Number.isInteger(contentLength) || contentLength < 0) {
					return new Response("Invalid Content-Length", { status: 400 });
				}
				if (contentLength > MAX_BODY_BYTES) {
					return new Response("Payload too large", { status: 413 });
				}
			}
			const text = await req.text();
			if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) {
				return new Response("Payload too large", { status: 413 });
			}
			let payload: unknown;
			try {
				payload = JSON.parse(text);
			} catch {
				return new Response("Invalid JSON", { status: 400 });
			}
			const result = DeployRequestSchema.safeParse(payload);
			if (!result.success) return new Response("Invalid deployment request", { status: 400 });
			const state = service.start(result.data);
			return Response.json(state ?? { error: "Deployment in progress" }, {
				status: state ? 202 : 409,
			});
		}
		return new Response("Not found", { status: 404 });
	};
}

if (import.meta.main) {
	const service = new DeploymentService(resolve(import.meta.dir, "../../.."));
	await service.initialize();
	const secret = process.env.DEPLOY_WEBHOOK_SECRET ?? "";
	const server = Bun.serve({
		hostname: process.env.DEPLOY_HOST ?? "127.0.0.1",
		port: Number(process.env.DEPLOY_PORT ?? 9420),
		maxRequestBodySize: MAX_BODY_BYTES,
		fetch: createDeployFetchHandler(service, secret),
	});

	let shuttingDown = false;
	const shutdown = async () => {
		if (shuttingDown) return;
		shuttingDown = true;
		await server.stop();
		process.exit(0);
	};
	process.once("SIGTERM", () => void shutdown());
	process.once("SIGINT", () => void shutdown());
}

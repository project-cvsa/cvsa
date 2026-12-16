import Elysia, { ElysiaCustomStatusResponse, ElysiaFile } from "elysia";
import { getRequestMeta } from "@/common/requestContext";

const encoder = new TextEncoder();

function buildPreservedHeaders(
	setHeaders: Record<string, string | number | string[] | undefined>
): Headers {
	const headers = new Headers();
	for (const [key, value] of Object.entries(setHeaders)) {
		if (value === undefined) continue;
		if (Array.isArray(value)) {
			for (const entry of value) {
				headers.append(key, entry);
			}
		} else {
			headers.set(key, String(value));
		}
	}
	headers.set("Content-Type", "application/json; charset=utf-8");
	return headers;
}

export const onAfterHandler = new Elysia({ name: "onAfterHandler" })
	.onBeforeHandle({ as: "global" }, ({ request, set }) => {
		const { traceId } = getRequestMeta(request);
		set.headers["X-Trace-ID"] = traceId;
	})
	.onAfterHandle({ as: "global" }, ({ responseValue, request, set }) => {
		const contentType = request.headers.get("Content-Type") || "";
		const accept = request.headers.get("Accept") || "";
		const secFetchMode = request.headers.get("Sec-Fetch-Mode");
		const requestJson = contentType.includes("application/json");
		const isBrowser =
			!requestJson && (accept.includes("text/html") || secFetchMode === "navigate");
		if (!isBrowser) {
			return;
		}
		if (typeof responseValue !== "object" || responseValue === null) {
			return;
		}
		if (responseValue instanceof ElysiaFile || responseValue instanceof Response) {
			return;
		}

		const headers = buildPreservedHeaders(set.headers);

		if (responseValue instanceof ElysiaCustomStatusResponse) {
			const payload = responseValue.response;
			if (payload instanceof ElysiaFile || payload instanceof Response) {
				return;
			}
			const status = typeof responseValue.code === "number" ? responseValue.code : 200;
			const text = JSON.stringify(payload, null, 4);
			return new Response(encoder.encode(text), {
				headers,
				status,
			});
		}

		const status = typeof set.status === "number" ? set.status : 200;
		const text = JSON.stringify(responseValue, null, 4);
		return new Response(encoder.encode(text), {
			headers,
			status,
		});
	});

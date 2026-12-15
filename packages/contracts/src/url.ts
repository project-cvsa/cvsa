import { z } from "zod";

function isHttpUrl(value: string): boolean {
	try {
		const protocol = new URL(value).protocol;
		return protocol === "http:" || protocol === "https:";
	} catch {
		return false;
	}
}

/** Validates that a URL is well-formed and uses the `http:` or `https:` protocol. */
export const HttpUrlSchema = z.url().refine(isHttpUrl, "URL must use the http: or https: protocol");

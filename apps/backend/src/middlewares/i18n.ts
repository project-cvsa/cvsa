import { Elysia } from "elysia";
import acceptLanguageParser from "accept-language-parser";

const supportedLocale = (language: string): "zh" | "en" | undefined => {
	const base = language.split("-")[0]?.toLowerCase();
	return base === "zh" || base === "en" ? base : undefined;
};

export function resolveLocaleFromHeaderValues(
	explicitHeader: string | null | undefined,
	acceptLanguageHeader: string | null | undefined
): { locale: "zh" | "en" } {
	const explicit = explicitHeader ? supportedLocale(explicitHeader) : undefined;
	if (explicit) return { locale: explicit };
	const preferred = acceptLanguageParser
		.parse(acceptLanguageHeader ?? "")
		.filter((language) => language.quality > 0)
		.map((language) => supportedLocale(language.code))
		.find((language) => language !== undefined);
	return { locale: preferred ?? "en" };
}

export function resolveLocaleFromHeaders(headers: Record<string, string | undefined>) {
	return resolveLocaleFromHeaderValues(headers["x-locale"], headers["accept-language"]);
}

export function resolveLocaleFromRequest(request: Request): "zh" | "en" {
	return resolveLocaleFromHeaderValues(
		request.headers.get("x-locale"),
		request.headers.get("accept-language")
	).locale;
}

export const i18nMiddleware = new Elysia({ name: "i18nMiddleware" }).derive(
	{ as: "scoped" },
	({ headers }) => resolveLocaleFromHeaders(headers)
);

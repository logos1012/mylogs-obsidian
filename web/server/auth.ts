/**
 * Who may come in. `tailscale serve` puts the login of the tailnet user on every request it passes
 * on and drops the same header when a client sends it, so with the server listening on 127.0.0.1
 * only, the header says who it is. No header (this computer itself, a tagged machine, Funnel) = no.
 */

import type { IncomingHttpHeaders } from "node:http";
import { timingSafeEqual } from "node:crypto";

export interface Who {
	/** The owner's tailnet login, from the config on the mini. */
	owner: string;
	/** `https://host:port` the phone opens. */
	origin: string;
}

const eq = (a: string, b: string) => {
	const x = Buffer.from(a.trim().toLowerCase());
	const y = Buffer.from(b.trim().toLowerCase());
	return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * "" when the request may go on, else why not (for the log: never who asked). `plain`: the route
 * takes `text/plain` as well as JSON; who may send it is judged the same way.
 */
export function refuse(method: string, headers: IncomingHttpHeaders, who: Who, plain = false): string {
	const login = headers["tailscale-user-login"];
	if (!who.owner || typeof login !== "string" || !login || headers["tailscale-funnel-request"] !== undefined) return "no identity";
	if (!eq(login, who.owner)) return "not the owner";
	const site = headers["sec-fetch-site"];
	const origin = headers.origin;
	if (method === "GET" || method === "HEAD") {
		// another site may link here, and may not read or embed anything
		if (typeof site === "string" && site !== "same-origin" && site !== "none" && headers["sec-fetch-mode"] !== "navigate") return "other site";
		return "";
	}
	if (method !== "POST") return "method";
	if (origin !== who.origin) return "origin";
	if (typeof site === "string" && site !== "same-origin") return "other site";
	const type = String(headers["content-type"] ?? "");
	if (!/^application\/json\b/.test(type) && !(plain && /^text\/plain\b/.test(type))) return "type";
	return "";
}

export const SAFE_HEADERS: Record<string, string> = {
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
	"cross-origin-resource-policy": "same-origin",
	"cross-origin-opener-policy": "same-origin",
	"x-frame-options": "DENY",
	"permissions-policy": "camera=(), microphone=(), geolocation=()",
	// styles are put in by the screen itself; covers of books come from the book searches
	"content-security-policy": [
		"default-src 'none'",
		"script-src 'self'",
		"style-src 'self' 'unsafe-inline'",
		"img-src 'self' blob: data: https://books.google.com https://books.googleusercontent.com https://covers.openlibrary.org https://image.aladin.co.kr https://*.us.archive.org https://archive.org",
		"media-src 'self' blob:",
		"font-src 'self' data:",
		"connect-src 'self'",
		"manifest-src 'self'",
		"worker-src 'self'",
		"base-uri 'none'",
		"form-action 'none'",
		"frame-ancestors 'none'",
	].join("; "),
};

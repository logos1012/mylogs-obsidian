/**
 * 「물어보기」 looking something up on the web through the Aside CLI: what is run, and how its answer
 * is read. Two things only: a search (the result page of a search engine, read) and one page as text.
 * Nothing is clicked, typed or sent, and the tab that was opened is closed again.
 *
 * Pure module (no Obsidian or Node imports). `./web-run.ts` runs it.
 */

import type { Hit } from "./ask-run.ts";

/** The line of the output that carries the result. */
export const MARK = "MYLOGS_WEB_RESULT ";
/** One lookup, start to end. */
export const CALL_MS = 25_000;
/** Inside the script: the page must be there by then. */
const OPEN_MS = 15_000;
const READ_CHARS = 20_000;

export const searchUrl = (query: string) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;

/** Not a page of this computer or of the home network, and nothing but http(s). */
export function okUrl(url: string): boolean {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		return false;
	}
	if (u.protocol !== "https:" && u.protocol !== "http:") return false;
	if (u.username || u.password) return false;
	const h = u.hostname.toLowerCase();
	return !(h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h === "[::1]" || !h.includes("."));
}

/** The address a result of the search engine leads to. */
export function realUrl(url: string): string {
	try {
		const u = new URL(url, "https://duckduckgo.com");
		const to = /(^|\.)duckduckgo\.com$/.test(u.hostname) && u.pathname === "/l/" ? u.searchParams.get("uddg") : null;
		return to ?? u.href;
	} catch {
		return "";
	}
}

/**
 * Opens `url` in a tab of its own in the background, takes what `take` (a function of the page, as
 * source) gives back, and closes the tab whatever happened.
 */
function script(url: string, take: string): string {
	return `const mlOpening = openTab(${JSON.stringify(url)}, { waitUntil: "domcontentloaded" });
let mlTab = null;
try {
  mlTab = await Promise.race([mlOpening, sleep(${OPEN_MS}).then(() => { throw new Error("timeout"); })]);
  const mlOut = await mlTab.evaluate(${take});
  console.log(${JSON.stringify(MARK)} + JSON.stringify({ url: mlTab.url(), out: mlOut }));
} finally {
  const mlLate = mlTab ?? (await Promise.race([mlOpening.catch(() => null), sleep(4000).then(() => null)]));
  if (mlLate) await closeTab(mlLate);
}
`;
}
const TAKE_HITS = `() => [...document.querySelectorAll(".result")].slice(0, 10).map((e) => ({ title: (e.querySelector(".result__a")?.textContent ?? "").trim(), url: e.querySelector(".result__a")?.href ?? "", text: (e.querySelector(".result__snippet")?.textContent ?? "").trim() }))`;
const TAKE_TEXT = `() => ((document.querySelector("article") ?? document.querySelector("main") ?? document.body)?.innerText ?? "").slice(0, ${READ_CHARS})`;

export const searchScript = (query: string) => script(searchUrl(query), TAKE_HITS);
/** null: not a page that may be read. */
export const readScript = (url: string) => (okUrl(url) ? script(url, TAKE_TEXT) : null);

/** The arguments of `aside`; the script itself goes in on stdin. `account` as `u1`, or null for the default. */
export function asideArgs(account: string | null): string[] {
	return ["repl", ...(account ? ["--account", account] : []), "--agent", "other", "--title", "MyLogs 물어보기", "--file", "-"];
}

/** What the script printed, or null. */
export function parseOut(stdout: string): { url: string; out: unknown } | null {
	const line = stdout.split(/\r?\n/).find((l) => l.startsWith(MARK));
	if (!line) return null;
	try {
		const v = JSON.parse(line.slice(MARK.length)) as { url?: unknown; out?: unknown };
		return typeof v.url === "string" ? { url: v.url, out: v.out } : null;
	} catch {
		return null;
	}
}

/** The results of a search: real addresses only, each once, advertisements left out. */
export function hitsOf(out: unknown): Hit[] {
	const hits: Hit[] = [];
	for (const x of Array.isArray(out) ? (out as { title?: unknown; url?: unknown; text?: unknown }[]) : []) {
		const url = typeof x?.url === "string" ? realUrl(x.url) : "";
		if (!okUrl(url) || /(^|\.)duckduckgo\.com$/.test(new URL(url).hostname) || hits.some((h) => h.url === url)) continue;
		hits.push({ title: typeof x.title === "string" ? x.title : "", url, text: typeof x.text === "string" ? x.text : "" });
	}
	return hits;
}

/** The account whose browser is running: `u1`, or null to leave it to Aside. */
export function pickAccount(json: unknown): string | null {
	const v = json as { currentAccountId?: unknown; accounts?: { id?: unknown; hasSession?: unknown; profileBindings?: unknown }[] } | null;
	const live = (Array.isArray(v?.accounts) ? v.accounts : []).filter((a) => typeof a?.id === "number" && a.hasSession === true && Array.isArray(a.profileBindings) && a.profileBindings.length > 0);
	if (!live.length || live.some((a) => a.id === v?.currentAccountId)) return null;
	return `u${live[0].id as number}`;
}

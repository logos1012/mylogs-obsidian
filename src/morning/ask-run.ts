/**
 * One question, start to end: the AI answers, or first asks for the web to be looked up, at most
 * `MAX_ROUNDS` times and `MAX_WEB_CALLS` lookups in all. The AI itself has no tool: the lookups are
 * done here, by the functions handed in, and only a search query or the number of a page found
 * before can be asked for.
 *
 * Pure module (no Obsidian or Node imports): what calls the AI and what searches is given.
 */

import { askWants, dropWants, type Found, MAX_ROUNDS, MAX_WEB_CALLS, maybeWants, usedSources, webBlock, type WebSource } from "./ask.ts";

export interface Hit {
	title: string;
	url: string;
	text: string;
}
export interface AskTools {
	/** The whole answer; `on` gets it as it grows. */
	llm(prompt: string, on: (text: string) => void, signal: AbortSignal): Promise<string>;
	search(query: string): Promise<Hit[]>;
	/** The text of a page. */
	read(url: string): Promise<string>;
}
export type AskState = { now: "think" } | { now: "search"; what: string } | { now: "read"; what: string };
export interface Answer {
	text: string;
	web: WebSource[];
	/** The web was wanted and nothing could be had from it. */
	noWeb: boolean;
	/** Lookups made. */
	calls: number;
}

/** Hits kept of one search, and how much of each. */
export const MAX_HITS = 5;
export const MAX_SNIPPET = 300;
export const MAX_PAGE = 5000;
export const NOTE_FAILED = "웹을 찾지 못했어요. [검색]이나 [읽기]를 쓰지 말고 자료와 배경지식으로만 답해요. 모르는 것은 모른다고 해요.";
export const NOTE_NONE = "찾아봤지만 나온 것이 없어요. [검색]이나 [읽기]를 쓰지 말고 자료와 배경지식으로만 답해요. 모르는 것은 모른다고 해요.";
export const NOTE_LAST = "더 찾을 수 없어요. [검색]이나 [읽기]를 쓰지 말고 지금 있는 것으로 답해요.";

const clip = (s: string, n: number) => s.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);

export async function runAsk(o: {
	web: boolean;
	/** The prompt with what was found so far and a word for the AI ("" = none). */
	prompt: (web: string, note: string) => string;
	tools: AskTools;
	on: (text: string) => void;
	state: (s: AskState) => void;
	signal: AbortSignal;
}): Promise<Answer> {
	const found: Found[] = [];
	let calls = 0;
	let failed = false;
	let tried = false;
	// 「멈추기」 does not wait for a lookup; the lookup ends by itself and closes its tab
	const stopped = new Promise<never>((_, no) => o.signal.addEventListener("abort", () => no(new Error("stopped")), { once: true }));
	stopped.catch(() => undefined);
	const end = (text: string): Answer => ({ text: dropWants(text), web: usedSources(text, found), noWeb: tried && !found.length, calls });
	for (let round = 0; ; round++) {
		// a search that failed or found nothing is not tried again
		const more = o.web && !failed && !(tried && !found.length) && round < MAX_ROUNDS && calls < MAX_WEB_CALLS;
		const note = !tried || more ? "" : failed && !found.length ? NOTE_FAILED : !found.length ? NOTE_NONE : NOTE_LAST;
		o.state({ now: "think" });
		const text = await o.tools.llm(o.prompt(webBlock(found), note), (t) => (more && maybeWants(t) ? undefined : o.on(dropWants(t))), o.signal);
		const wants = more ? askWants(text) : null;
		// stopped while it was still only a wish to search: nothing to show
		if (o.signal.aborted) return end(wants ? "" : text);
		if (!wants) return end(text);
		tried = true;
		for (const q of wants.search) {
			if (calls >= MAX_WEB_CALLS || o.signal.aborted) break;
			calls++;
			o.state({ now: "search", what: q });
			try {
				for (const h of (await Promise.race([o.tools.search(q), stopped])).slice(0, MAX_HITS)) {
					if (!h.url || found.some((f) => f.url === h.url)) continue;
					found.push({ n: found.length + 1, title: clip(h.title, 160) || h.url, url: h.url, text: clip(h.text, MAX_SNIPPET) });
				}
			} catch {
				if (!o.signal.aborted) failed = true;
			}
		}
		for (const n of wants.read) {
			const f = found.find((x) => x.n === n);
			if (!f || f.page || calls >= MAX_WEB_CALLS || o.signal.aborted) continue;
			calls++;
			o.state({ now: "read", what: f.title });
			try {
				f.page = clip(await Promise.race([o.tools.read(f.url), stopped]), MAX_PAGE) || "(글을 읽지 못했어요)";
			} catch {
				if (!o.signal.aborted) f.page = "(글을 읽지 못했어요)";
			}
		}
		if (o.signal.aborted) return end("");
	}
}

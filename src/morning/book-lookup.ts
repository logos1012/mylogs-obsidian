/**
 * The book search of the app (and of the phone, whose `requestUrl` goes through its server), and the
 * one quiet look for the cover of the book now being read.
 *
 * Titles not found are remembered on this device only (nothing is put into the vault).
 */

import { moment, requestUrl } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { bookKey } from "../reading/model.ts";
import type { PageNode } from "./aladin.ts";
import { createFinder, surePick } from "./book-find.ts";
import { type BookInfo, isbnOfQuery, mergeInfo } from "./book-info.ts";

export const books = createFinder({
	get: async (url) => {
		const r = await requestUrl({ url, throw: false });
		// `json` throws for a page: asked only of the addresses that answer with it
		return { status: r.status, text: url.includes("aladin.co.kr") ? r.text : "", json: url.includes("aladin.co.kr") || r.status !== 200 ? null : (r.json as unknown) };
	},
	page: (html) => new DOMParser().parseFromString(html, "text/html") as unknown as PageNode,
});

/** `{ [book]: "no" | the day it was last looked for and not found }` */
const TRIED = "mylogs-book-tried";
const tried = (plugin: MyLogsPlugin) => (plugin.app.loadLocalStorage(TRIED) ?? {}) as Record<string, string>;
function remember(plugin: MyLogsPlugin, key: string, value: string): void {
	const all = Object.entries(tried(plugin)).filter(([k]) => k !== key);
	plugin.app.saveLocalStorage(TRIED, Object.fromEntries([...all.slice(-99), [key, value]]));
}
/** The reader said the book is none of those found: it is not filled in again. */
export const declineBook = (plugin: MyLogsPlugin, title: string) => remember(plugin, bookKey(title), "no");

const running = new Map<string, Promise<BookInfo | null>>();
/** After a search that could not be asked, not again for this long. */
const WAIT_MS = 10 * 60_000;
const failed = new Map<string, number>();

async function look(plugin: MyLogsPlugin, title: string, have: BookInfo | null): Promise<BookInfo | null> {
	const key = bookKey(title);
	const today = moment().format("YYYY-MM-DD");
	const said = tried(plugin)[key];
	if (said === "no" || said === today || Date.now() - (failed.get(key) ?? 0) < WAIT_MS) return null;
	const s = plugin.settings.morning;
	const before = s.readBook;
	// a note that knows the number is asked by it: the same edition
	const r = await books.find(have?.isbn || title, ["aladin"]);
	const pick = have?.isbn ? (r.books[0] ?? null) : surePick(title, r.books);
	if (!pick) {
		if (r.down) failed.set(key, Date.now());
		else remember(plugin, key, today);
		return null;
	}
	const info = mergeInfo(have, await books.detail(pick))!;
	// picked by hand in the meantime: that stands
	if (s.readBook !== before) return null;
	s.readBook = { ...info, title };
	await plugin.saveSettingsQuiet();
	return s.readBook;
}

/**
 * The book now being read has no cover: look for it once. Fills `settings.morning.readBook` only
 * when the title surely matches; returns what was filled in, else null.
 */
export function fillBook(plugin: MyLogsPlugin, title: string, have: BookInfo | null): Promise<BookInfo | null> {
	const t = title.trim().replace(/\s+/g, " ");
	const key = bookKey(t);
	if (!key || isbnOfQuery(t) || have?.cover) return Promise.resolve(null);
	let run = running.get(key);
	if (!run) {
		run = look(plugin, t, have)
			.catch((e) => {
				console.warn("[MyLogs] 책 표지 채우기", e);
				return null;
			})
			.finally(() => running.delete(key));
		running.set(key, run);
	}
	return run;
}

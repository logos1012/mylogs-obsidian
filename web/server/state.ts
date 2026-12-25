/**
 * What the web remembers by itself, in one file on the mini (`data/state.json`): its own days, the
 * questions of the day, a few choices. The plugin's `data.json` is only ever read: Obsidian holds it
 * in memory and would write over it.
 */

import { mkdir, open, readFile, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { type AskDay, mergeAsks } from "../../src/morning/ask.ts";
import { type MorningDay, type MorningSettings, pruneDays } from "../../src/morning/model.ts";
import type { DayState, Prefs } from "../shared/api.ts";

interface Kept<T> {
	v: T;
	/** What Obsidian's settings said when it was chosen here: when that changes, Obsidian's choice is the newer one. */
	seen: string;
}
interface State {
	days: Record<string, { rev: number; day: MorningDay }>;
	asks: AskDay;
	prefs: { readTitle?: Kept<string>; readBook?: Kept<MorningSettings["readBook"]>; askWiki?: Kept<string>; heard?: string[] };
	/** date → path → what the web wrote for that day last. */
	wrote: Record<string, Record<string, string>>;
	/** date → path → the entry Obsidian had made when the web's day began from it. */
	began: Record<string, MorningDay>;
	ai: { date: string; n: number };
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class Store {
	private readonly file: string;
	private s: State = { days: {}, asks: mergeAsks(null), prefs: {}, wrote: {}, began: {}, ai: { date: "", n: 0 } };
	private writing: Promise<void> = Promise.resolve();
	constructor(file: string) {
		this.file = file;
	}

	async load(): Promise<void> {
		let raw: string;
		try {
			raw = await readFile(this.file, "utf8");
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
			throw e;
		}
		// a file that cannot be read stops the start: it is not written over with an empty one
		const v = obj(JSON.parse(raw));
		this.s = {
			days: obj(v.days) as State["days"],
			asks: mergeAsks(v.asks),
			prefs: obj(v.prefs) as State["prefs"],
			wrote: obj(v.wrote) as State["wrote"],
			began: obj(v.began) as State["began"],
			ai: { date: String(obj(v.ai).date ?? ""), n: Number(obj(v.ai).n) || 0 },
		};
	}

	/** Written whole beside the old one, then swapped. */
	private save(): Promise<void> {
		const run = this.writing.catch(() => undefined).then(async () => {
			await mkdir(dirname(this.file), { recursive: true, mode: 0o700 });
			const temp = `${this.file}.tmp`;
			const h = await open(temp, "w", 0o600);
			try {
				await h.writeFile(JSON.stringify(this.s));
				await h.sync();
			} finally {
				await h.close();
			}
			await rename(temp, this.file);
		});
		this.writing = run;
		return run;
	}

	/** The day as the web has it. A first look at a day begins with what Obsidian already has of the work: 꼭 할 일, 책 읽기, 영어. */
	async day(date: string, plugin: MorningDay | undefined): Promise<DayState> {
		const hit = this.s.days[date];
		if (hit) return { date, ...hit };
		const day: MorningDay = { log: {}, ...(plugin?.must ? { must: plugin.must } : {}), ...(plugin?.read ? { read: plugin.read } : {}), ...(plugin?.eng ? { eng: plugin.eng } : {}) };
		return { date, rev: 0, day };
	}
	peek(date: string): MorningDay | undefined {
		return this.s.days[date]?.day;
	}
	/** False when the day was changed by another screen since `rev`. */
	async setDay(date: string, rev: number, day: MorningDay, today: string, began?: MorningDay): Promise<number | false> {
		const was = this.s.days[date];
		if ((was?.rev ?? 0) !== rev) return false;
		if (!was && began) this.s.began[date] = began;
		const next = rev + 1;
		const days = { ...this.s.days, [date]: { rev: next, day } };
		const keep = new Set(Object.keys(pruneDays(Object.fromEntries(Object.entries(days).map(([k, v]) => [k, v.day])), today)));
		this.s.days = Object.fromEntries(Object.entries(days).filter(([k]) => keep.has(k)));
		for (const m of [this.s.wrote, this.s.began]) for (const k of Object.keys(m)) if (!keep.has(k)) delete (m as Record<string, unknown>)[k];
		await this.save();
		return next;
	}
	/** Obsidian's days and the web's: a day both have takes the web's word where only the web has one. */
	days(plugin: Record<string, MorningDay>): Record<string, MorningDay> {
		const out = { ...plugin };
		for (const [k, { day }] of Object.entries(this.s.days)) out[k] = out[k] ? { ...day, ...out[k], ...(day.read && !out[k].read ? { read: day.read } : {}) } : day;
		return out;
	}
	began(date: string): MorningDay | undefined {
		return this.s.began[date];
	}

	asks(): AskDay {
		return this.s.asks;
	}
	async setAsks(a: AskDay): Promise<void> {
		this.s.asks = a;
		await this.save();
	}

	/** The plugin's settings with the choices made here in them. */
	apply(m: MorningSettings): MorningSettings {
		const p = this.s.prefs;
		const of = <T>(k: Kept<T> | undefined, now: T): T => (k && k.seen === JSON.stringify(now) ? k.v : now);
		return { ...m, readTitle: of(p.readTitle, m.readTitle), readBook: of(p.readBook, m.readBook), askWiki: of(p.askWiki, m.askWiki), heard: [...new Set([...m.heard, ...(p.heard ?? [])])] };
	}
	async setPrefs(x: Prefs, m: MorningSettings): Promise<void> {
		const p = this.s.prefs;
		const put = <T>(v: T, now: T): Kept<T> => ({ v, seen: JSON.stringify(now) });
		if (x.readTitle !== undefined) p.readTitle = put(x.readTitle, m.readTitle);
		if (x.readBook !== undefined) p.readBook = put(x.readBook, m.readBook);
		if (x.askWiki !== undefined) p.askWiki = put(x.askWiki, m.askWiki);
		if (x.heard) p.heard = [...new Set([...(p.heard ?? []), ...x.heard])].slice(-500);
		await this.save();
	}

	wrote(date: string, path: string): string[] {
		const v = this.s.wrote[date]?.[path];
		return v ? [v] : [];
	}
	async setWrote(date: string, path: string, text: string): Promise<void> {
		if (!DATE.test(date)) return;
		(this.s.wrote[date] ??= {})[path] = text;
		await this.save();
	}

	/** One more AI call today; false when the day's are used up. */
	async aiCall(date: string, most: number): Promise<boolean> {
		if (this.s.ai.date !== date) this.s.ai = { date, n: 0 };
		if (this.s.ai.n >= most) return false;
		this.s.ai.n++;
		await this.save();
		return true;
	}
}

/**
 * The day on the phone. Every change is in the phone's own storage at once, and goes to the mini a
 * moment later; what did not get through is sent again, and joined with what another screen changed.
 */

import type { MorningDay } from "../../src/morning/model.ts";
import { type DayState, mergeDay, type Prefs } from "../shared/api.ts";
import { call } from "./net.ts";

export interface Box {
	getItem(k: string): string | null;
	setItem(k: string, v: string): void;
	removeItem(k: string): void;
}
interface Draft {
	date: string;
	rev: number;
	/** The day as the server had it at `rev`. */
	base: MorningDay;
	day: MorningDay;
}
const KEY = "mw-day-";
const SOON = 700;
const AGAIN = 15_000;
type Post = (path: string, body: unknown, o?: { keepalive?: boolean }) => Promise<{ status: number; body: unknown }>;

export class DaySync {
	private d: Draft;
	private timer = 0;
	private sending: Promise<boolean> | null = null;
	private readonly box: Box | null;
	private readonly post: Post;
	/** `at`: the day from the server. A draft of the same day that did not get through is put on top of it. */
	constructor(at: DayState, box: Box | null, post: Post = call) {
		this.box = box;
		this.post = post;
		this.d = { date: at.date, rev: at.rev, base: at.day, day: at.day };
		const kept = readDraft(box, at.date);
		if (kept && JSON.stringify(kept.day) !== JSON.stringify(kept.base)) {
			this.d.day = mergeDay(kept.base, kept.day, at.day);
			this.later();
		}
		dropOld(box, at.date);
		this.keep();
	}
	get day(): MorningDay {
		return this.d.day;
	}
	get dirty(): boolean {
		return this.d.day !== this.d.base;
	}
	set(day: MorningDay): void {
		if (day === this.d.day) return;
		this.d.day = day;
		this.keep();
		this.later();
	}
	private keep(): void {
		try {
			this.box?.setItem(KEY + this.d.date, JSON.stringify(this.d));
		} catch {
			/* storage is full or shut: the server still gets it */
		}
	}
	private later(ms = SOON): void {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.flush(), ms) as unknown as number;
	}
	/** True when the mini has everything. `last`: the page is being left. */
	async flush(last = false): Promise<boolean> {
		clearTimeout(this.timer);
		if (this.sending && !last) await this.sending;
		if (!this.dirty) return true;
		this.sending = this.send(last).finally(() => (this.sending = null));
		return this.sending;
	}
	private async send(last: boolean): Promise<boolean> {
		for (let i = 0; i < 4; i++) {
			const { date, rev, day } = this.d;
			const r = await this.post("/api/day", { date, rev, day }, last ? { keepalive: true } : undefined);
			if (r.status === 200) {
				this.d.rev = (r.body as { rev: number }).rev;
				const more = this.d.day !== day;
				this.d.base = day;
				this.keep();
				if (more) this.later();
				return !more;
			}
			if (r.status !== 409) break;
			const now = r.body as DayState;
			this.d = { date, rev: now.rev, base: now.day, day: mergeDay(this.d.base, this.d.day, now.day) };
			this.keep();
		}
		this.later(AGAIN);
		return false;
	}
	stop(): void {
		clearTimeout(this.timer);
	}
}
function readDraft(box: Box | null, date: string): Draft | null {
	try {
		const v = JSON.parse(box?.getItem(KEY + date) ?? "null") as Draft | null;
		return v && v.date === date && v.day && v.base ? v : null;
	} catch {
		return null;
	}
}
/** Days that got through long ago need no copy here. One that did not is kept. */
function dropOld(box: Box | null, date: string): void {
	if (!(box instanceof Object) || !("length" in box)) return;
	const all = box as unknown as Storage;
	for (const k of Array.from({ length: all.length }, (_, i) => all.key(i) ?? "")) {
		if (!k.startsWith(KEY) || k === KEY + date) continue;
		const d = readDraft(box, k.slice(KEY.length));
		if (!d || JSON.stringify(d.day) === JSON.stringify(d.base)) box.removeItem(k);
	}
}

type Kept = Omit<Required<Prefs>, "heard">;
/** What was chosen on the phone and is to be remembered (the book, the wiki). */
// finished lessons are written on their lines in 「듣기 목록」, not kept as a choice (`heard::`)
export function changedPrefs(was: Kept, now: Kept): Prefs {
	return Object.fromEntries((["readTitle", "readBook", "askWiki"] as const).filter((k) => JSON.stringify(was[k]) !== JSON.stringify(now[k])).map((k) => [k, now[k]]));
}

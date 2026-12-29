/**
 * 삽화 — one picture being made, from the passage to the manuscript. It lives in the view, not in the
 * panel: closing the panel, switching sides or chapters loses nothing (pure, unit-tested).
 */

import type { Anchor } from "./illust-place.ts";
import type { IllustSession } from "./illust-session.ts";

export type FlowPage = "wish" | "prompt" | "result";
export type Waiting = "ask" | "draw" | "fetch" | "insert";

/** Where the picture goes. */
export interface Place<Pin = unknown> {
	/** Path of the chapter. */
	path: string;
	anchor: Anchor;
	/** Follows the edits while the paper stays open. */
	pin: Pin | null;
}

export class IllustFlow<Pin = unknown> {
	page: FlowPage = "wish";
	waiting: "" | Waiting = "";
	since = 0;
	problem = "";
	/** 「바꾸고 싶은 점」 as typed. */
	request = "";
	caption = "";
	/** The caption put there by itself: replaced by the next proposal unless the writer changed it. */
	private auto = "";
	/** 대목 box opened wide. */
	wide = false;
	/** Set once uploaded, so a second try does not store it twice. */
	sent: { bytes: ArrayBuffer; link: string } | null = null;
	private turn = 0;
	private readonly seed: string;
	readonly project: string;
	place: Place<Pin>;
	readonly session: IllustSession;
	private readonly changed: () => void;

	constructor(project: string, place: Place<Pin>, session: IllustSession, start: { subject: string; wish?: string; caption?: string }, changed: () => void) {
		this.project = project;
		this.place = place;
		this.session = session;
		this.changed = changed;
		session.subject = start.subject;
		session.wish = start.wish ?? "";
		this.seed = `${session.subject}\n${session.wish}`;
		this.caption = start.caption ?? "";
	}

	/** Something is running or a paid result waits: the toolbar shows it, and no other picture is started. */
	get pending(): boolean {
		return !!this.waiting || !!this.session.picture || this.session.unfetched;
	}

	/** Nothing typed or asked yet: opening the panel again may start over from the cursor. */
	get untouched(): boolean {
		const s = this.session;
		return !this.pending && !s.proposals.length && !s.prompt && `${s.subject}\n${s.wish}` === this.seed;
	}

	/** One slow thing. False when it failed, was stopped, or another one is running. */
	async run(kind: Waiting, work: () => Promise<unknown>): Promise<boolean> {
		if (this.waiting) return false;
		const mine = ++this.turn;
		this.waiting = kind;
		this.problem = "";
		this.since = Date.now();
		this.changed();
		let ok = false;
		try {
			ok = (await work()) !== false && mine === this.turn;
		} catch (e) {
			if (mine === this.turn) this.problem = e instanceof Error ? e.message : String(e);
		}
		if (mine !== this.turn) return false;
		this.waiting = "";
		this.changed();
		return ok;
	}

	stop(): void {
		this.turn++;
		this.session.cancel();
		this.waiting = "";
		this.changed();
	}

	/** A result has arrived: show it. */
	arrived(): void {
		if (!this.caption || this.caption === this.auto) this.caption = this.auto = this.session.chosen.trim();
		this.page = "result";
		this.changed();
	}

	/** 「버리기」: the only way a result is dropped. */
	discard(): void {
		// a redraw that could not be fetched: only that one goes, the picture before it stays
		if (this.session.unfetched && this.session.picture) {
			this.session.dropUnfetched();
			this.problem = "";
			this.page = "result";
			return this.changed();
		}
		this.session.discard();
		this.sent = null;
		this.problem = "";
		this.page = this.session.prompt ? "prompt" : "wish";
		this.changed();
	}
}

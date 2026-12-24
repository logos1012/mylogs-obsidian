/**
 * 「아침 시작」 2부 inside the screen. Each step is a desk of its own:
 *
 *   글쓰기    「책」 (`./do-book.ts`, the chapter of the book) or 「주제 글」 (`./do-topic.ts`, the
 *             topic of the day in the 글쓰기 스튜디오); the one chosen last comes up
 *   책 읽기   `./do-read.ts`: pages, 요약, 내 생각, and a small window that stays above other apps
 *   영어      `./do-english.ts`: 복습 · 오늘의 패턴 · 구동사 한 묶음 · 오늘의 한 문장 · 듣기
 */

import type MyLogsPlugin from "../main.ts";
import { BookWrite } from "./do-book.ts";
import { EngDesk } from "./do-english.ts";
import { type WriteKind, writeKind } from "./do-model.ts";
import { ReadDesk } from "./do-read.ts";
import { TopicWrite } from "./do-topic.ts";
import { button } from "./do-ui.ts";
import type { MorningDay, StepId } from "./model.ts";
import { T } from "./strings.ts";

export interface DoHost {
	plugin: MyLogsPlugin;
	date: string;
	day(): MorningDay;
	change(fn: (d: MorningDay) => MorningDay): void;
	/** Something is being done: the clock of the step runs. */
	active(): void;
	/** What the foot offers may have changed. */
	repaint(): void;
	/** 「처음부터 다시 보기」: nothing may change. */
	again(): boolean;
	say(text: string): void;
	/** Seconds the step has left (less than nothing when it ran over). */
	left(id: StepId): number;
}

export const IN_SCREEN: readonly StepId[] = ["write", "read", "english"];
const KIND = "mylogs-morning-write-kind";

export class DoDesk {
	private readonly book: BookWrite;
	private readonly topic: TopicWrite;
	private readonly read: ReadDesk;
	private readonly eng: EngDesk;
	private writeEl: HTMLElement | null = null;

	constructor(private readonly host: DoHost) {
		this.book = new BookWrite(host);
		this.topic = new TopicWrite(host);
		this.read = new ReadDesk(host);
		this.eng = new EngDesk(host);
	}

	/** 「책」 or 「주제 글」: the one chosen last on this computer. */
	get kind(): WriteKind {
		return writeKind(this.host.plugin.app.loadLocalStorage(KIND));
	}

	draw(el: HTMLElement, id: StepId): void {
		if (id === "write") this.drawWrite(el);
		else if (id === "read") this.read.draw(el);
		else if (id === "english") this.eng.draw(el);
	}

	private drawWrite(el: HTMLElement): void {
		this.writeEl = el.createDiv({ cls: "mlmo-write-wrap" });
		this.fillWrite(this.writeEl);
	}

	private fillWrite(wrap: HTMLElement): void {
		wrap.empty();
		const kind = this.kind;
		const tabs = wrap.createDiv({ cls: "mlmo-eng-tabs mlmo-write-kind", attr: { role: "tablist", "aria-label": T.doWriteKind } });
		for (const k of ["book", "topic"] as const) {
			const b = button(tabs, T.doWriteKinds[k], () => void this.choose(k), k === kind ? "is-on" : "");
			b.setAttr("role", "tab");
			b.setAttr("aria-selected", String(k === kind));
		}
		if (kind === "book") this.book.draw(wrap);
		else this.topic.draw(wrap);
	}

	private async choose(k: WriteKind): Promise<void> {
		if (k === this.kind) return;
		// what was typed in the one is in its file before the other comes up
		await (this.kind === "book" ? this.book : this.topic).leave();
		this.host.plugin.app.saveLocalStorage(KIND, k);
		if (this.writeEl?.isConnected) this.fillWrite(this.writeEl);
		this.host.repaint();
	}

	/** The step did what it is for, whatever the clock says. */
	fulfilled(id: StepId): boolean {
		if (id === "write") return this.book.fulfilled() || this.topic.fulfilled();
		if (id === "read") return this.read.fulfilled();
		if (id === "english") return this.eng.fulfilled();
		return false;
	}

	/** Keys of the step. True when the key was used. */
	key(e: KeyboardEvent, id: StepId): boolean {
		return id === "english" && this.eng.key(e);
	}

	/** Before the step is left: what was typed is written. */
	async leave(): Promise<void> {
		await Promise.all([this.book.leave(), this.topic.leave(), this.read.leave(), this.eng.leave()]);
	}

	/** The step was finished (「끝냈어요」). */
	async done(id: StepId): Promise<void> {
		if (id === "write") await this.topic.done();
		else if (id === "read") await this.read.done();
	}

	close(): void {
		this.book.close();
		this.topic.close();
		this.read.close();
		this.eng.close();
	}
}

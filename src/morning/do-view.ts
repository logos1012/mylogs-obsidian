/**
 * 「아침 시작」 2부 inside the screen. Each step is a desk of its own:
 *
 *   글쓰기    `./do-book.ts`: the chapter of the book
 *   주제 글   `./do-topic.ts`: the topic of the day in the 글쓰기 스튜디오
 *   책 읽기   `./do-read.ts`: the book, 「읽기 시작」, pages; 요약 · 내 생각 in a small window that stays above other apps
 *   영어      `./do-english.ts`: 복습 · 오늘의 패턴 · 구동사 한 묶음 · 오늘의 한 문장 · 듣기
 */

import { MapSide } from "./do-map.ts";
import type MyLogsPlugin from "../main.ts";
import { BookWrite } from "./do-book.ts";
import { EngDesk } from "./do-english.ts";
import { ReadDesk } from "./do-read.ts";
import { TopicWrite } from "./do-topic.ts";
import type { MorningDay, StepId } from "./model.ts";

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

export const IN_SCREEN: readonly StepId[] = ["write", "topic", "read", "english"];

export class DoDesk {
	private readonly book: BookWrite;
	private readonly topic: TopicWrite;
	private readonly read: ReadDesk;
	private readonly eng: EngDesk;

	/** The mind map beside 글쓰기 · 주제 글. */
	private readonly map: MapSide;

	constructor(host: DoHost) {
		this.book = new BookWrite(host);
		this.topic = new TopicWrite(host);
		this.map = new MapSide(host);
		this.book.onState = this.topic.onState = () => this.map.refresh();
		this.read = new ReadDesk(host);
		this.eng = new EngDesk(host);
	}

	draw(el: HTMLElement, id: StepId): void {
		if (id === "write" || id === "topic") {
			const wrap = el.createDiv({ cls: "mlmo-write-wrap" });
			const col = wrap.createDiv({ cls: "mlmo-write-col" });
			if (id === "write") this.book.draw(col);
			else this.topic.draw(col);
			this.map.mount(wrap, () => (id === "write" ? this.book.mapSource() : this.topic.mapSource()));
			return;
		}
		this.map.shut();
		if (id === "read") this.read.draw(el);
		else if (id === "english") this.eng.draw(el);
	}

	/** The step did what it is for, whatever the clock says. */
	/** A listening lesson is being heard (the music steps back). */
	sounding(): boolean {
		return this.eng.sounding();
	}

	fulfilled(id: StepId): boolean {
		if (id === "write") return this.book.fulfilled();
		if (id === "topic") return this.topic.fulfilled();
		if (id === "read") return this.read.fulfilled();
		if (id === "english") return this.eng.fulfilled();
		return false;
	}

	/** How far the step is by its own count (0…1); null when only the clock says. */
	progress(id: StepId): number | null {
		if (id === "english") return this.eng.progress();
		return this.fulfilled(id) ? 1 : null;
	}

	/** Keys of the step. True when the key was used. */
	key(e: KeyboardEvent, id: StepId): boolean {
		return id === "english" && this.eng.key(e);
	}

	/** Before the step is left: what was typed is written. */
	async leave(): Promise<void> {
		this.map.shut();
		await Promise.all([this.book.leave(), this.topic.leave(), this.read.leave(), this.eng.leave()]);
	}

	/** The step was finished (「끝냈어요」). */
	async done(id: StepId): Promise<void> {
		if (id === "topic") await this.topic.done();
		else if (id === "read") await this.read.done();
	}

	close(): void {
		this.map.shut();
		this.book.close();
		this.topic.close();
		this.read.close();
		this.eng.close();
	}
}

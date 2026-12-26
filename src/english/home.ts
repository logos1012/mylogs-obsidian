/**
 * 영어 스튜디오 첫 화면(현황판): a line for the day, what is left today with 「시작」, and what has piled
 * up. Every number is counted from the vault's files (`./today.ts`).
 */

import { normalizePath, TFile } from "obsidian";
import { parseLesson, lessonOfDay, type Lesson, type Registry } from "../morning/listen-model.ts";
import { T } from "../morning/strings.ts";
import { INTERVALS, stats } from "./model.ts";
import { loadActiveDays, loadRegistry, type EnglishData, type EnglishHost } from "./store.ts";
import { cheerOf, deckProgress, keyItems, streak, todayLeft, type KeyItem } from "./today.ts";

export interface Home {
	registry: Registry;
	/** Today's lesson and its 핵심 표현. */
	lesson: Lesson | null;
	keys: KeyItem[];
	days: Set<string>;
}

export async function loadHome(h: EnglishHost, d: EnglishData): Promise<Home> {
	const registry = await loadRegistry(h, d.element, d.today);
	const lesson = lessonOfDay(registry.lessons, d.today);
	const f = lesson?.note ? h.app.vault.getAbstractFileByPath(normalizePath(lesson.note)) : null;
	const note = f instanceof TFile ? parseLesson(await h.app.vault.cachedRead(f)) : null;
	return { registry, lesson, keys: note ? keyItems(note.keys, note.sentences, d.cards) : [], days: await loadActiveDays(h, d, registry) };
}

export function paintHome(body: HTMLElement, d: EnglishData, home: Home, start: () => void): void {
	const { lessons } = home.registry;
	body.createDiv({ cls: "mle-cheer", text: cheerOf(T.engCheers, d.today) });

	const left = todayLeft(d.cards, d.today, lessons, home.keys, d.summary.known + d.summary.unknown);
	const todo = body.createDiv({ cls: "mle-section" });
	todo.createEl("h3", { text: "오늘 할 것" });
	const row = (name: string, value: string, done: boolean) => {
		const r = todo.createDiv({ cls: `mle-todo${done ? " is-done" : ""}` });
		r.createSpan({ text: name });
		r.createSpan({ cls: "mle-todo-n", text: value });
	};
	if (left.asked) row("내가 궁금했던 표현", `${left.asked}개`, false);
	row(`오늘의 장면${home.lesson ? ` · ${home.lesson.title}` : ""}`, !lessons.length ? "교재 없음" : left.scene ? "남음" : "끝", !left.scene);
	if (home.keys.length) row("핵심 표현", left.keys ? `${left.keys}개` : "끝", !left.keys);
	row(left.beyond > 0 ? `복습 (한도를 넘는 ${left.beyond}장은 내일)` : "복습", left.review ? `${left.review}장` : "없음", !left.review);
	const go = todo.createEl("button", { cls: "mod-cta mle-big", text: "시작", attr: { type: "button" } });
	go.addEventListener("click", start);

	const s = stats(d.cards, d.today);
	const piled = body.createDiv({ cls: "mle-section" });
	piled.createEl("h3", { text: "쌓인 것" });
	const grid = piled.createDiv({ cls: "mle-stats" });
	const stat = (label: string, n: string) => {
		const t = grid.createDiv({ cls: "mle-stat" });
		t.createDiv({ cls: "mle-stat-n", text: n });
		t.createDiv({ cls: "mle-stat-l", text: label });
	};
	stat("프렌즈 끝낸 회차", `${lessons.filter((l) => l.heard).length} / ${lessons.length}`);
	for (const x of deckProgress(d.cards)) stat(`${x.deck} 배운 것`, `${x.learned} / ${x.total}`);
	stat("이어서 한 날", `${streak(home.days, d.today)}일`);
	stat("오늘 차례 복습", `${s.due}장`);

	const ladder = body.createDiv({ cls: "mle-section" });
	ladder.createEl("h3", { text: "단계 (다음 복습까지)" });
	const max = Math.max(1, ...s.byStep);
	s.byStep.forEach((n, i) => {
		const r = ladder.createDiv({ cls: "mle-bar-row" });
		r.createSpan({ cls: "mle-bar-l", text: `${i + 1}단계 · ${INTERVALS[i]}일` });
		const b = r.createDiv({ cls: "mle-bar" });
		b.createDiv({ cls: "mle-bar-fill" }).style.width = `${(n / max) * 100}%`;
		r.createSpan({ cls: "mle-bar-n", text: String(n) });
	});
	ladder.createDiv({ cls: "mle-muted", text: `졸업 ${s.graduated}장. 알았음이면 한 단계 위로, 몰랐음이면 한 단계 아래로. 6단계(60일)에서 알았음이면 졸업.` });
}

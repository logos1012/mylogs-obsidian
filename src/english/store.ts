/**
 * 영어 스튜디오 — vault reads and writes. Cards are found by id inside `vault.process`, so a deck edited
 * elsewhere in the meantime is never overwritten blindly.
 */

import { normalizePath, TFile, moment } from "obsidian";
import type { App } from "obsidian";
import type { MyLogsSettings } from "../settings.ts";
import { loadWheel, loadWheelCached, nowHm, setDay, wheelRoot } from "../flywheel/actions.ts";
import type { FlywheelElement } from "../flywheel/model.ts";
import { logPath } from "../flywheel/store.ts";
import { parseLogTable } from "../flywheel/ops.ts";
import { recordPath, recordSkeleton } from "../flywheel/wheel.ts";
import {
	answerFields,
	cardLines,
	DECKS,
	insertIntoMine,
	learnFields,
	minReviews,
	nextCardId,
	OUTPUT_DIR,
	parseDeck,
	readSummary,
	summaryLine,
	updateCardText,
	upsertSummary,
	type Card,
	type DaySummary,
	type DeckName,
} from "./model.ts";

export interface EnglishHost {
	app: App;
	settings: MyLogsSettings;
}

export interface EnglishData {
	element: FlywheelElement;
	cards: Card[];
	missing: DeckName[];
	today: string;
	summary: DaySummary;
}

export const todayIso = () => moment().format("YYYY-MM-DD");

/** The element whose hub says `workspace: english` (사용자: 영어 공부). */
export async function englishElement(h: EnglishHost, fresh = false): Promise<FlywheelElement | null> {
	const w = fresh ? await loadWheel(h) : await loadWheelCached(h);
	return w.elements.find((e) => e.workspace === "english" && e.status !== "폐기" && e.folder) ?? null;
}

export const deckPath = (e: FlywheelElement, deck: DeckName) => `${e.folder}/${OUTPUT_DIR}/${deck}.md`;

function fileOf(app: App, path: string): TFile | null {
	const f = app.vault.getAbstractFileByPath(normalizePath(path));
	return f instanceof TFile ? f : null;
}

export async function loadEnglish(h: EnglishHost): Promise<EnglishData | null> {
	const element = await englishElement(h);
	if (!element) return null;
	const today = todayIso();
	const cards: Card[] = [];
	const missing: DeckName[] = [];
	for (const d of DECKS) {
		const f = fileOf(h.app, deckPath(element, d));
		if (!f) {
			missing.push(d);
			continue;
		}
		cards.push(...parseDeck(d, await h.app.vault.cachedRead(f)));
	}
	const rec = fileOf(h.app, recordPath(element, today.slice(0, 7)));
	const summary = readSummary(rec ? await h.app.vault.cachedRead(rec) : null, today);
	return { element, cards, missing, today, summary };
}

async function editDeck(h: EnglishHost, e: FlywheelElement, deck: DeckName, fn: (text: string) => string): Promise<void> {
	const f = fileOf(h.app, deckPath(e, deck));
	if (!f) throw new Error(`카드 파일이 없어요: ${deckPath(e, deck)}`);
	await h.app.vault.process(f, fn);
}

/** Study a 서고 card today (it joins the review ladder at step 0). */
export async function learnCard(h: EnglishHost, e: FlywheelElement, c: Card, today = todayIso()): Promise<void> {
	await editDeck(h, e, c.deck, (t) => updateCardText(t, c.id, learnFields(today)));
}

/** Study several 서고 cards of one deck today, in one write (a group of 구동사). */
export async function learnCards(h: EnglishHost, e: FlywheelElement, deck: DeckName, ids: string[], today = todayIso()): Promise<void> {
	await editDeck(h, e, deck, (t) => ids.reduce((text, id) => updateCardText(text, id, learnFields(today)), t));
}

/** Put a card back on the 서고 (undo of 「오늘 새 카드로」). */
export async function unlearnCard(h: EnglishHost, e: FlywheelElement, c: Card): Promise<void> {
	await editDeck(h, e, c.deck, (t) => updateCardText(t, c.id, { learned: null, step: null, next: null }));
}

/**
 * 알았음 / 몰랐음: the card moves on the ladder, today's 기록 line counts it, and when the count reaches
 * the hub's `최소:: 복습 N장` the 수행 표 gets its `x` (AGENTS 「2-2」 8·9). Returns the new count.
 */
export async function answerCard(h: EnglishHost, e: FlywheelElement, c: Card, known: boolean, newToday: number, today = todayIso()): Promise<{ reviewed: number; checked: boolean }> {
	await editDeck(h, e, c.deck, (t) => updateCardText(t, c.id, answerFields(c, known, today)));
	const path = recordPath(e, today.slice(0, 7));
	const f = fileOf(h.app, path);
	let s: DaySummary = { known: 0, unknown: 0 };
	const bump = (text: string) => {
		s = readSummary(text, today);
		s = known ? { ...s, known: s.known + 1 } : { ...s, unknown: s.unknown + 1 };
		return upsertSummary(text, today, summaryLine(s, newToday));
	};
	if (f) await h.app.vault.process(f, bump);
	else {
		const dir = path.slice(0, path.lastIndexOf("/"));
		if (!h.app.vault.getAbstractFileByPath(dir)) await h.app.vault.createFolder(dir);
		await h.app.vault.create(path, bump(recordSkeleton(e, today.slice(0, 7))));
	}
	const reviewed = s.known + s.unknown;
	const min = minReviews(e.fields["최소"]);
	let checked = false;
	if (min !== null && reviewed >= min && !(await checkedToday(h, e, today))) {
		await setDay(h, e, today, "x", `영어 스튜디오 복습 ${reviewed}장 (${nowHm()})`);
		checked = true;
	}
	return { reviewed, checked };
}

async function checkedToday(h: EnglishHost, e: FlywheelElement, today: string): Promise<boolean> {
	const f = fileOf(h.app, logPath(wheelRoot(h.settings), today.slice(0, 7)));
	if (!f) return false;
	const table = parseLogTable(await h.app.vault.read(f));
	return table.get(today.slice(8, 10))?.get(e.id) === "x";
}

/** A new 「영어로 뭐라고 해?」 card in `내 말` (learned today). Returns its id. */
export async function addAskedCard(h: EnglishHost, e: FlywheelElement, front: string, back: string, notes: string[], today = todayIso(), from?: string): Promise<string> {
	if (!front.trim() || !back.trim()) throw new Error("한국어와 영어가 모두 있어야 카드가 돼요.");
	const d = await loadEnglish(h);
	const id = nextCardId(d?.cards ?? [], today);
	const lines = cardLines(front, back, notes, id, today, from);
	const path = deckPath(e, "내 말");
	const f = fileOf(h.app, path);
	if (f) await h.app.vault.process(f, (t) => insertIntoMine(t, today, lines));
	else await h.app.vault.create(path, insertIntoMine(`---\ntype: english-deck\ndeck: 내 말\nupdated: ${today}\n---\n# 내 말\n`, today, lines));
	return id;
}

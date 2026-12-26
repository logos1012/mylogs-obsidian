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
	isLibrary,
	learnFields,
	minReviews,
	nextCardId,
	OPTIONAL_DECKS,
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
import { parseRegistry, type Registry, REGISTRY_FILE, withHeard } from "../morning/listen-model.ts";
import { activeDays, findSame, HEARD_FROM } from "./today.ts";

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
			if (!OPTIONAL_DECKS.includes(d)) missing.push(d);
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
	// a sentence or a phrase kept while listening is not written twice
	const have = from === HEARD_FROM ? findSame(d?.cards ?? [], back) : null;
	if (have) return have.id;
	const id = nextCardId(d?.cards ?? [], today);
	const lines = cardLines(front, back, notes, id, today, from);
	const path = deckPath(e, "내 말");
	const f = fileOf(h.app, path);
	if (f) await h.app.vault.process(f, (t) => insertIntoMine(t, today, lines));
	else await h.app.vault.create(path, insertIntoMine(`---\ntype: english-deck\ndeck: 내 말\nupdated: ${today}\n---\n# 내 말\n`, today, lines));
	return id;
}

/**
 * 「익혔어요」 on an expression of the lesson: the card of the same English is studied (a 서고 one joins
 * the ladder), else a new `(from:: 듣기)` card of 「내 말」 is made, learned today.
 */
export async function learnExpression(h: EnglishHost, e: FlywheelElement, front: string, back: string, notes: string[], today = todayIso()): Promise<void> {
	const have = findSame((await loadEnglish(h))?.cards ?? [], back);
	if (!have) await addAskedCard(h, e, front, back, notes, today, HEARD_FROM);
	else if (isLibrary(have)) await learnCard(h, e, have, today);
}

// ── 듣기 목록: which lessons are finished (`(heard:: …)` on the lesson's line) ──

/** Marks that could not be written to the list yet, kept on this device: id → day. */
const PENDING = "mylogs-heard-pending";
/** Ids already moved out of the old settings (the web gets them from its server again and again). */
const MOVED = "mylogs-heard-moved";

interface Local {
	loadLocalStorage?: (k: string) => unknown;
	saveLocalStorage?: (k: string, v: unknown) => void;
}
const local = (h: EnglishHost) => h.app as unknown as Local;
const pendingOf = (h: EnglishHost): Record<string, string> => ({ ...(local(h).loadLocalStorage?.(PENDING) as Record<string, string> | null) });
const registryPath = (e: FlywheelElement) => `${e.folder}/${REGISTRY_FILE}`;

/** Write the marks; false when the list could not be written. */
async function writeHeard(h: EnglishHost, f: TFile, marks: [string, string][]): Promise<boolean> {
	try {
		await h.app.vault.process(f, (t) => marks.reduce((text, [id, day]) => withHeard(text, id, day), t));
		return true;
	} catch (e) {
		console.warn("[MyLogs] 듣기 목록", e);
		return false;
	}
}

/**
 * The 0.98–0.103 plugin kept the finished lessons in its settings (`morning.heard`). Once, they are
 * written into the list with the day the morning's record says, else the day before, and the settings
 * let them go.
 */
async function moveHeard(h: EnglishHost, f: TFile, r: Registry, today: string): Promise<void> {
	const old = h.settings.morning?.heard ?? [];
	if (!old.length) return;
	const moved = new Set((local(h).loadLocalStorage?.(MOVED) as string[] | null) ?? []);
	const there = new Map(r.lessons.map((l) => [l.id, l]));
	const days = Object.entries(h.settings.morningDays ?? {});
	const before = new Date(`${today}T00:00:00Z`);
	before.setUTCDate(before.getUTCDate() - 1);
	const marks = old
		.filter((id) => !moved.has(id) && there.has(id) && !there.get(id)!.heard)
		.map((id): [string, string] => [id, days.find(([, d]) => d.eng?.heard && d.eng.clip === id)?.[0] ?? before.toISOString().slice(0, 10)]);
	if (marks.length && !(await writeHeard(h, f, marks))) return;
	const done = old.filter((id) => there.has(id));
	if (!done.length) return;
	local(h).saveLocalStorage?.(MOVED, [...new Set([...moved, ...done])]);
	h.settings.morning.heard = old.filter((id) => !there.has(id));
	await (h as { saveSettingsQuiet?: () => Promise<void> }).saveSettingsQuiet?.();
}

/** The list of lessons, with the marks this device still holds. */
export async function loadRegistry(h: EnglishHost, e: FlywheelElement, today = todayIso()): Promise<Registry> {
	const f = fileOf(h.app, registryPath(e));
	if (!f) return { lessons: [], queue: [] };
	await moveHeard(h, f, parseRegistry(await h.app.vault.cachedRead(f)), today);
	const waiting = Object.entries(pendingOf(h));
	if (waiting.length && (await writeHeard(h, f, waiting))) local(h).saveLocalStorage?.(PENDING, {});
	const r = parseRegistry(await h.app.vault.cachedRead(f));
	const still = pendingOf(h);
	return { ...r, lessons: r.lessons.map((l) => (l.heard || !still[l.id] ? l : { ...l, heard: still[l.id] })) };
}

/** The lesson is finished. When the list cannot be written, the mark waits on this device. */
export async function markHeard(h: EnglishHost, e: FlywheelElement, id: string, today = todayIso()): Promise<void> {
	const f = fileOf(h.app, registryPath(e));
	if (f && (await writeHeard(h, f, [[id, today]]))) return;
	local(h).saveLocalStorage?.(PENDING, { ...pendingOf(h), [id]: today });
}

/** The days something was studied, from the cards, the list and the month records (newest first, while they reach). */
export async function loadActiveDays(h: EnglishHost, d: EnglishData, registry: Registry): Promise<Set<string>> {
	const records: string[] = [];
	const month = new Date(`${d.today.slice(0, 7)}-01T00:00:00Z`);
	for (let i = 0; i < 24; i++) {
		const f = fileOf(h.app, recordPath(d.element, month.toISOString().slice(0, 7)));
		if (f) records.push(await h.app.vault.cachedRead(f));
		else if (i > 1) break;
		month.setUTCMonth(month.getUTCMonth() - 1);
	}
	return activeDays(d.cards, registry.lessons, records);
}

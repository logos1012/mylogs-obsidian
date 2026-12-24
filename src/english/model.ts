/**
 * 영어 스튜디오 (F-10 영어 공부, `workspace: english`, Flywheel AGENTS 「2-2」) — pure parts:
 * card decks, the review ladder (1·3·7·14·30·60일), today's queue, new cards, the quiz.
 *
 * A card is one top-level list line with `(card:: id)`; the first indented line under it is the back
 * (English), the rest are notes. No `learned` = 서고 (not studied yet).
 */

export const DECKS = ["내 말", "패턴", "구동사"] as const;
export type DeckName = (typeof DECKS)[number];
/** Days to the next review, by step (0…5). Passing step 5 = 졸업. */
export const INTERVALS = [1, 3, 7, 14, 30, 60];
export const GRADUATED = "졸업";
export const DAILY_NEW = 3;
export const DAILY_REVIEW_CAP = 30;
export const OUTPUT_DIR = "02 산출물";

export interface Card {
	deck: DeckName;
	id: string;
	front: string;
	back: string;
	notes: string[];
	learned?: string;
	step?: number | typeof GRADUATED;
	next?: string;
	from?: string;
	/** `##` heading the card sits under ("" = none). */
	section: string;
	/** `> ` lines under the same `##` heading (패턴: 예문 · 팁) — shown when the card is opened. */
	sectionNotes: string[];
	/** 0-based line of the card in its file (a hint; writes find the card by id). */
	line: number;
}

const FIELD_RE = () => /\(\s*([A-Za-z_][\w-]*)\s*::\s*([^)]*?)\s*\)/g;
const FIELD_ORDER = ["card", "learned", "step", "next", "from"];
const SUB_RE = /^(?:\t|\s{2,})[-*+]\s+(.*)$/;

function fieldsOf(line: string): [string, string][] {
	return [...line.matchAll(FIELD_RE())].map((m) => [m[1], m[2].trim()]);
}
function frontOf(line: string): string {
	return line.replace(/^[-*+]\s+/, "").replace(FIELD_RE(), "").replace(/\s+/g, " ").trim();
}

export function parseDeck(deck: DeckName, text: string | null): Card[] {
	if (!text) return [];
	const lines = text.split(/\r?\n/);
	const out: Card[] = [];
	const quotes = new Map<string, string[]>();
	let section = "";
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i];
		const h = /^##\s+(.+?)\s*$/.exec(l);
		if (h) section = h[1];
		const qt = /^>\s?(.*)$/.exec(l);
		if (qt && qt[1].trim()) {
			const list = quotes.get(section) ?? [];
			list.push(qt[1].trim());
			quotes.set(section, list);
		}
		if (!/^[-*+]\s/.test(l) || !/\(\s*card\s*::/.test(l)) continue;
		const f = new Map(fieldsOf(l));
		const subs: string[] = [];
		for (let j = i + 1; j < lines.length; j++) {
			const m = SUB_RE.exec(lines[j]);
			if (!m) break;
			subs.push(m[1].trim());
		}
		const stepRaw = f.get("step");
		const step = stepRaw === undefined || stepRaw === "" ? undefined : stepRaw === GRADUATED ? GRADUATED : Number.isFinite(Number(stepRaw)) ? Math.max(0, Math.min(5, Math.trunc(Number(stepRaw)))) : undefined;
		out.push({
			deck,
			id: f.get("card") ?? "",
			front: frontOf(l),
			back: subs[0] ?? "",
			notes: subs.slice(1),
			learned: f.get("learned") || undefined,
			step,
			next: f.get("next") || undefined,
			from: f.get("from") || undefined,
			section,
			sectionNotes: [],
			line: i,
		});
	}
	for (const c of out) c.sectionNotes = quotes.get(c.section) ?? [];
	return out;
}

/** Set (string) or remove (null) inline fields on a card line; the front text is kept as written. */
export function setFields(line: string, set: Record<string, string | null>): string {
	const indent = /^\s*[-*+]\s+/.exec(line)?.[0] ?? "- ";
	const front = frontOf(line);
	const fields = new Map(fieldsOf(line));
	for (const [k, v] of Object.entries(set)) {
		if (v === null) fields.delete(k);
		else fields.set(k, v);
	}
	const keys = [...FIELD_ORDER.filter((k) => fields.has(k)), ...[...fields.keys()].filter((k) => !FIELD_ORDER.includes(k))];
	return `${indent}${front}${keys.map((k) => ` (${k}:: ${fields.get(k)})`).join("")}`;
}

export function addDays(iso: string, n: number): string {
	const d = new Date(`${iso}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

export const isLibrary = (c: Card) => !c.learned;
export const isGraduated = (c: Card) => c.step === GRADUATED;
export function isDue(c: Card, today: string): boolean {
	return !!c.learned && typeof c.step === "number" && !!c.next && c.next <= today;
}

/** Fields after studying a 서고 card (or a new 「영어로 뭐라고 해?」 card) today. */
export function learnFields(today: string): Record<string, string> {
	return { learned: today, step: "0", next: addDays(today, INTERVALS[0]) };
}

/** 알았음: one step up (step 5 → 졸업). 몰랐음: one step down (not below 0). Counted from today. */
export function answerFields(c: Pick<Card, "step">, known: boolean, today: string): Record<string, string | null> {
	const s = typeof c.step === "number" ? c.step : 0;
	if (known && s >= INTERVALS.length - 1) return { step: GRADUATED, next: null };
	const ns = known ? s + 1 : Math.max(0, s - 1);
	return { step: String(ns), next: addDays(today, INTERVALS[ns]) };
}

const deckRank = (d: DeckName) => DECKS.indexOf(d);

/** Today's reviews: due cards, oldest `next` first, at most the cap minus what was already reviewed. */
export function reviewQueue(cards: Card[], today: string, reviewedToday: number, cap = DAILY_REVIEW_CAP): Card[] {
	return cards
		.filter((c) => isDue(c, today))
		.sort((a, b) => a.next!.localeCompare(b.next!) || deckRank(a.deck) - deckRank(b.deck) || a.line - b.line)
		.slice(0, Math.max(0, cap - reviewedToday));
}

/**
 * Today's new cards: the ones already learned today (asked cards first) and, while slots are left,
 * 서고 cards taken in turn from 내 말 → 패턴 → 구동사 (each from the top of its file).
 */
export function newCards(cards: Card[], today: string, n = DAILY_NEW): { learned: Card[]; candidates: Card[] } {
	const learned = cards.filter((c) => c.learned === today);
	const slots = Math.max(0, n - learned.length);
	const queues = DECKS.map((d) => cards.filter((c) => c.deck === d && isLibrary(c)).sort((a, b) => a.line - b.line));
	const candidates: Card[] = [];
	for (let round = 0; candidates.length < slots && queues.some((q) => q.length > round); round++) {
		for (const q of queues) {
			if (candidates.length >= slots) break;
			if (q[round]) candidates.push(q[round]);
		}
	}
	return { learned, candidates };
}

export function stats(cards: Card[], today: string): { library: number; studying: number; graduated: number; due: number; byStep: number[] } {
	const byStep = INTERVALS.map(() => 0);
	let studying = 0;
	for (const c of cards) if (c.learned && typeof c.step === "number") { studying++; byStep[c.step]++; }
	return { library: cards.filter(isLibrary).length, studying, graduated: cards.filter(isGraduated).length, due: cards.filter((c) => isDue(c, today)).length, byStep };
}

/** `E-YYYYMMDD-N`, N one past the highest of that day in every deck. */
export function nextCardId(cards: Card[], today: string): string {
	const pre = `E-${today.replace(/-/g, "")}-`;
	let max = 0;
	for (const c of cards) if (c.id.startsWith(pre)) max = Math.max(max, Number(c.id.slice(pre.length)) || 0);
	return `${pre}${max + 1}`;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A new 「영어로 뭐라고 해?」 card, learned today. */
export function cardLines(front: string, back: string, notes: string[], id: string, today: string, from = "물어보기"): string[] {
	const head = setFields(`- ${oneLine(front)}`, { card: id, ...learnFields(today), from });
	return [head, `  - ${oneLine(back)}`, ...notes.map(oneLine).filter(Boolean).map((n) => `  - ${n}`)];
}

/** Add card lines to `내 말` under `## YYYY-MM` (made at the end if missing). */
export function insertIntoMine(text: string, today: string, add: string[]): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.replace(/\s+$/, "").split(/\r?\n/);
	const head = `## ${today.slice(0, 7)}`;
	const at = lines.findIndex((l) => l.trim() === head);
	if (at < 0) return [...lines, "", head, "", ...add].join(eol) + eol;
	let end = at + 1;
	while (end < lines.length && !/^#{1,2}\s/.test(lines[end])) end++;
	while (end > at + 1 && !lines[end - 1].trim()) end--;
	lines.splice(end, 0, ...add);
	return lines.join(eol) + eol;
}

/** Replace the card line found by id (the line text after `set`). Throws if the card is gone. */
export function updateCardText(text: string, id: string, set: Record<string, string | null>): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.split(/\r?\n/);
	const i = lines.findIndex((l) => /^[-*+]\s/.test(l) && new Map(fieldsOf(l)).get("card") === id);
	if (i < 0) throw new Error(`카드를 찾지 못했어요: ${id}. 파일이 바뀌었으면 다시 열어 주세요.`);
	lines[i] = setFields(lines[i], set);
	return lines.join(eol);
}

// ── 하루 기록 한 줄 (그 요소 그달 기록의 날짜 칸, AGENTS 「2-2」 8) ──

export const SUMMARY_PREFIX = "영어 스튜디오:";
export interface DaySummary { known: number; unknown: number }

export function summaryLine(s: DaySummary, newCount: number): string {
	return `- ${SUMMARY_PREFIX} 복습 ${s.known + s.unknown}장(알았음 ${s.known} · 몰랐음 ${s.unknown}), 새 카드 ${newCount}장`;
}

function dayBlock(lines: string[], date: string): { head: number; end: number } | null {
	const head = lines.findIndex((l) => l.trim() === `### ${date}` || l.startsWith(`### ${date} `));
	if (head < 0) return null;
	let end = head + 1;
	while (end < lines.length && !/^#{1,3}\s/.test(lines[end])) end++;
	return { head, end };
}

export function readSummary(text: string | null, date: string): DaySummary {
	if (!text) return { known: 0, unknown: 0 };
	const lines = text.split(/\r?\n/);
	const b = dayBlock(lines, date);
	if (!b) return { known: 0, unknown: 0 };
	for (let i = b.head + 1; i < b.end; i++) {
		if (!lines[i].startsWith(`- ${SUMMARY_PREFIX}`)) continue;
		const m = /알았음\s*(\d+)\s*·\s*몰랐음\s*(\d+)/.exec(lines[i]);
		if (m) return { known: Number(m[1]), unknown: Number(m[2]) };
	}
	return { known: 0, unknown: 0 };
}

/** Put the summary line in the `### date` block (replacing the old one, else at the block's end). */
export function upsertSummary(text: string, date: string, line: string, prefix: string = SUMMARY_PREFIX): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const lines = text.replace(/\s+$/, "").split(/\r?\n/);
	const b = dayBlock(lines, date);
	if (b) {
		for (let i = b.head + 1; i < b.end; i++) {
			if (lines[i].startsWith(`- ${prefix}`)) {
				lines[i] = line;
				return lines.join(eol) + eol;
			}
		}
		let end = b.end;
		while (end > b.head + 1 && !lines[end - 1].trim()) end--;
		lines.splice(end, 0, line);
		return lines.join(eol) + eol;
	}
	const heads = lines.map((l, i) => ({ i, d: /^### (\d{4}-\d{2}-\d{2})/.exec(l)?.[1] })).filter((h) => h.d);
	const after = heads.find((h) => (h.d as string) > date);
	if (after) lines.splice(after.i, 0, `### ${date}`, line, "");
	else lines.push("", `### ${date}`, line);
	return lines.join(eol) + eol;
}

/** `최소:: 복습 3장` → 3 (null when the 최소 is not a review count). */
export function minReviews(minField: string | undefined): number | null {
	const m = /복습\s*(\d+)\s*장/.exec(minField ?? "");
	return m ? Number(m[1]) : null;
}

// ── 퀴즈 (AGENTS 「2-2」 11): random, nothing is written ──

export type QuizKind = "speak" | "choice" | "blank";
export interface QuizQuestion {
	kind: QuizKind;
	card: Card;
	/** choice: four English options (one is `card.back`). */
	options?: string[];
	/** blank: the sentence with the phrase replaced by 「＿＿＿」, and the hidden words. */
	sentence?: string;
	answer?: string;
}

export type Rand = () => number;

export function shuffle<T>(xs: T[], rnd: Rand): T[] {
	const a = [...xs];
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(rnd() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A sentence and the phrase (구동사) in it, for a fill-in-the-blank question; null if none fits. */
export function blankOf(c: Card): { sentence: string; answer: string } | null {
	const pairs: { phrase: string; sentence: string }[] = [];
	if (c.deck === "구동사") {
		for (const n of c.notes) {
			const m = /^예:\s*(.+?)(?:\s*\([^)]*\))?\s*$/.exec(n);
			if (m) pairs.push({ phrase: c.back, sentence: m[1] });
		}
	} else {
		for (const n of c.notes) {
			const m = /^([A-Za-z][A-Za-z' -]*?)\s+—\s+/.exec(n);
			if (m) pairs.push({ phrase: m[1].trim(), sentence: c.back });
		}
	}
	for (const p of pairs) {
		if (p.phrase.split(/\s+/).length < 2 && c.deck !== "구동사") continue;
		const re = new RegExp(`\\b${p.phrase.split(/\s+/).map(escapeRe).join("\\s+")}\\b`, "i");
		const m = re.exec(p.sentence);
		if (m) return { sentence: p.sentence.slice(0, m.index) + "＿＿＿" + p.sentence.slice(m.index + m[0].length), answer: m[0] };
	}
	return null;
}

export function normalizeAnswer(s: string): string {
	return s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
}

/** `n` random questions from studied cards (졸업 included); 서고 cards fill in while there are too few. */
export function buildQuiz(cards: Card[], n: number, rnd: Rand): QuizQuestion[] {
	const usable = cards.filter((c) => c.front && c.back);
	const studied = shuffle(usable.filter((c) => !isLibrary(c)), rnd);
	const pool = studied.length >= n ? studied.slice(0, n) : [...studied, ...shuffle(usable.filter(isLibrary), rnd).slice(0, n - studied.length)];
	return pool.map((card) => {
		const kinds: QuizKind[] = ["speak"];
		const others = [...new Set(usable.filter((c) => c.deck === card.deck && c.back !== card.back).map((c) => c.back))];
		if (others.length >= 3) kinds.push("choice");
		const blank = blankOf(card);
		if (blank) kinds.push("blank");
		const kind = kinds[Math.floor(rnd() * kinds.length)];
		if (kind === "choice") return { kind, card, options: shuffle([card.back, ...shuffle(others, rnd).slice(0, 3)], rnd) };
		if (kind === "blank" && blank) return { kind, card, sentence: blank.sentence, answer: blank.answer };
		return { kind: "speak", card };
	});
}

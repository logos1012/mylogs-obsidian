/**
 * 구동사 한 묶음: three to five 서고 cards that go together (the same verb, else the same particle),
 * taken from the top of the deck, so the easy ones come first and the same state gives the same group.
 * Nothing is written in the deck for it. Pure module.
 */

import { isLibrary, type Card } from "./model.ts";

export const GROUP_MIN = 3;
export const GROUP_MAX = 4;
const DECK = "구동사";

const words = (back: string) =>
	back
		.toLowerCase()
		.replace(/\([^)]*\)/g, " ")
		.split(/[^a-z']+/)
		.filter((w) => w && !/^(someone|something|sb|sth|somebody|one's|oneself)$/.test(w));

/** 「back someone up」 → back */
export const verbOf = (back: string) => words(back)[0] ?? "";
/** 「back someone up」 → up */
export const particleOf = (back: string) => {
	const w = words(back);
	return w.length > 1 ? w[w.length - 1] : "";
};

export interface PhrasalGroup {
	/** 「back」 or 「~ up」; "" when the cards only follow each other in the deck. */
	key: string;
	cards: Card[];
	/** These were studied today already. */
	done: boolean;
}

/** Today's group: the 구동사 cards studied today when there are any, else the next ones of the 서고. */
export function phrasalGroup(cards: Card[], today: string): PhrasalGroup | null {
	const deck = cards.filter((c) => c.deck === DECK).sort((a, b) => a.line - b.line);
	const learned = deck.filter((c) => c.learned === today);
	if (learned.length) return { key: keyOf(learned), cards: learned.slice(0, GROUP_MAX + 1), done: true };
	const lib = deck.filter(isLibrary);
	const first = lib[0];
	if (!first) return null;
	const verb = verbOf(first.back);
	let group = lib.filter((c) => verbOf(c.back) === verb).slice(0, GROUP_MAX);
	if (group.length < GROUP_MIN) {
		const p = particleOf(first.back);
		const more = p ? lib.filter((c) => !group.includes(c) && particleOf(c.back) === p) : [];
		group = [...group, ...more].slice(0, GROUP_MIN);
	}
	if (group.length < GROUP_MIN) group = [...group, ...lib.filter((c) => !group.includes(c))].slice(0, GROUP_MIN);
	return { key: keyOf(group), cards: group, done: false };
}

function keyOf(cards: Card[]): string {
	const verbs = new Set(cards.map((c) => verbOf(c.back)));
	if (verbs.size === 1) return [...verbs][0];
	const parts = new Set(cards.map((c) => particleOf(c.back)));
	return parts.size === 1 && [...parts][0] ? `~ ${[...parts][0]}` : "";
}

/** The notes of a card that say how it feels (이미지 · 감각), then the rest. */
export function feelNotes(c: Card): { feel: string[]; examples: string[]; tips: string[] } {
	const feel: string[] = [];
	const examples: string[] = [];
	const tips: string[] = [];
	for (const n of c.notes) {
		if (/^(이미지|감각)\s*:/.test(n)) feel.push(n);
		else if (/^예\s*:/.test(n)) examples.push(n.replace(/^예\s*:\s*/, ""));
		else if (/^팁\s*:/.test(n)) tips.push(n.replace(/^팁\s*:\s*/, ""));
	}
	return { feel, examples, tips };
}

// ── 빈칸: a sentence of the card with the 구동사 taken out, whatever form it is in ──

const PAST: Record<string, string> = {
	be: "am|is|are|was|were|been|being", break: "broke|broken", bring: "brought", blow: "blew|blown", buy: "bought", catch: "caught", come: "came", cut: "cut", do: "does|did|done", draw: "drew|drawn", drive: "drove|driven", eat: "ate|eaten",
	fall: "fell|fallen", feel: "felt", fight: "fought", find: "found", get: "got|gotten", give: "gave|given", go: "goes|went|gone", grow: "grew|grown", hang: "hung", have: "has|had", hear: "heard", hold: "held", keep: "kept",
	know: "knew|known", lay: "laid", lead: "led", leave: "left", let: "let", lie: "lay|lain|lying", lose: "lost", make: "made", meet: "met", pay: "paid", put: "put", run: "ran", say: "said", see: "saw|seen", sell: "sold", send: "sent",
	set: "set", shut: "shut", sit: "sat", sleep: "slept", speak: "spoke|spoken", stand: "stood", stick: "stuck", take: "took|taken", tell: "told", think: "thought", throw: "threw|thrown", wake: "woke|woken", wear: "wore|worn", win: "won", write: "wrote|written",
};
const HOLE = /^(someone|something|sb|sth|somebody|one's|oneself|somewhere)$/;
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A pattern that finds the 구동사 in a sentence: the verb in any form, a few words where the card says someone/something. */
export function phraseRe(back: string): RegExp | null {
	const w = back.toLowerCase().replace(/\([^)]*\)/g, " ").split(/[^a-z']+/).filter(Boolean);
	if (w.length < 2 || HOLE.test(w[0])) return null;
	const v = w[0];
	const stem = v.length > 3 && /[ey]$/.test(v) ? v.slice(0, -1) : v;
	const verb = `(?:${reEsc(stem)}[a-z]*${PAST[v] ? `|${PAST[v]}` : ""})`;
	const rest = w.slice(1).map((t) => (HOLE.test(t) ? "(?:[A-Za-z']+\\s+){1,3}?" : `${reEsc(t)}\\s+`));
	return new RegExp(`\\b${verb}\\s+${rest.join("")}`.replace(/\\s\+$/, "\\b"), "i");
}

/** `I gave up. (포기했어.)` → the sentence and its meaning (the parentheses with Korean in them). */
export function splitExample(s: string): { en: string; ko: string } {
	const at = s.search(/\s*\((?=[^)]*[가-힣])/);
	return at > 0 ? { en: s.slice(0, at).trim(), ko: s.slice(at).trim().replace(/^\(|\)$/g, "") } : { en: s.trim(), ko: "" };
}

/** The first example the phrase is found in, and where. */
function blankAt(c: Card): { i: number; en: string; m: RegExpExecArray } | null {
	const re = phraseRe(c.back);
	if (!re) return null;
	for (const [i, s] of feelNotes(c).examples.entries()) {
		const { en } = splitExample(s);
		const m = re.exec(en);
		if (m) return { i, en, m };
	}
	return null;
}

/** A sentence of the card's own examples with the phrase hidden, and what was hidden. */
export function groupBlank(c: Card): { sentence: string; answer: string } | null {
	const b = blankAt(c);
	return b ? { sentence: `${b.en.slice(0, b.m.index)}＿＿＿${b.en.slice(b.m.index + b.m[0].length)}`, answer: b.m[0] } : null;
}

/**
 * The examples shown on a card. Before the blanks are checked, the one the blank is made of is held
 * back (it is the answer), unless the card has no other.
 */
export function shownExamples(c: Card, checked: boolean): { en: string; ko: string }[] {
	const all = feelNotes(c).examples;
	const held = checked || all.length < 2 ? -1 : (blankAt(c)?.i ?? -1);
	return all.filter((_, i) => i !== held).map(splitExample);
}

const norm = (s: string) => s.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z' ]+/g, " ").replace(/\s+/g, " ").trim();
/** Right when it is what was hidden, or the phrase as the card has it. */
export const blankRight = (typed: string, answer: string, back: string) => !!norm(typed) && (norm(typed) === norm(answer) || norm(typed) === norm(back));

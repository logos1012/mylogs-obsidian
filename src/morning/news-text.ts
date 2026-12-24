/**
 * Prose of a news note, cut into pieces that are easy on the eye. Nothing is worked out here: a
 * figure or a date is only ever a piece of the sentence it stands in, letter for letter.
 *
 * Pure module (no Obsidian imports).
 */

/** Sentences; never cut inside brackets or quotes. ①②③ start one of their own. */
export function sentences(s: string): string[] {
	const out: string[] = [];
	let from = 0;
	let depth = 0;
	let quoted = false;
	const cut = (to: number) => {
		const t = s.slice(from, to).trim();
		if (t) out.push(t);
		from = to;
	};
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if ("([「『“".includes(c)) depth++;
		else if (")]」』”".includes(c)) depth = Math.max(0, depth - 1);
		else if (c === '"') quoted = !quoted;
		else if (/[①-⑨]/.test(c) && !depth && !quoted) cut(i);
		if (!/[.!?]/.test(c) || depth || quoted) continue;
		if (i + 1 < s.length && !/\s/.test(s[i + 1])) continue;
		// `1. ` and `vs. ` end nothing
		if (c === "." && (/(?:^|\s)\d{1,2}$/.test(s.slice(from, i)) || /\b(?:vs|Mr|Ms|Dr|St|No|U\.S)$/i.test(s.slice(0, i)))) continue;
		cut(i + 1);
	}
	cut(s.length);
	return out;
}

const NUM = String.raw`\d[\d,]*(?:\.\d+)?`;
const BIG = String.raw`(?:(?:조|억|만|천)\s?(?:\d[\d,]*)?)*`;
const UNIT = String.raw`(?:%p|%|퍼센트|원(?![전칙래])|달러|엔(?![진비])|유로|위안|명(?!확)|곳|건(?!설)|개(?![월년])|배(?![터경열송])|가구|(?<=\d{3}|[만천억]\s?)대(?![학표])|채(?!널)|톤|배럴|종(?![로전])|[TGMk]Wh?(?![A-Za-z])|ms(?![A-Za-z])|(?:년|개월|주|일|달) (?:만(?!큼)|연속))`;
const FIGURE = new RegExp(String.raw`(?<![\d.,A-Za-z])[-+]?${NUM}(?:[~∼]${NUM})?${BIG}\s?${UNIT}`, "g");

/** Amounts as they are written (`750억달러`, `42.5%`), with where they stand. Dates and names are not amounts. */
export function figures(s: string): { text: string; at: number }[] {
	return [...s.matchAll(FIGURE)].map((m) => ({ text: m[0], at: m.index }));
}

/** The figure to set beside a sentence, "" when it has none. Asides in brackets come last. */
export function mainFigure(s: string): string {
	const all = figures(s);
	const open = all.filter((f) => (s.slice(0, f.at).match(/\(/g)?.length ?? 0) === (s.slice(0, f.at).match(/\)/g)?.length ?? 0));
	const list = open.length ? open : all;
	// 「5000명 수준에서 8500명으로」: what it became
	const i = list.findIndex((f, k) => k + 1 < list.length && /^\s?(?:수준)?에서\s/.test(s.slice(f.at + f.text.length)));
	return (i < 0 ? list[0] : list[i + 1])?.text ?? "";
}

/** The date a sentence starts from (`12월 10일`, `어제`), "" when it has none near its beginning. */
export function startDate(s: string): string {
	return /^(?:[^\d.]{0,14}?)((?:20\d{2}년\s)?\d{1,2}월(?:\s\d{1,2}일)?|20\d{2}년|20\d{2}-\d{2}-\d{2}|어제|오늘|지난해|올해)/.exec(s)?.[1] ?? "";
}

/** `[단독] 제목` → its mark and the rest. */
export function splitMark(title: string): { mark: string; title: string } {
	const m = /^\s*[[(]([^\])]{1,10})[\])]\s*(\S.*)$/.exec(title);
	return m ? { mark: m[1].trim(), title: m[2] } : { mark: "", title };
}
/** `누가 무엇을 — 덧붙임` */
export function splitDash(title: string): { head: string; rest: string } {
	const m = /^(.{4,}?)\s+[—–]\s+(.+)$/.exec(title);
	return m ? { head: m[1], rest: m[2] } : { head: title, rest: "" };
}

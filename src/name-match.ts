/**
 * Finding by name: a title typed roughly still finds the book. Spacing, case, punctuation and the
 * form of Hangul (Google Drive hands file names back decomposed, NFD) do not matter; a part of the
 * name is enough; one or two letters may be wrong.
 *
 * Pure module.
 */

/** The name with everything that may differ taken away: NFC, lower case, letters and digits only. */
export const foldName = (s: string): string => s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Lone consonants and vowels at the end: a syllable still being typed (「사피엔ㅅ」). */
const typing = (s: string) => s.replace(/[\u3131-\u318E]+$/, "");

/** The fewest changes that turn `q` into some part of `text`. */
function partDistance(q: string, text: string): number {
	let row = new Array<number>(text.length + 1).fill(0);
	for (let i = 1; i <= q.length; i++) {
		const next = [i];
		for (let j = 1; j <= text.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (q[i - 1] === text[j - 1] ? 0 : 1));
		row = next;
	}
	return Math.min(...row);
}

/** Wrong letters forgiven for a word of that many syllables (or latin letters). */
const forgiven = (n: number) => (n >= 7 ? 2 : n >= 3 ? 1 : 0);

/**
 * How well `query` finds `name`: 0 = not at all, 100 = the same name. A typo is counted both by
 * syllable and by jamo (「습괸」 for 「습관」 is one vowel).
 */
export function nameScore(query: string, name: string): number {
	const n = foldName(name);
	let q = foldName(query);
	if (!q || !n) return 0;
	if (q === n) return 100;
	q = foldName(typing(q)) || q;
	if (n.startsWith(q)) return 90;
	if (n.includes(q)) return 80;
	// the whole name and more (a subtitle typed after it)
	if (n.length >= 2 && q.includes(n)) return 70;
	const words = query.normalize("NFC").toLowerCase().split(/\s+/).map(foldName).filter(Boolean);
	if (words.length > 1 && words.every((w) => n.includes(w))) return 65;
	const allow = forgiven(q.length);
	if (!allow) return 0;
	const bySyllable = partDistance(q, n);
	if (bySyllable <= allow) return 60 - bySyllable * 5;
	// by jamo: the same number of slips, each smaller than a syllable
	const jq = q.normalize("NFD");
	const byJamo = partDistance(jq, n.normalize("NFD"));
	return jq.length >= 6 && byJamo <= allow ? 45 - byJamo * 5 : 0;
}

/** The items found by `query`, the best first (ties keep their order). */
export function findByName<T>(items: readonly T[], query: string, name: (x: T) => string): T[] {
	return items
		.map((x, i) => ({ x, i, s: nameScore(query, name(x)) }))
		.filter((r) => r.s > 0)
		.sort((a, b) => b.s - a.s || a.i - b.i)
		.map((r) => r.x);
}

/**
 * 책 조판 — shared by the paper you write on, 「책으로 보기」 and the PDF, so all three look the same.
 * Lengths are in `--mm` (1mm × the zoom of the writing paper; plain 1mm on book pages).
 */

export interface Trim {
	label: string;
	/** mm */
	w: number;
	h: number;
	top: number;
	bottom: number;
	inner: number;
	outer: number;
}

export const TRIMS: Record<string, Trim> = {
	신국판: { label: "신국판 (152×225)", w: 152, h: 225, top: 22, bottom: 24, inner: 21, outer: 19 },
	A5: { label: "A5 (148×210)", w: 148, h: 210, top: 20, bottom: 23, inner: 20, outer: 18 },
	사륙판: { label: "사륙판 (128×188)", w: 128, h: 188, top: 18, bottom: 21, inner: 17, outer: 15 },
};
export const DEFAULT_TRIM = "신국판";

/** Installed KoPub World / KoPub under every name it goes by (Korean · English · per weight · Pro). */
const local = (kind: "Batang" | "Dotum", ko: string, w: "Light" | "Medium" | "Bold") => {
	const p = `P${w[0]}`;
	const out: string[] = [];
	for (const base of ["KoPubWorld", "KoPub"])
		out.push(`${base}${kind}${p}`, `${base}${kind}${w}`, `${base}${kind} ${w}`, `${base} ${kind} ${w}`, `${base}${kind}_Pro ${w}`, `${base} ${kind}_Pro ${w}`, `${base}${kind}_Pro${w}`, `${base}${ko}체 ${w}`, `${base}${ko}체_Pro ${w}`, `${base}${ko}체${w}`, `${base} ${ko}체 ${w}`);
	return out;
};

const esc = (s: string) => s.replace(/["\\]/g, "");
const face = (family: string, weight: string, names: string[]) => `@font-face { font-family: "${family}"; font-weight: ${weight}; src: ${names.map((n) => `local("${esc(n)}")`).join(", ")}; }`;

/** Names found on this machine by asking the system (`queryLocalFonts`), put before the known ones. */
export interface FoundFonts {
	batang: { regular?: string; bold?: string };
	dotum: { regular?: string; bold?: string };
}

export function fontFaces(f: FoundFonts = { batang: {}, dotum: {} }): string {
	const put = (x: string | undefined, rest: string[]) => (x ? [x, ...rest] : rest);
	return [
		face("MyLogs KoPub Batang", "400", put(f.batang.regular, [...local("Batang", "바탕", "Light"), ...local("Batang", "바탕", "Medium")])),
		face("MyLogs KoPub Batang", "700", put(f.batang.bold, local("Batang", "바탕", "Bold"))),
		face("MyLogs KoPub Dotum", "400", put(f.dotum.regular, [...local("Dotum", "돋움", "Medium"), ...local("Dotum", "돋움", "Light")])),
		face("MyLogs KoPub Dotum", "700", put(f.dotum.bold, local("Dotum", "돋움", "Bold"))),
	].join("\n");
}

/** Pick the KoPub faces out of a system font list. */
export function pickKoPub(list: { family: string; fullName: string; postscriptName: string; style: string }[]): FoundFonts | null {
	const of = (kind: RegExp, order: RegExp[]) => {
		const hits = list.filter((f) => /kopub/i.test(`${f.family} ${f.postscriptName}`) && kind.test(`${f.family} ${f.fullName} ${f.postscriptName}`));
		for (const o of order) {
			const m = hits.find((f) => o.test(`${f.fullName} ${f.style} ${f.postscriptName}`));
			if (m) return m.postscriptName;
		}
		return undefined;
	};
	const L = /light|PL$/i, M = /medium|PM$/i, B = /bold|PB$/i;
	const batang = /batang|바탕/i, dotum = /dotum|돋움/i;
	const out: FoundFonts = { batang: { regular: of(batang, [L, M]), bold: of(batang, [B]) }, dotum: { regular: of(dotum, [M, L]), bold: of(dotum, [B]) } };
	return out.batang.regular || out.dotum.regular || out.dotum.bold ? out : null;
}

export const SERIF = `"MyLogs KoPub Batang", "Noto Serif KR", "Noto Serif CJK KR", "Nanum Myeongjo", "AppleMyungjo", "Batang", serif`;
export const SANS = `"MyLogs KoPub Dotum", "Noto Sans KR", "Noto Sans CJK KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;

export const trimVars = (t: Trim): string => `--bw:${t.w};--bh:${t.h};--mt:${t.top};--mb:${t.bottom};--mi:${t.inner};--mo:${t.outer};`;

/**
 * Type: 10pt / 17.5pt, paragraphs indented one character and set solid. `.bk-type` is on the
 * editor's content and on each book page; the line classes are the same in both.
 */
export const BOOK_CSS = `
.bk-type { --mm: 1mm; --pt: calc(var(--mm) * .35278); --lead: calc(var(--pt) * 17.5); font-family: ${SERIF}; font-size: calc(var(--pt) * 10); line-height: var(--lead); letter-spacing: -.02em; word-spacing: -.04em; color: #1c1a17; font-weight: 400; font-kerning: normal; text-align: justify; word-break: normal; line-break: strict; overflow-wrap: break-word; tab-size: 2; -webkit-font-smoothing: antialiased; }
.bk-type .bk-p { text-indent: 1em; }
.bk-type .bk-h1 { font-family: ${SANS}; font-weight: 700; font-size: calc(var(--pt) * 20); line-height: calc(var(--pt) * 29); letter-spacing: -.035em; text-align: left; text-indent: 0; word-break: keep-all; padding-top: calc(var(--lead) * 3); padding-bottom: calc(var(--lead) * .5); }
.bk-type .bk-h1[data-part]::before { content: attr(data-part); display: block; font-size: calc(var(--pt) * 9); line-height: var(--lead); font-weight: 400; letter-spacing: .02em; color: #8a6d4b; }
.bk-type .bk-sub { font-family: ${SERIF}; font-weight: 400; font-size: calc(var(--pt) * 11.5); line-height: calc(var(--pt) * 19); letter-spacing: -.03em; color: #5d564c; text-align: left; text-indent: 0; word-break: keep-all; padding-bottom: calc(var(--lead) * 2.5); }
.bk-type .bk-h2 { font-family: ${SANS}; font-weight: 700; font-size: calc(var(--pt) * 12.5); line-height: calc(var(--pt) * 19); letter-spacing: -.035em; text-align: left; text-indent: 0; word-break: keep-all; padding-top: calc(var(--lead) * 1.2); padding-bottom: calc(var(--lead) * .5); }
.bk-type .bk-h3 { font-family: ${SANS}; font-weight: 700; font-size: calc(var(--pt) * 10.5); letter-spacing: -.03em; text-align: left; text-indent: 0; word-break: keep-all; padding-top: calc(var(--lead) * .8); padding-bottom: calc(var(--lead) * .2); }
.bk-type .bk-li { text-indent: 0; padding-left: calc(1.5em + var(--lv, 0) * 1.3em); }
.bk-type .bk-quote { text-indent: 0; padding: calc(var(--lead) * .4) 1em calc(var(--lead) * .4) 1.6em; font-size: calc(var(--pt) * 9.5); color: #4a443b; }
.bk-type .bk-hr { text-align: center; text-indent: 0; }
.bk-type strong, .bk-type .bk-strong { font-weight: 700; }
.bk-type em, .bk-type .bk-em { font-style: normal; text-decoration: underline; text-decoration-thickness: .06em; text-underline-offset: .22em; }
.bk-type mark, .bk-type .bk-mark { background: linear-gradient(transparent 58%, rgba(236, 200, 110, .6) 58%); color: inherit; }
.bk-type code { font-family: ui-monospace, Menlo, monospace; font-size: .86em; letter-spacing: 0; background: none; color: inherit; padding: 0; }

.bk-page { position: relative; box-sizing: border-box; width: calc(var(--bw) * 1mm); height: calc(var(--bh) * 1mm); background: #fffefb; overflow: hidden; }
.bk-page-body { position: absolute; top: calc(var(--mt) * 1mm); height: calc((var(--bh) - var(--mt) - var(--mb)) * 1mm); width: calc((var(--bw) - var(--mi) - var(--mo)) * 1mm); left: calc(var(--mi) * 1mm); }
.bk-page.is-left .bk-page-body { left: calc(var(--mo) * 1mm); }
.bk-page-foot { position: absolute; bottom: calc(var(--mb) * .5mm); left: calc(var(--mi) * 1mm); right: calc(var(--mo) * 1mm); text-align: right; font-family: ${SANS}; font-size: 7.5pt; line-height: 1.2; letter-spacing: -.01em; word-spacing: 0; color: #8b857b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bk-page.is-left .bk-page-foot { left: calc(var(--mo) * 1mm); right: calc(var(--mi) * 1mm); text-align: left; }
.bk-page-foot b { font-weight: 700; color: #3a362f; margin-left: 2.2mm; }
.bk-page.is-left .bk-page-foot b { margin: 0 2.2mm 0 0; }
.bk-page-body > * { margin: 0; }
.bk-page-body > :first-child:not(.bk-h1) { padding-top: 0; }
.bk-page-body > .is-more { text-indent: 0; padding-top: 0; }
.bk-page-body > .is-cut { text-align-last: justify; padding-bottom: 0; }
.bk-page-body .bk-gap { height: var(--lead); }
.bk-page-body .bk-li { position: relative; }
.bk-page-body .bk-li > .bk-bullet { position: absolute; left: calc(var(--lv, 0) * 1.3em); width: 1.2em; text-align: right; text-indent: 0; letter-spacing: 0; }
.bk-page-body .bk-hr::after { content: "＊　＊　＊"; color: #8b857b; font-size: .8em; }
.bk-page-body .bk-box { text-indent: 0; border: .25mm solid #b9ad99; border-radius: 1mm; padding: 2.5mm 4mm; margin: calc(var(--lead) * .5) 0; font-size: 9.3pt; }
.bk-page-body .bk-box-t { font-family: ${SANS}; font-weight: 700; }
.bk-page-body .bk-code { font-family: ui-monospace, Menlo, monospace; font-size: 7.6pt; line-height: 1.55; letter-spacing: 0; word-spacing: 0; text-align: left; white-space: pre-wrap; background: #f5f2ea; padding: 2.5mm 3mm; margin: calc(var(--lead) * .4) 0; }
.bk-page-body table { width: 100%; border-collapse: collapse; margin: calc(var(--lead) * .5) 0; font-family: ${SANS}; font-size: 8.3pt; line-height: 1.55; text-align: left; border-top: .3mm solid #3a362f; border-bottom: .3mm solid #3a362f; }
.bk-page-body th, .bk-page-body td { padding: 1.2mm 1.6mm; border: 0; border-bottom: .15mm solid #cfc7b8; vertical-align: top; font-weight: 400; background: none; color: inherit; }
.bk-page-body th { font-weight: 700; }
.bk-page-body figure { margin: 0 auto; padding: calc(var(--lead) * .6) 0; text-align: center; text-indent: 0; }
.bk-page-body figure img { display: block; max-width: 100%; max-height: calc((var(--bh) - var(--mt) - var(--mb)) * .82mm); width: 100%; height: auto; object-fit: contain; margin: 0 auto; }
.bk-page-body figcaption { font-family: ${SANS}; font-size: 7.8pt; line-height: 1.5; color: #6b655b; margin-top: 1.6mm; word-break: keep-all; }
.bk-page-body .bk-empty { border: .25mm dashed #b9ad99; border-radius: 1mm; padding: 9mm 4mm; color: #8a6d4b; font-family: ${SANS}; font-size: 8.5pt; }
`;

/** What the hidden print window gets besides the pages. */
export const PRINT_CSS = `@page { margin: 0; } html, body { margin: 0; padding: 0; background: #fff; } .bk-page { break-after: page; break-inside: avoid; background: #fff; } .bk-page:last-child { break-after: auto; } * { -webkit-print-color-adjust: exact; }`;

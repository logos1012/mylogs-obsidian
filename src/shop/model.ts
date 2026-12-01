/**
 * 판매 스튜디오 (`workspace: shop` 프로젝트, 05 Project Folders AGENTS 「6-3」, 형식은 그 프로젝트 AGENTS
 * 「판매 스튜디오」) — pure parts: a product note, its 소재 (A/B) and 성과 rows, profit, edits.
 */

export const STAGES = ["후보", "소싱", "기획", "상세페이지", "영상", "광고", "판매 중", "중단"] as const;
export type Stage = (typeof STAGES)[number];
export const STOPPED: Stage = "중단";
export const CREATIVE_STATES = ["기획", "제작", "집행", "이김", "짐", "멈춤"] as const;
export type CreativeState = (typeof CREATIVE_STATES)[number];
export const PRODUCT_DIR = "02 산출물/상품";
/** 부가세 = 매출 × 10/110, PG 수수료 = 매출 × 3.3% (사용자 결정 2026-12-02). */
export const VAT_RATE = 10 / 110;
export const PG_RATE = 0.033;
/** Days with ads and no purchase before the card asks 「중단할까요?」. */
export const STALE_DAYS = 7;

export interface Creative {
	key: string;
	angle: string;
	status: CreativeState;
	video?: string;
	ad?: string;
	line: number;
}

export interface ResultRow {
	date: string;
	creative: string;
	impressions: number;
	clicks: number;
	spend: number;
	buys: number;
	revenue: number;
	source: string;
}

export interface Product {
	path: string;
	id: string;
	title: string;
	stage: Stage;
	cover?: string;
	supplier?: string;
	supplierUrl?: string;
	cost?: number;
	price?: number;
	shipping?: number;
	detailPage?: string;
	why?: string;
	created?: string;
	updated?: string;
	plan: string[];
	creatives: Creative[];
	results: ResultRow[];
	memo: string[];
	/** A field that could not be read (the card still shows). */
	issues: string[];
}

// ── frontmatter ──

function fmBlock(text: string): { body: string; start: number; end: number } | null {
	const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
	return m ? { body: m[1], start: 0, end: m[0].length } : null;
}

export function fmValue(text: string, key: string): string | undefined {
	const fm = fmBlock(text);
	if (!fm) return undefined;
	const m = new RegExp(`^${key}:[ \\t]*(.*)$`, "m").exec(fm.body);
	if (!m) return undefined;
	const v = m[1].replace(/\s+#.*$/, "").trim().replace(/^["']|["']$/g, "");
	return v === "" ? undefined : v;
}

/** Set a scalar frontmatter key (`null` = empty value; the key stays). Adds the key at the end if missing. */
export function setFm(text: string, key: string, value: string | number | null): string {
	const fm = fmBlock(text);
	const v = value === null || value === "" ? "" : String(value);
	const safe = /[:#\[\]{}&*!|>'"%@`]|^\s|\s$/.test(v) ? JSON.stringify(v) : v;
	const line = `${key}:${safe ? ` ${safe}` : ""}`;
	if (!fm) return `---\n${line}\n---\n${text}`;
	const re = new RegExp(`^${key}:.*$`, "m");
	const body = re.test(fm.body) ? fm.body.replace(re, line) : `${fm.body}\n${line}`;
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	return `---${eol}${body}${eol}---${eol}${text.slice(fm.end)}`;
}

export function num(v: string | undefined): number | undefined {
	if (v === undefined) return undefined;
	const t = v.replace(/[,\s원]/g, "");
	if (!/^-?\d+(\.\d+)?$/.test(t)) return undefined;
	return Number(t);
}

// ── sections ──

function sectionLines(text: string, name: string): { lines: string[]; from: number; to: number } {
	const all = text.split(/\r?\n/);
	const at = all.findIndex((l) => l.trim() === `## ${name}`);
	if (at < 0) return { lines: [], from: -1, to: -1 };
	let to = at + 1;
	while (to < all.length && !/^#{1,2}\s/.test(all[to])) to++;
	return { lines: all.slice(at + 1, to), from: at + 1, to };
}

const FIELD = () => /\(\s*([A-Za-z_][\w-]*)\s*::\s*([^)]*?)\s*\)/g;

export function parseCreative(line: string, lineNo: number): Creative | null {
	if (!/^[-*+]\s/.test(line) || !/\(\s*creative\s*::/.test(line)) return null;
	const f = new Map([...line.matchAll(FIELD())].map((m) => [m[1], m[2].trim()]));
	const key = (f.get("creative") ?? "").toUpperCase();
	if (!key) return null;
	const text = line.replace(/^[-*+]\s+/, "").replace(FIELD(), "").replace(/\s+/g, " ").trim();
	const angle = text.startsWith(`${key} `) ? text.slice(key.length + 1).trim() : text === key ? "" : text;
	const st = f.get("status") as CreativeState | undefined;
	return { key, angle, status: st && (CREATIVE_STATES as readonly string[]).includes(st) ? st : "기획", video: f.get("video") || undefined, ad: f.get("ad") || undefined, line: lineNo };
}

export function parseResults(lines: string[]): ResultRow[] {
	const out: ResultRow[] = [];
	for (const l of lines) {
		if (!/^\s*\|/.test(l)) continue;
		const cells = l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
		if (!/^\d{4}-\d{2}-\d{2}$/.test(cells[0] ?? "")) continue;
		const n = (i: number) => num(cells[i]) ?? 0;
		out.push({ date: cells[0], creative: (cells[1] ?? "").toUpperCase(), impressions: n(2), clicks: n(3), spend: n(4), buys: n(5), revenue: n(6), source: cells[7] ?? "" });
	}
	return out;
}

export function parseProduct(path: string, text: string): Product {
	const issues: string[] = [];
	const stageRaw = fmValue(text, "stage") ?? "후보";
	const stage = (STAGES as readonly string[]).includes(stageRaw) ? (stageRaw as Stage) : "후보";
	if (stage !== stageRaw) issues.push(`단계 「${stageRaw}」를 읽지 못해 후보로 봐요.`);
	const money = (k: string) => {
		const raw = fmValue(text, k);
		const v = num(raw);
		if (raw !== undefined && v === undefined) issues.push(`${k}를 숫자로 적어 주세요 (${raw}).`);
		return v;
	};
	const all = text.split(/\r?\n/);
	const cr = sectionLines(text, "소재");
	const creatives = cr.lines.map((l, i) => parseCreative(l, cr.from + i)).filter((c): c is Creative => !!c);
	const bullets = (name: string) => sectionLines(text, name).lines.filter((l) => /^[-*+]\s/.test(l)).map((l) => l.replace(/^[-*+]\s+/, "").trim());
	const title = fmValue(text, "title") ?? all.find((l) => l.startsWith("# "))?.slice(2).trim() ?? path.split("/").pop()!.replace(/\.md$/, "");
	return {
		path,
		id: fmValue(text, "id") ?? "",
		title,
		stage,
		cover: fmValue(text, "cover"),
		supplier: fmValue(text, "supplier"),
		supplierUrl: fmValue(text, "supplier_url"),
		cost: money("cost"),
		price: money("price"),
		shipping: money("shipping"),
		detailPage: fmValue(text, "detail_page"),
		why: fmValue(text, "why"),
		created: fmValue(text, "created"),
		updated: fmValue(text, "updated"),
		plan: bullets("기획"),
		creatives,
		results: parseResults(sectionLines(text, "성과").lines),
		memo: bullets("메모"),
		issues,
	};
}

// ── money ──

export interface Totals { impressions: number; clicks: number; spend: number; buys: number; revenue: number }
export function totals(rows: ResultRow[], creative?: string, since?: string): Totals {
	const t: Totals = { impressions: 0, clicks: 0, spend: 0, buys: 0, revenue: 0 };
	for (const r of rows) {
		if (creative && r.creative !== creative) continue;
		if (since && r.date < since) continue;
		t.impressions += r.impressions; t.clicks += r.clicks; t.spend += r.spend; t.buys += r.buys; t.revenue += r.revenue;
	}
	return t;
}

/** 순이익 = 매출 − 원가×구매 − 배송비×구매 − 광고비 − 부가세 − PG 수수료 (허브 공식). */
export function netProfit(p: Pick<Product, "cost" | "shipping">, t: Totals): number {
	return Math.round(t.revenue - (p.cost ?? 0) * t.buys - (p.shipping ?? 0) * t.buys - t.spend - t.revenue * VAT_RATE - t.revenue * PG_RATE);
}

/** 개당 마진 before ads (판매가 기준). Null when 원가 or 판매가 is unknown. */
export function unitMargin(p: Pick<Product, "cost" | "price" | "shipping">): number | null {
	if (p.cost === undefined || p.price === undefined) return null;
	return Math.round(p.price - p.cost - (p.shipping ?? 0) - p.price * VAT_RATE - p.price * PG_RATE);
}

export interface ProductSummary { totals: Totals; net: number | null; perUnit: number | null }
export function summary(p: Product, since?: string): ProductSummary {
	const t = totals(p.results, undefined, since);
	if (!t.buys && !t.spend && !t.revenue) return { totals: t, net: null, perUnit: null };
	const net = netProfit(p, t);
	return { totals: t, net, perUnit: t.buys ? Math.round(net / t.buys) : null };
}

/** Ads ran for the last `STALE_DAYS` days of records without a single purchase → suggest 중단. */
export function staleWarning(p: Product, today: string): boolean {
	if (p.stage === STOPPED || !p.results.length) return false;
	const since = addDays(today, -STALE_DAYS + 1);
	const recent = p.results.filter((r) => r.date >= since);
	const first = [...p.results].sort((a, b) => a.date.localeCompare(b.date))[0].date;
	return first <= since && recent.length > 0 && recent.reduce((a, r) => a + r.spend, 0) > 0 && recent.every((r) => r.buys === 0);
}

export function addDays(iso: string, n: number): string {
	const d = new Date(`${iso}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

export interface CreativeStats { key: string; ctr: number | null; cvr: number | null; cpa: number | null; totals: Totals }
export function creativeStats(p: Product): CreativeStats[] {
	return p.creatives.map((c) => {
		const t = totals(p.results, c.key);
		return { key: c.key, totals: t, ctr: t.impressions ? (t.clicks / t.impressions) * 100 : null, cvr: t.clicks ? (t.buys / t.clicks) * 100 : null, cpa: t.buys ? Math.round(t.spend / t.buys) : null };
	});
}

/** What the stage could move to by the 소재 (a suggestion; the user decides). */
export function suggestedStage(p: Product): Stage | null {
	if (p.stage === STOPPED) return null;
	if (p.creatives.some((c) => c.status === "이김") && p.stage !== "판매 중") return "판매 중";
	if (p.creatives.some((c) => c.status === "집행") && STAGES.indexOf(p.stage) < STAGES.indexOf("광고")) return "광고";
	return null;
}

// ── edits (pure text → text) ──

function section(text: string, name: string): { all: string[]; at: number; end: number; eol: string } {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const all = text.split(/\r?\n/);
	let at = all.findIndex((l) => l.trim() === `## ${name}`);
	if (at < 0) {
		// Make the section before 「## 메모」, or at the end.
		const memo = all.findIndex((l) => l.trim() === "## 메모");
		if (memo < 0) while (all.length && !all[all.length - 1].trim()) all.pop();
		const pos = memo >= 0 ? memo : all.length;
		const gap = pos > 0 && all[pos - 1].trim() ? [""] : [];
		all.splice(pos, 0, ...gap, `## ${name}`, "");
		at = pos + gap.length;
	}
	let end = at + 1;
	while (end < all.length && !/^#{1,2}\s/.test(all[end])) end++;
	return { all, at, end, eol };
}

function lastContent(all: string[], at: number, end: number): number {
	let e = end;
	while (e > at + 1 && !all[e - 1].trim()) e--;
	return e;
}

export function nextCreativeKey(p: Pick<Product, "creatives">): string {
	const used = new Set(p.creatives.map((c) => c.key));
	for (let i = 0; i < 26; i++) {
		const k = String.fromCharCode(65 + i);
		if (!used.has(k)) return k;
	}
	throw new Error("소재는 A~Z까지만 만들 수 있어요.");
}

export function addCreative(text: string, key: string, angle: string): string {
	const s = section(text, "소재");
	const line = `- ${key}${angle.trim() ? ` ${angle.replace(/\s+/g, " ").replace(/[()]/g, "").trim()}` : ""} (creative:: ${key}) (status:: 기획)`;
	s.all.splice(lastContent(s.all, s.at, s.end), 0, line);
	return s.all.join(s.eol);
}

/** Set / remove one field on the 소재 line of `key`. */
export function setCreativeField(text: string, key: string, field: string, value: string | null): string {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const all = text.split(/\r?\n/);
	const s = sectionLines(text, "소재");
	const i = s.lines.findIndex((l, j) => parseCreative(l, s.from + j)?.key === key);
	if (i < 0) throw new Error(`소재 ${key}를 찾지 못했어요. 노트가 바뀌었으면 다시 열어 주세요.`);
	const n = s.from + i;
	const re = new RegExp(`\\s*\\(\\s*${field}\\s*::[^)]*\\)`);
	const v = value?.replace(/[()]/g, "").trim();
	all[n] = re.test(all[n]) ? (v ? all[n].replace(re, ` (${field}:: ${v})`) : all[n].replace(re, "")) : v ? `${all[n]} (${field}:: ${v})` : all[n];
	return all.join(eol);
}

/** Put a 성과 row; the same date × 소재 row is replaced (running it again adds nothing). */
export function upsertResult(text: string, r: ResultRow): string {
	const s = section(text, "성과");
	const head = ["| 날짜 | 소재 | 노출 | 클릭 | 광고비 | 구매 | 매출 | 출처 |", "|---|---|---|---|---|---|---|---|"];
	const row = `| ${r.date} | ${r.creative} | ${r.impressions} | ${r.clicks} | ${r.spend} | ${r.buys} | ${r.revenue} | ${r.source.replace(/\|/g, "/")} |`;
	const body = s.all.slice(s.at + 1, s.end);
	if (!body.some((l) => /^\s*\|\s*날짜\s*\|/.test(l))) {
		const e = lastContent(s.all, s.at, s.end);
		s.all.splice(e, 0, ...(e === s.at + 1 ? [] : [""]), ...head, row);
		return s.all.join(s.eol);
	}
	for (let i = s.at + 1; i < s.end; i++) {
		const cells = s.all[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
		if (cells[0] === r.date && (cells[1] ?? "").toUpperCase() === r.creative) {
			s.all[i] = row;
			return s.all.join(s.eol);
		}
	}
	let last = s.at + 1;
	for (let i = s.at + 1; i < s.end; i++) if (/^\s*\|/.test(s.all[i])) last = i;
	s.all.splice(last + 1, 0, row);
	return s.all.join(s.eol);
}

export function addMemo(text: string, today: string, line: string): string {
	const s = section(text, "메모");
	s.all.splice(lastContent(s.all, s.at, s.end), 0, `- ${today} — ${line.replace(/\s+/g, " ").trim()}`);
	return s.all.join(s.eol);
}

export function nextProductId(ids: string[], today: string): string {
	const pre = `PR-${today.replace(/-/g, "")}-`;
	let max = 0;
	for (const id of ids) if (id.startsWith(pre)) max = Math.max(max, Number(id.slice(pre.length)) || 0);
	return `${pre}${max + 1}`;
}

export function newProductText(id: string, title: string, today: string, stage: Stage = "후보"): string {
	const t = title.replace(/\s+/g, " ").trim();
	return `---
type: product
id: ${id}
title: ${/[:#"']/.test(t) ? JSON.stringify(t) : t}
stage: ${stage}
cover:
supplier:
supplier_url:
cost:
price:
shipping:
detail_page:
created: ${today}
updated: ${today}
---
# ${t}

## 기획

## 소재

## 성과
| 날짜 | 소재 | 노출 | 클릭 | 광고비 | 구매 | 매출 | 출처 |
|---|---|---|---|---|---|---|---|

## 메모
`;
}

/** A file name from a product title (no path characters). */
export function fileNameOf(title: string): string {
	const n = title.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();
	if (!n) throw new Error("상품 이름을 적어 주세요.");
	return n;
}

export const won = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${Math.round(n).toLocaleString("ko-KR")}원`);

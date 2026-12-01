/**
 * 루미 도구 — 판매 스튜디오 (`workspace: shop` 프로젝트, 05 Project Folders AGENTS 「6-3」): 화면과 같은 코드
 * (`../shop/store.ts`)를 부른다.
 *   shop_list      상품 목록 · 단계 · 소재 · 성과 (읽기)
 *   shop_add       상품 넣기 (후보)
 *   shop_stage     단계 바꾸기 (중단은 이유와 함께) — 사용자가 고른 때만
 *   shop_creative  소재 만들기 · 상태 · 영상/광고 주소
 *   shop_result    성과 한 줄 (그날 · 그 소재, 같은 줄은 바꿈) — aside로 읽어 온 숫자
 *   shop_field     원가 · 판매가 · 배송비 · 상세페이지 · 도매처 · 커버
 */

import { z } from "zod";
import type { LumiTool, ToolCtx } from "./tools.ts";
import { CREATIVE_STATES, creativeStats, STAGES, summary, won, type Product, type Stage, type CreativeState } from "../shop/model.ts";
import { createProduct, loadShop, newCreative, putResult, setCreative, setFields, setStage, shopProjects, type ShopProject } from "../shop/store.ts";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function projectOf(ctx: ToolCtx, q?: unknown): ShopProject {
	const all = shopProjects(ctx.host.app);
	if (!all.length) throw new Error("판매 스튜디오 프로젝트(허브 workspace: shop)가 없어요.");
	const s = String(q ?? "").trim();
	if (!s) {
		if (all.length === 1) return all[0];
		throw new Error(`판매 스튜디오 프로젝트가 ${all.length}개예요: ${all.map((p) => p.title).join(" / ")}. project로 골라 주세요.`);
	}
	const hit = all.filter((p) => p.title === s || p.id === s || p.title.includes(s));
	if (hit.length === 1) return hit[0];
	throw new Error(hit.length ? `「${s}」에 맞는 프로젝트가 여럿이에요.` : `「${s}」 프로젝트를 찾지 못했어요.`);
}

async function productOf(ctx: ToolCtx, q: unknown, project?: unknown): Promise<{ project: ShopProject; product: Product }> {
	const pj = projectOf(ctx, project);
	const d = await loadShop(ctx.host, pj);
	const s = String(q ?? "").trim();
	const exact = d.products.filter((p) => p.id === s || p.title === s);
	const loose = exact.length ? exact : d.products.filter((p) => p.title.includes(s));
	if (loose.length === 1) return { project: pj, product: loose[0] };
	if (!loose.length) throw new Error(`상품 「${s}」를 찾지 못했어요. shop_list로 이름을 확인해 주세요.`);
	throw new Error(`「${s}」에 맞는 상품이 여럿이에요: ${loose.map((p) => p.title).join(" / ")}.`);
}

function line(p: Product): string {
	const s = summary(p);
	const cr = p.creatives.map((c) => `${c.key} ${c.angle || "-"} [${c.status}]`).join(", ");
	return [`- ${p.title} (${p.id})`, p.stage, cr ? `소재 ${cr}` : "", s.net !== null ? `구매 ${s.totals.buys} · 광고비 ${won(s.totals.spend)} · 순이익 ${won(s.net)}${s.perUnit !== null ? ` (개당 ${won(s.perUnit)})` : ""}` : "", p.stage === "중단" && p.why ? `중단 이유: ${p.why}` : ""].filter(Boolean).join(" · ");
}

export const SHOP_TOOLS: LumiTool[] = [
	{
		name: "shop_list",
		description: "판매 스튜디오 상품 목록(읽기만): 단계, 소재(A/B)와 상태, 구매 · 광고비 · 순이익(허브 공식, 부가세 10/110 · PG 3.3%). stage로 거르기, detail=상품 이름이면 그 상품의 소재별 클릭률 · 구매 전환 · 구매당 광고비와 성과 표까지. project는 프로젝트가 하나면 비워도 된다.",
		shape: { project: z.string().optional(), stage: z.enum(STAGES).optional(), detail: z.string().optional() },
		async run(ctx, a) {
			if (a.detail) {
				const { product: p } = await productOf(ctx, a.detail, a.project);
				const st = creativeStats(p);
				return [
					line(p),
					`원가 ${won(p.cost)} · 판매가 ${won(p.price)} · 배송비 ${won(p.shipping)}${p.detailPage ? ` · 상세페이지 ${p.detailPage}` : ""}`,
					...p.creatives.map((c, i) => `  소재 ${c.key} ${c.angle} [${c.status}] 클릭률 ${st[i].ctr?.toFixed(1) ?? "—"}% · 구매 전환 ${st[i].cvr?.toFixed(1) ?? "—"}% · 구매당 광고비 ${won(st[i].cpa)}${c.video ? ` · 영상 ${c.video}` : ""}`),
					...(p.results.length ? ["성과:", ...p.results.map((r) => `  ${r.date} ${r.creative} 노출 ${r.impressions} 클릭 ${r.clicks} 광고비 ${r.spend} 구매 ${r.buys} 매출 ${r.revenue} (${r.source})`)] : ["성과 기록 없음"]),
				].join("\n");
			}
			const pj = projectOf(ctx, a.project);
			const d = await loadShop(ctx.host, pj);
			const list = d.products.filter((p) => !a.stage || p.stage === a.stage);
			if (!list.length) return `${pj.title}: 해당하는 상품이 없어요.`;
			return [`${pj.title} — 상품 ${list.length}개`, ...list.map(line)].join("\n");
		},
	},
	{
		name: "shop_add",
		description: "판매 스튜디오에 상품을 「후보」로 넣는다(노트 02 산출물/상품/{이름}.md). 사용자가 이 상품을 넣자고 했을 때만.",
		shape: { title: z.string(), project: z.string().optional() },
		async run(ctx, a) {
			const pj = projectOf(ctx, a.project);
			const path = await createProduct(ctx.host, pj, String(a.title), ctx.today);
			return `「${a.title}」를 후보로 넣었어요 (${path}).`;
		},
	},
	{
		name: "shop_stage",
		description: `상품 단계 바꾸기: ${STAGES.join(" → ")}. 사용자가 단계를 정했을 때만(스스로 옮기지 않는다). 중단이면 why(이유 한 줄)가 꼭 필요하다.`,
		shape: { product: z.string(), stage: z.enum(STAGES), why: z.string().optional(), project: z.string().optional() },
		async run(ctx, a) {
			const { product: p } = await productOf(ctx, a.product, a.project);
			await setStage(ctx.host, p.path, a.stage as Stage, a.why ? String(a.why) : undefined, ctx.today);
			return `「${p.title}」 단계를 ${p.stage} → ${a.stage}(으)로 바꿨어요.`;
		},
	},
	{
		name: "shop_creative",
		description: `광고 소재(A/B) 다루기. action=add: 다음 글자(A, B, C…)로 새 소재(angle=각도 한 줄, 상태 기획). action=status: key 소재의 상태를 value로(${CREATIVE_STATES.join(" · ")} — 이김 · 짐은 사용자가 정했을 때만). action=video · ad: 영상 · 광고 주소(https, 비우면 지움).`,
		shape: { product: z.string(), action: z.enum(["add", "status", "video", "ad"]), key: z.string().optional(), angle: z.string().optional(), value: z.string().optional(), project: z.string().optional() },
		async run(ctx, a) {
			const { product: p } = await productOf(ctx, a.product, a.project);
			if (a.action === "add") {
				const k = await newCreative(ctx.host, p, String(a.angle ?? ""), ctx.today);
				return `「${p.title}」에 소재 ${k}를 만들었어요 (기획).`;
			}
			const key = String(a.key ?? "").toUpperCase();
			if (!p.creatives.some((c) => c.key === key)) throw new Error(`「${p.title}」에 소재 ${key || "(key 없음)"}가 없어요.`);
			const v = String(a.value ?? "").trim();
			if (a.action === "status") {
				if (!(CREATIVE_STATES as readonly string[]).includes(v)) throw new Error(`상태는 ${CREATIVE_STATES.join(" · ")} 중 하나예요.`);
				await setCreative(ctx.host, p.path, key, "status", v as CreativeState, ctx.today);
				return `「${p.title}」 소재 ${key}를 ${v}(으)로 바꿨어요.`;
			}
			if (v && !/^https?:\/\//.test(v)) throw new Error("주소는 https:// 로 시작해야 해요.");
			await setCreative(ctx.host, p.path, key, a.action as "video" | "ad", v || null, ctx.today);
			return `「${p.title}」 소재 ${key}의 ${a.action === "video" ? "영상" : "광고"} 주소를 ${v ? "넣었어요" : "지웠어요"}.`;
		},
	},
	{
		name: "shop_result",
		description: "성과 한 줄을 상품 노트 「성과」 표에 쓴다: 그날 · 그 소재의 값(누적 아님). 같은 날짜 · 소재 줄이 있으면 바꾼다(다시 해도 중복 없음). 메타 광고 관리자(노출 · 클릭 · 광고비 · 구매)와 아임웹(매출)을 aside로 읽어 온 숫자를 넣을 때 쓴다. source에는 읽은 곳과 날짜(예: \"aside 메타 · 아임웹 2026-12-05\"). 확인 안 된 숫자는 넣지 않는다.",
		shape: { product: z.string(), date: isoDate, creative: z.string(), impressions: z.number().int().min(0), clicks: z.number().int().min(0), spend: z.number().min(0), buys: z.number().int().min(0), revenue: z.number().min(0), source: z.string(), project: z.string().optional() },
		async run(ctx, a) {
			const { product: p } = await productOf(ctx, a.product, a.project);
			const key = String(a.creative).toUpperCase();
			if (!p.creatives.some((c) => c.key === key)) throw new Error(`「${p.title}」에 소재 ${key}가 없어요. shop_creative add로 먼저 만들어 주세요.`);
			await putResult(ctx.host, p.path, { date: String(a.date), creative: key, impressions: Number(a.impressions), clicks: Number(a.clicks), spend: Math.round(Number(a.spend)), buys: Number(a.buys), revenue: Math.round(Number(a.revenue)), source: String(a.source) }, ctx.today);
			return `「${p.title}」 ${a.date} 소재 ${key} 성과를 적었어요.`;
		},
	},
	{
		name: "shop_field",
		description: "상품 칸 고치기: cost(원가) · price(판매가) · shipping(배송비)는 숫자(원), detail_page · supplier_url · cover는 https 주소, supplier는 이름. value를 비우면 칸을 비운다.",
		shape: { product: z.string(), field: z.enum(["cost", "price", "shipping", "detail_page", "supplier", "supplier_url", "cover"]), value: z.string().default(""), project: z.string().optional() },
		async run(ctx, a) {
			const { product: p } = await productOf(ctx, a.product, a.project);
			const f = String(a.field);
			const raw = String(a.value ?? "").trim();
			let v: string | number | null = raw || null;
			if (raw && ["cost", "price", "shipping"].includes(f)) {
				const n = raw.replace(/[,\s원]/g, "");
				if (!/^\d+$/.test(n)) throw new Error(`${f}는 숫자(원)로 적어 주세요.`);
				v = Number(n);
			}
			if (raw && ["detail_page", "supplier_url", "cover"].includes(f) && !/^https?:\/\//.test(raw)) throw new Error("주소는 https:// 로 시작해야 해요.");
			await setFields(ctx.host, p.path, { [f]: v }, ctx.today);
			return `「${p.title}」 ${f}를 ${v === null ? "비웠어요" : `${v}(으)로 적었어요`}.`;
		},
	},
];

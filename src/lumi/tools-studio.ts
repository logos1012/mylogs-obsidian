/**
 * 루미 tools for the 콘텐츠 스튜디오 원고 (PRD 「7」): the same store functions as the 원고 screen
 * (`../studio/draft-store.ts`), so files, `posts` / `from` links and the 덮어쓰기 rules match.
 * 루미 writes the questions, the 원고 and the channel texts herself (she is the AI here); the
 * guards (질문 금지 패턴, 고정 질문 3) are the screen's. Overwrites are cards (`big`).
 *
 *   studio_draft_create · studio_draft_answer · studio_draft_write · studio_draft_finish
 *   studio_draft_convert · studio_newsletter_compose
 */

import { z } from "zod";
import type { LumiTool, ToolCtx } from "./tools.ts";
import {
	asIs,
	asIsContent,
	CONVERT_GROUPS,
	type ConvertContent,
	type ConvertKind,
	convertReply,
	type ConvertTarget,
	draftsOfWeek,
	EXTRA_TARGETS,
	isoWeekKey,
	linkHits,
	linkStem,
	MAP_KINDS,
	type MapKind,
	mondayOfWeekKey,
	newsletterReply,
	normalizeQuestions,
	needsCheck,
	Q3,
	questionProblem,
	type StudioDraft,
	targetById,
} from "../studio/draft.ts";
import { conflictsFor, type ConvertPlanItem, createMapDraft, newsletterEdited, newsletterOf, saveAiDraft, saveConversion, saveNewsletter, setDraftStep, setQuestions, studioMaps, writeDraftBody } from "../studio/draft-store.ts";
import { loadStudio, type StudioData } from "../studio/store.ts";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

async function studio(ctx: ToolCtx): Promise<StudioData> {
	const d = await loadStudio(ctx.host);
	if (!d) throw new Error("스튜디오를 쓰는 Flywheel 요소가 없어요 (요소 허브 frontmatter에 workspace: studio).");
	return d;
}

/** A 원고 by path, date, or (part of) its title; empty = today's only one. */
export function draftBy(drafts: StudioDraft[], want: string, today: string): StudioDraft {
	const w = want.trim();
	if (!w) {
		const t = drafts.filter((x) => x.date === today);
		if (t.length === 1) return t[0];
		if (!t.length) throw new Error("오늘 원고가 없어요. 원고 제목이나 날짜를 알려 주세요.");
		throw new Error(`오늘 원고가 여러 개예요: ${t.map((x) => `「${x.title}」`).join(", ")}. 어느 것인지 불러 주세요.`);
	}
	const byPath = drafts.find((x) => x.path === w || linkHits(w, x.path));
	if (byPath) return byPath;
	if (/^\d{4}-\d{2}-\d{2}$/.test(w)) {
		const t = drafts.filter((x) => x.date === w);
		if (t.length === 1) return t[0];
		if (!t.length) throw new Error(`${w} 원고가 없어요.`);
		throw new Error(`${w} 원고가 여러 개예요: ${t.map((x) => `「${x.title}」`).join(", ")}.`);
	}
	const exact = drafts.filter((x) => norm(x.title) === norm(w));
	if (exact.length === 1) return exact[0];
	const part = drafts.filter((x) => norm(x.title).includes(norm(w)));
	if (part.length === 1) return part[0];
	if (!part.length) throw new Error(`원고를 찾지 못했어요: ${w}`);
	throw new Error(`여러 원고가 맞아요: ${part.slice(0, 8).map((x) => `「${x.title}」(${x.date})`).join(", ")}. 더 구체적으로 불러 주세요.`);
}

const TARGET_IDS = [...CONVERT_GROUPS.map((g) => g.id), ...EXTRA_TARGETS] as [string, ...string[]];

/** Group ids (th · li · card · reel) and 직접 고르기 ids (feed · long) → targets (릴스·쇼츠 = two). */
function targetsOf(ids: string[]): ConvertTarget[] {
	const out = new Set<string>();
	for (const id of ids) {
		const g = CONVERT_GROUPS.find((x) => x.id === id);
		if (g) g.targets.forEach((t) => out.add(t));
		else if (targetById(id)) out.add(id);
	}
	return [...out].map((id) => targetById(id)!);
}

/** Keeps the 「AI가 쓴 초안」 hashes (device settings) like the screen does. */
const save = (ctx: ToolCtx) => async () => {
	await ctx.plugin?.saveSettings?.();
};

export const STUDIO_TOOLS: LumiTool[] = [
	{
		name: "studio_draft_create",
		description: [
			"퍼스널 브랜딩 새 글 시작(화면 「새 글」과 같다): 원고 파일과, 주제가 가운데 놓인 빈 마인드맵을 만든다. 사용자가 주제를 말하며 글을 쓰자고 할 때만. 네가 스스로 주제를 만들어 시작하지 않는다.",
			"topic: 사용자가 말한 주제 그대로. kind: 트렌드(요즘 AI에서 벌어지는 일과 내 판단) | 소개(새 도구나 방법) | 통찰(어떻게 살아야 할까에 대한 고민). 분명하지 않으면 사용자에게 묻는다.",
			"map: 이미 그린 마인드맵으로 시작할 때 그 제목이나 경로(비우면 새로 만든다). material: 사용자가 붙여 달라고 한 링크나 글만.",
			"마인드맵의 가지는 사용자가 그린다. 네가 채우지 않는다. 소재로 쓰지 않는 것: 가족, 사생활, 회사 내부 일, 커머스, 확인 안 된 사실.",
		].join(" "),
		shape: { topic: z.string(), kind: z.enum(MAP_KINDS), map: z.string().default(""), material: z.string().default(""), date: isoDate.optional() },
		async run(ctx, a) {
			const d = await studio(ctx);
			const want = String(a.map ?? "").trim();
			let map: string | undefined;
			if (want) {
				const hit = (await studioMaps(ctx.host, d.root)).filter((m) => linkHits(want, m.path) || norm(m.title) === norm(want));
				if (hit.length !== 1) throw new Error(hit.length ? `같은 이름의 마인드맵이 여러 개예요: ${hit.map((m) => m.path).join(", ")}. 경로로 알려 주세요.` : `마인드맵을 찾지 못했어요: ${want}`);
				map = hit[0].path;
			}
			const dr = await createMapDraft(ctx.host, d.root, a.date ? String(a.date) : ctx.today, { topic: String(a.topic), kind: a.kind as MapKind, map, material: String(a.material ?? "") });
			return `새 글 「${dr.title}」를 시작했어요 (${dr.path}, ${dr.kind}). 마인드맵: ${linkStem(dr.map)}.md`;
		},
	},
	{
		name: "studio_draft_answer",
		description: `원고의 질문에 답 적기, 질문 1·2 바꾸기(화면의 질문 카드 · 🔄와 같다). n: 1·2·3. answer: 사용자가 말한 그대로. question: 질문 1·2의 새 문장(by: 사용자가 고친 것이면 나, 네가 새로 만든 것이면 AI — AI면 질문 금지 패턴을 지키고, 따로 answer를 주지 않으면 적어 둔 답은 비운다). 질문 3("${Q3}")은 고정이라 바꾸지 않는다. draft: 원고 제목·날짜·경로(비우면 오늘 원고).`,
		shape: { draft: z.string().default(""), n: z.number().int().min(1).max(3), answer: z.string().optional(), question: z.string().optional(), by: z.enum(["AI", "나"]).default("나") },
		async run(ctx, a) {
			const d = await studio(ctx);
			const dr = draftBy(d.drafts, String(a.draft ?? ""), ctx.today);
			const qs = normalizeQuestions(dr.questions);
			const fixed = qs[qs.length - 1];
			const others = qs.slice(0, -1);
			const n = Number(a.n);
			if (n === 3) {
				if (a.question !== undefined && String(a.question).trim() !== Q3) throw new Error("질문 3은 고정 문장이라 바꿀 수 없어요.");
				if (a.answer === undefined) throw new Error("answer를 주세요.");
				fixed.answer = String(a.answer);
			} else {
				let q = others[n - 1];
				if (!q) {
					if (a.question === undefined) throw new Error(`질문 ${n}이 아직 없어요. question을 함께 주세요.`);
					q = { text: "", by: "나", answer: "" };
					others.push(q);
				}
				if (a.question !== undefined) {
					const text = String(a.question).trim();
					if (a.by === "AI") {
						const why = questionProblem(text);
						if (why) throw new Error(`이 질문은 쓸 수 없어요(${why}). 이 말을 들은 직장인이 물을 구체적인 의문으로 다시 만들어 주세요.`);
						if (a.answer === undefined && text !== q.text) q.answer = "";
					}
					q.text = text;
					q.by = a.by === "AI" ? "AI" : "나";
				}
				if (a.answer !== undefined) q.answer = String(a.answer);
			}
			await setQuestions(ctx.host, dr.path, [...others, fixed]);
			return `원고 「${dr.title}」 질문 ${n}을(를) 적었어요`;
		},
	},
	{
		name: "studio_draft_write",
		description: [
			"마인드맵으로 시작한 글(kind 트렌드 · 소개 · 통찰): by AI는 「AI 초안」 칸에만 들어가고 사용자의 「내 글」(## 원고)은 바뀌지 않는다. 먼저 원고의 map 파일을 읽고 그 가지, ## 자료, 질문의 답만으로 이어지는 글을 정리한다(1,500자 안쪽, 문단 사이 빈 줄, 재료에 없는 사실·경험은 지어내지 말고 [확인 필요]). by 나는 사용자가 불러 준 문장 그대로 「내 글」에.",
			"아래는 옛 방식 원고(반응형 · 실험형)의 규칙이다.",
			"원고 「초안 쓰기」·「다시 쓰기」(화면과 같다): ## 원고에 text를 쓴다. by: 네가 쓴 초안이면 AI(단계 초안), 사용자가 불러 준 문장이면 나(단계 고치기).",
			"AI로 쓸 때 규칙: 재료는 던진 말과 답뿐 — 답에 없는 사실·사례·숫자·인물·기간을 만들지 않는다. 사용자의 표현을 최대한 그대로. 반응형 = 자극 → 판단 → 조건 → 기준, 실험형 = 가설 → 기간 → 변화 → 다음. 마지막 문단은 질문 3의 답. 스레드 기준 짧은 문단, 500자 안팎(넘으면 나눌 자리에 --- 한 줄). 마크다운 제목·해시태그 없이.",
			"이미 원고가 있으면 replace: true로 불러야 한다(확인 카드 — 사용자가 고친 문장이 바뀐다).",
		].join(" "),
		shape: { draft: z.string().default(""), text: z.string(), by: z.enum(["AI", "나"]).default("AI"), replace: z.boolean().default(false) },
		big: (a) => a.replace === true,
		async preview(ctx, a) {
			const d = await studio(ctx);
			const dr = draftBy(d.drafts, String(a.draft ?? ""), ctx.today);
			return { title: `원고 「${dr.title}」 ${dr.body.trim() ? "다시 쓰기 (지금 원고가 바뀌어요)" : "초안 쓰기"}`, lines: String(a.text).split("\n").filter((l) => l.trim()).slice(0, 6) };
		},
		async run(ctx, a) {
			const d = await studio(ctx);
			const dr = draftBy(d.drafts, String(a.draft ?? ""), ctx.today);
			const toAi = dr.mapped && a.by !== "나";
			if (!toAi && dr.body.trim() && a.replace !== true) throw new Error("이미 원고가 있어요. 바꾸려면 사용자에게 확인한 뒤 replace: true로 불러 주세요(확인 카드).");
			const text = String(a.text).replace(/\r\n/g, "\n").split("\n").map((l) => l.replace(/^#{1,6}\s+/, "")).join("\n").trim();
			if (!text) throw new Error("text가 비어 있어요.");
			if (toAi) {
				await saveAiDraft(ctx.host, dr.path, text);
				return `「${dr.title}」의 AI 초안을 정리했어요 (${[...text].length}자). 「내 글」은 그대로예요`;
			}
			const out = await writeDraftBody(ctx.host, dr.path, text, a.by === "나" ? "나" : "AI");
			return `원고 「${dr.title}」에 ${a.by === "나" ? "말씀하신 문장을" : "초안을"} 썼어요 (단계 ${out.step}, ${[...text].length}자)`;
		},
	},
	{
		name: "studio_draft_finish",
		description: "원고 「완료」(화면과 같다) — 사용자가 다 고쳤다고 할 때만. 완료한 원고만 채널로 바꿀 수 있다. undo: true면 다시 고치기 단계로.",
		shape: { draft: z.string().default(""), undo: z.boolean().default(false) },
		async run(ctx, a) {
			const d = await studio(ctx);
			const dr = draftBy(d.drafts, String(a.draft ?? ""), ctx.today);
			await setDraftStep(ctx.host, dr.path, a.undo ? "고치기" : "완료");
			return a.undo ? `원고 「${dr.title}」를 다시 고치기 단계로 돌렸어요` : `원고 「${dr.title}」를 완료했어요. 이제 채널로 바꿀 수 있어요`;
		},
	},
	{
		name: "studio_draft_convert",
		description: [
			"완료한 원고를 채널 게시물 초안으로(화면 「채널로」와 같다). 채널마다 게시물 파일 하나(stage: 초안, from: 원고), 원고 posts에 링크.",
			"channels: th(스레드 — 원고 그대로 나눔, content 필요 없음) · li(링크드인 — 마인드맵으로 시작한 글은 내 글 그대로라 content 필요 없음) · card(인스타 카드뉴스) · reel(릴스·쇼츠 대본 → 인스타 릴스 + 유튜브 쇼츠 두 파일) · feed(인스타 피드) · long(유튜브 롱폼).",
			'content는 네가 원고로 직접 쓴다(원고의 문장·표현을 살리고 새 사실·숫자·사례 금지): li {"body"} 첫 줄 후킹 45자 이내, 원고를 조금 늘림, 3,000자 이내 · card {"cards": [5~7장, 장마다 한 줄, 첫 장 후킹, 끝 장 질문 3의 답], "caption", "hashtags"(5개 이하)} · reel {"script": [30~45초, 첫 3초 후킹, "[화면: AI 영상 장면 설명]" 줄과 말 줄], "caption", "hashtags"} · feed {"caption", "hashtags"} · long {"script", "caption"}.',
			"같은 원고·같은 채널 게시물이 이미 있으면 사용자에게 덮어쓰기 / 새로 / 취소를 물은 뒤 mode(overwrite | new)로 다시 부른다. overwrite는 확인 카드이고, 예약·발행한 글은 덮어쓰지 않고 새로 만든다.",
		].join(" "),
		shape: {
			draft: z.string().default(""),
			channels: z.array(z.enum(TARGET_IDS)).min(1),
			mode: z.enum(["new", "overwrite"]).optional(),
			content: z.record(z.string(), z.unknown()).default({}),
		},
		big: (a) => a.mode === "overwrite",
		async preview(ctx, a) {
			const d = await studio(ctx);
			const dr = draftBy(d.drafts, String(a.draft ?? ""), ctx.today);
			const cs = await conflictsFor(ctx.host, d, dr, targetsOf(a.channels as string[]));
			return {
				title: `원고 「${dr.title}」 → 게시물 덮어쓰기`,
				lines: cs.map((c) => `${c.target.label}: 「${c.post.title}」 ${c.locked ? "— 예약·발행한 글이라 새로 만들어요" : c.edited ? "— ⚠ 고친 흔적이 있어요(덮어쓰면 사라져요)" : "— 덮어써요"}`),
			};
		},
		async run(ctx, a) {
			const d = await studio(ctx);
			const dr = draftBy(d.drafts, String(a.draft ?? ""), ctx.today);
			if (dr.step !== "완료") throw new Error(`원고 「${dr.title}」가 아직 완료가 아니에요(단계 ${dr.step}). 사용자가 다 고쳤다고 하면 studio_draft_finish 뒤에.`);
			if (needsCheck(dr.body)) throw new Error(`글에 [확인 필요] 표시가 ${needsCheck(dr.body)}곳 남아 있어요. 사용자가 확인해서 고친 뒤에 다시 불러 주세요.`);
			const targets = targetsOf(a.channels as string[]);
			const conflicts = await conflictsFor(ctx.host, d, dr, targets);
			if (conflicts.length && !a.mode) {
				throw new Error(
					`이미 만든 게시물이 있어요: ${conflicts.map((c) => `${c.target.label} 「${c.post.title}」${c.locked ? "(예약·발행함)" : c.edited ? "(고친 흔적 있음)" : ""}`).join(", ")}. 사용자에게 덮어쓰기 / 새로 / 취소를 물은 뒤 mode로 다시 불러 주세요.`,
				);
			}
			const kinds = [...new Set(targets.map((t) => t.kind))].filter((k: ConvertKind) => !asIs(dr, k));
			const content = (a.content ?? {}) as Record<string, unknown>;
			for (const k of kinds) if (!content[k]) throw new Error(`content.${k}가 필요해요 (형식은 도구 설명).`);
			const byKind = convertReply(content, kinds);
			const plan: ConvertPlanItem[] = targets.map((t) => {
				const c = conflicts.find((x) => x.target.id === t.id);
				const over = a.mode === "overwrite" && c && !c.locked;
				const body: ConvertContent = asIs(dr, t.kind) ? asIsContent(dr, t.kind) : byKind[t.kind]!;
				return { target: t, content: body, mode: over ? "overwrite" : "new", existing: over ? c.post : undefined };
			});
			const made = await saveConversion(ctx.host, d, dr, plan, save(ctx));
			return `원고 「${dr.title}」로 게시물 ${made.length}개를 ${a.mode === "overwrite" ? "덮어쓰거나 " : ""}만들었어요 (초안): ${made.map((p) => p.split("/").slice(-2).join("/")).join(", ")}`;
		},
	},
	{
		name: "studio_newsletter_compose",
		description: [
			"「이번 주 뉴스레터」(화면과 같다): 그 주(월~금) 원고를 엮은 뉴스레터 초안 → 02 산출물/뉴스레터/YYYY-Www 제목.md (format: 주간, from: 원고들).",
			"body는 네가 엮는다: 원고를 날짜 순서대로 잇고 원고 문장은 고치지 않는다. 새로 쓰는 것은 맨 앞 인사·흐름 한두 문장, 원고 사이를 잇는 한두 문장, 맺음과 다음 주 예고(구체적인 약속 없이)뿐. 원고마다 앞에 ### 제목. 새 사실 금지. 먼저 원고 파일(02 산출물/원고/)을 읽고 쓴다.",
			"week: YYYY-Www 또는 그 주의 아무 날짜(비우면 이번 주). 이미 그 주 뉴스레터가 있으면 사용자에게 덮어쓰기 / 새로 / 취소를 물은 뒤 mode로(overwrite는 확인 카드).",
		].join(" "),
		shape: { week: z.string().default(""), title: z.string(), body: z.string(), mode: z.enum(["new", "overwrite"]).optional() },
		big: (a) => a.mode === "overwrite",
		async preview(ctx, a) {
			const d = await studio(ctx);
			const day = weekDay(String(a.week ?? ""), ctx.today);
			const ex = newsletterOf(d, isoWeekKey(day))[0];
			const edited = ex ? await newsletterEdited(ctx.host, ex) : false;
			return { title: `${isoWeekKey(day)} 뉴스레터 덮어쓰기${ex ? `: 「${ex.title}」` : ""}`, lines: [...(edited ? ["⚠ 고친 흔적이 있어요. 덮어쓰면 사라져요."] : []), ...String(a.body).split("\n").filter((l) => l.trim()).slice(0, 5)] };
		},
		async run(ctx, a) {
			const d = await studio(ctx);
			const day = weekDay(String(a.week ?? ""), ctx.today);
			const weekKey = isoWeekKey(day);
			const drafts = draftsOfWeek(d.drafts, day).filter((x) => x.body.trim());
			if (!drafts.length) throw new Error(`${weekKey}(월~금)에 원고가 없어요.`);
			const ex = newsletterOf(d, weekKey).sort((x, y) => y.path.localeCompare(x.path))[0];
			if (ex && !a.mode) throw new Error(`${weekKey} 뉴스레터 「${ex.title}」(단계 ${ex.stage})가 이미 있어요. 사용자에게 덮어쓰기 / 새로 / 취소를 물은 뒤 mode로 다시 불러 주세요.`);
			const c = newsletterReply({ title: a.title, body: a.body });
			const mode = a.mode === "overwrite" && ex && ex.stage !== "발행" ? "overwrite" : "new";
			const path = await saveNewsletter(ctx.host, d, weekKey, drafts, c, mode, mode === "overwrite" ? ex : undefined, save(ctx));
			return `${weekKey} 뉴스레터를 ${mode === "overwrite" ? "덮어썼어요" : "만들었어요"} (원고 ${drafts.length}개): ${path.split("/").pop()}`;
		},
	},
];

/** `YYYY-Www` or a date → a day of that week (empty = today). */
function weekDay(week: string, today: string): string {
	const w = week.trim();
	if (!w) return today;
	if (/^\d{4}-W\d{2}$/.test(w)) return mondayOfWeekKey(w);
	if (/^\d{4}-\d{2}-\d{2}$/.test(w)) return w;
	throw new Error("week는 YYYY-Www 또는 YYYY-MM-DD로 주세요.");
}

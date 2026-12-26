/**
 * 루미 도구 — 영어 스튜디오 (F-10 영어 공부, Flywheel AGENTS 「2-2」): 화면과 같은 코드(`../english/store.ts`)를 부른다.
 *   english_today   오늘 복습 차례 · 오늘 배운 카드 · 궁금했던 표현 · 오늘 한 복습 (읽기)
 *   english_find    카드 찾기 (읽기)
 *   english_card    「영어로 뭐라고 해?」 카드 넣기 — 사용자가 카드로 넣자고 했을 때만
 *   english_learn   서고 카드를 오늘 새 카드로
 *   english_answer  복습 카드 알았음 / 몰랐음
 * 퀴즈는 화면에서만 한다(아무것도 쓰지 않는다).
 */

import { z } from "zod";
import type { LumiTool, ToolCtx } from "./tools.ts";
import { addAskedCard, answerCard, learnCard, loadEnglish, type EnglishData } from "../english/store.ts";
import { DECKS, isDue, isLibrary, learnedOn, reviewQueue, type Card } from "../english/model.ts";
import { askedCards } from "../english/today.ts";

async function data(ctx: ToolCtx): Promise<EnglishData> {
	const d = await loadEnglish(ctx.host);
	if (!d) throw new Error("Flywheel에 `workspace: english` 요소(영어 공부)가 없어요.");
	return d;
}

function byId(d: EnglishData, id: string): Card {
	const c = d.cards.find((x) => x.id === id.trim());
	if (!c) throw new Error(`카드 ${id}를 찾지 못했어요. english_find로 id를 확인해 주세요.`);
	return c;
}

function state(c: Card): string {
	if (isLibrary(c)) return "서고";
	if (c.step === "졸업") return "졸업";
	return `${Number(c.step) + 1}단계 · 다음 ${c.next}`;
}
const row = (c: Card) => `- ${c.id} [${c.deck}] ${c.front} → ${c.back} (${state(c)})`;

export const ENGLISH_TOOLS: LumiTool[] = [
	{
		name: "english_today",
		description: "영어 스튜디오 오늘 현황(읽기만): 오늘 복습한 수, 남은 복습 카드, 오늘 배운 카드, 아직 안 익힌 「궁금했던 표현」(단축어로 보낸 것). 카드는 앞면(한국어) → 뒷면(영어).",
		shape: {},
		async run(ctx) {
			const d = await data(ctx);
			const reviewed = d.summary.known + d.summary.unknown;
			const q = reviewQueue(d.cards, ctx.today, reviewed);
			const due = d.cards.filter((c) => isDue(c, ctx.today)).length;
			const n = learnedOn(d.cards, ctx.today);
			const asked = askedCards(d.cards, ctx.today).filter(isLibrary);
			return [
				`오늘 복습 ${reviewed}장(알았음 ${d.summary.known} · 몰랐음 ${d.summary.unknown}), 남은 차례 ${q.length}장${due > q.length ? ` (하루 한도 넘는 ${due - q.length}장은 내일)` : ""}.`,
				`오늘 배운 카드 ${n.length}장.${asked.length ? ` 궁금했던 표현 ${asked.length}개: ${asked.map((c) => `${c.id} ${c.front}`).join(" / ")}.` : ""}`,
				...(q.length ? ["남은 복습:", ...q.slice(0, 10).map(row)] : []),
			].join("\n");
		},
	},
	{
		name: "english_find",
		description: "영어 카드 찾기(읽기만). query는 한국어·영어·메모 어디든. deck: 내 말 | 내 패턴 | 패턴 | 구동사. which: library(서고) | studying(복습 중) | all(기본). 최대 30개.",
		shape: { query: z.string().default(""), deck: z.enum(DECKS).optional(), which: z.enum(["library", "studying", "all"]).optional() },
		async run(ctx, a) {
			const d = await data(ctx);
			const q = String(a.query ?? "").trim().toLowerCase();
			const which = String(a.which ?? "all");
			const hits = d.cards.filter(
				(c) =>
					(!a.deck || c.deck === a.deck) &&
					(which === "all" || (which === "library" ? isLibrary(c) : !isLibrary(c))) &&
					(!q || [c.front, c.back, ...c.notes].join(" ").toLowerCase().includes(q)),
			);
			if (!hits.length) return "맞는 카드가 없어요.";
			return [`${hits.length}장${hits.length > 30 ? " (앞 30장)" : ""}`, ...hits.slice(0, 30).map(row)].join("\n");
		},
	},
	{
		name: "english_card",
		description:
			"「영어로 뭐라고 해?」 카드를 「내 말」에 넣는다(오늘 배운 카드, 내일 첫 복습). 사용자가 영어 표현을 물어서 네가 답한 뒤, 사용자가 카드로 넣자고 했을 때만 쓴다. korean은 사용자가 한 말 그대로(고치지 않는다), english는 자연스러운 구어체 한 문장, notes는 한 줄씩(예: \"wrap up — 마무리하다\", \"예: I'll wrap it up by noon. (정오까지 마무리할게.)\", \"팁: …\").",
		shape: { korean: z.string(), english: z.string(), notes: z.array(z.string()).default([]) },
		async run(ctx, a) {
			const d = await data(ctx);
			const id = await addAskedCard(ctx.host, d.element, String(a.korean), String(a.english), (a.notes as string[]) ?? [], ctx.today);
			return `「내 말」에 카드 ${id}를 넣었어요. 내일 첫 복습이에요.`;
		},
	},
	{
		name: "english_learn",
		description: "서고 카드를 오늘 새 카드로 꺼낸다(복습 일정 1단계에 들어감). 사용자가 그 카드를 오늘 익히겠다고 했을 때만. id는 english_find로.",
		shape: { id: z.string() },
		async run(ctx, a) {
			const d = await data(ctx);
			const c = byId(d, String(a.id));
			if (!isLibrary(c)) return `${c.id}는 이미 ${state(c)}예요.`;
			await learnCard(ctx.host, d.element, c, ctx.today);
			return `${c.id} 「${c.front}」를 오늘 새 카드로 넣었어요. 내일 첫 복습이에요.`;
		},
	},
	{
		name: "english_answer",
		description: "복습 카드 하나에 알았음(known=true) / 몰랐음(false). 사용자가 그 카드를 복습하고 결과를 말했을 때만. 알았음은 한 단계 위(1·3·7·14·30·60일), 몰랐음은 한 단계 아래. 오늘 기록과 수행 표(최소 복습 장수)도 화면과 똑같이 바뀐다.",
		shape: { id: z.string(), known: z.boolean() },
		async run(ctx, a) {
			const d = await data(ctx);
			const c = byId(d, String(a.id));
			if (!isDue(c, ctx.today)) return `${c.id}는 오늘 복습 차례가 아니에요 (${state(c)}).`;
			const newToday = d.cards.filter((x) => x.learned === ctx.today).length;
			const r = await answerCard(ctx.host, d.element, c, a.known === true, newToday, ctx.today);
			return `${c.id} ${a.known ? "알았음" : "몰랐음"} — 오늘 복습 ${r.reviewed}장${r.checked ? ", 영어 공부 오늘 수행 ✓" : ""}.`;
		},
	},
];

/**
 * 원고's AI calls (PRD 「6」), the same path as 글 증폭: 루미's engine, one prompt → one JSON reply,
 * no tools, nothing written by the AI. Desktop only (`ampAvailable`).
 */

import type MyLogsPlugin from "../main.ts";
import { ampAsk } from "./amp-ai.ts";
import {
	asIs,
	asIsContent,
	type ConvertContent,
	type ConvertKind,
	type ConvertTarget,
	convertReply,
	DRAFT_SYSTEM,
	draftReply,
	hasLink,
	MAP_SYSTEM,
	type MapWriteInput,
	newsletterReply,
	normalizeQuestions,
	promptConvert,
	promptDraft,
	promptMapDraft,
	promptNewsletter,
	promptQuestions,
	type QuestionsInput,
	type QuestionsReply,
	questionsReply,
	type StudioDraft,
	type WriteInput,
} from "./draft.ts";
import { channelByKey } from "./model.ts";
import type { StudioData } from "./store.ts";

const ask = <T>(plugin: MyLogsPlugin, prompt: string, signal: AbortSignal) => ampAsk<T>(plugin, prompt, { signal, instructions: DRAFT_SYSTEM });

export async function aiQuestions(plugin: MyLogsPlugin, i: QuestionsInput, signal: AbortSignal): Promise<QuestionsReply> {
	const r = await ask<{ kind?: unknown; title?: unknown; questions?: unknown }>(plugin, promptQuestions(i), signal);
	return questionsReply(r, i.avoid, i.count);
}

export async function aiDraft(plugin: MyLogsPlugin, i: WriteInput, signal: AbortSignal): Promise<string> {
	return draftReply(await ask<{ draft?: unknown }>(plugin, promptDraft(i), signal));
}

/** 마인드맵 → 초안. The web is on only when the user attached a link (and only for that link). */
export async function aiMapDraft(plugin: MyLogsPlugin, i: MapWriteInput, signal: AbortSignal): Promise<string> {
	return draftReply(await ampAsk<{ draft?: unknown }>(plugin, promptMapDraft(i), { signal, instructions: MAP_SYSTEM, web: hasLink(i.material) }));
}

/** Content for every target: 스레드 (and 내 글 → 링크드인) straight from the 원고, the rest from one AI call. */
export async function aiConvert(plugin: MyLogsPlugin, d: StudioData, draft: StudioDraft, targets: ConvertTarget[], signal: AbortSignal | null): Promise<Map<string, ConvertContent>> {
	const kinds = [...new Set(targets.map((t) => t.kind))].filter((k) => !asIs(draft, k));
	const out = new Map<string, ConvertContent>();
	let byKind: Partial<Record<ConvertKind, ConvertContent>> = {};
	if (kinds.length) {
		if (!signal) throw new Error("AI는 데스크톱 앱에서만 쓸 수 있어요.");
		const strategy: Record<string, string> = {};
		for (const t of targets) if (!asIs(draft, t.kind)) strategy[channelByKey(t.ch).name] = d.strategy.get(t.ch) ?? "";
		const q3 = normalizeQuestions(draft.questions).at(-1)?.answer ?? "";
		const r = await ask<Record<string, unknown>>(plugin, promptConvert({ title: draft.title, kind: draft.kind, body: draft.body, q3, kinds, strategy }), signal);
		byKind = convertReply(r, kinds);
	}
	for (const t of targets) out.set(t.id, asIs(draft, t.kind) ? asIsContent(draft, t.kind) : byKind[t.kind]!);
	return out;
}

export async function aiNewsletter(plugin: MyLogsPlugin, weekKey: string, drafts: StudioDraft[], signal: AbortSignal): Promise<{ title: string; body: string }> {
	return newsletterReply(await ask<{ title?: unknown; body?: unknown }>(plugin, promptNewsletter(weekKey, drafts.map((x) => ({ date: x.date, title: x.title, body: x.body }))), signal));
}

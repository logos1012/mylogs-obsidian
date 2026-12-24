/**
 * 「영어로 뭐라고 해?」 — one Korean sentence → one natural spoken English sentence, as JSON, through
 * 루미's engine (the user's own Claude Code / Codex login). No tools, no web. Desktop only.
 */

import { FileSystemAdapter, Platform } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import type { Card } from "./model.ts";

export interface AskResult {
	english: string;
	phrasal: { phrase: string; meaning: string }[];
	example: { en: string; ko: string } | null;
	tip: string | null;
	/** `card` id of a 패턴 card the sentence uses, or null. */
	pattern: string | null;
}

export const askAvailable = (plugin: MyLogsPlugin) => Platform.isDesktopApp && plugin.app.vault.adapter instanceof FileSystemAdapter;

const SYSTEM = `너는 한국어 화자의 영어 말하기 코치다. 사용자가 「영어로 뭐라고 해?」라고 묻는 한국어 한 문장을 원어민이 실제 대화에서 쓰는 자연스러운 구어체 영어 한 문장으로 바꾼다.
- 자연스러우면 구동사(phrasal verb)를 쓴다. 억지로 넣지 않는다.
- 사용자의 뜻을 바꾸거나 더하지 않는다.
- 답은 JSON 하나만. 설명 문장, 코드 블록 밖의 글을 쓰지 않는다.`;

export function askPrompt(korean: string, patterns: Pick<Card, "id" | "back">[]): string {
	const list = patterns.slice(0, 80).map((p) => `${p.id}: ${p.back}`).join("\n");
	return `한국어: ${korean.trim()}

아래 JSON 형식으로만 답한다.
{"english": "영어 한 문장", "phrasal": [{"phrase": "쓴 구동사", "meaning": "한국어 뜻"}], "example": {"en": "같은 표현을 쓴 다른 짧은 예문", "ko": "그 뜻"}, "tip": "한국 사람이 흔히 틀리는 말과 비교한 짧은 팁, 없으면 null", "pattern": "아래 패턴 가운데 이 문장이 쓴 틀의 id, 없으면 null"}

패턴 목록:
${list || "(없음)"}`;
}

export function parseAsk(raw: unknown): AskResult {
	const r = (raw ?? {}) as Record<string, unknown>;
	const english = typeof r.english === "string" ? r.english.trim() : "";
	if (!english) throw new Error("AI 답에 영어 문장이 없어요. 다시 해 주세요.");
	const phrasal = Array.isArray(r.phrasal) ? r.phrasal.filter((p): p is { phrase: string; meaning: string } => !!p && typeof p.phrase === "string" && typeof p.meaning === "string" && !!p.phrase.trim()).map((p) => ({ phrase: p.phrase.trim(), meaning: p.meaning.trim() })) : [];
	const ex = r.example as { en?: unknown; ko?: unknown } | null | undefined;
	const example = ex && typeof ex.en === "string" && ex.en.trim() ? { en: ex.en.trim(), ko: typeof ex.ko === "string" ? ex.ko.trim() : "" } : null;
	const tip = typeof r.tip === "string" && r.tip.trim() && r.tip.trim() !== "null" ? r.tip.trim() : null;
	const pattern = typeof r.pattern === "string" && /^E-\d{8}-\d+$/.test(r.pattern.trim()) ? r.pattern.trim() : null;
	return { english, phrasal, example, tip, pattern };
}

/** The note lines a card gets under its English (same shape as the moved 「영어 학습」 cards). */
export function askNotes(r: AskResult, patternBack?: string): string[] {
	return [
		...r.phrasal.map((p) => `${p.phrase} — ${p.meaning}`),
		...(r.example ? [`예: ${r.example.en}${r.example.ko ? ` (${r.example.ko})` : ""}`] : []),
		...(r.tip ? [`팁: ${r.tip}`] : []),
		...(patternBack ? [`패턴: ${patternBack}`] : []),
	];
}

/** One prompt through 루미's engine, answered with one JSON object. */
async function runJson(plugin: MyLogsPlugin, prompt: string, instructions: string, signal: AbortSignal): Promise<unknown> {
	if (!askAvailable(plugin)) throw new Error("AI는 데스크톱 앱에서만 쓸 수 있어요.");
	const { runLumi } = await import("../lumi/engines.ts");
	const s = plugin.settings;
	const engine = s.lumiEngine;
	let text = "";
	for await (const ev of runLumi(prompt, {
		engine,
		path: engine === "claude" ? s.lumiClaudePath : s.lumiCodexPath,
		model: engine === "claude" ? s.lumiClaudeModel : s.lumiCodexModel,
		vaultPath: (plugin.app.vault.adapter as FileSystemAdapter).getBasePath(),
		instructions,
		resume: null,
		signal,
		tools: { tools: [], call: async () => ({ text: "", isError: true }) },
		allowWeb: false,
	})) {
		if (ev.type === "delta") text += ev.text;
		else if (ev.type === "text") text = ev.text;
		else if (ev.type === "error") throw new Error(ev.message);
	}
	if (signal.aborted) throw new Error("멈췄어요.");
	const t = text.replace(/```(?:json)?/g, "");
	const a = t.indexOf("{");
	const b = t.lastIndexOf("}");
	if (a < 0 || b < a) throw new Error("AI 답에서 결과를 읽지 못했어요. 다시 해 주세요.");
	return JSON.parse(t.slice(a, b + 1));
}

export async function askEnglish(plugin: MyLogsPlugin, korean: string, patterns: Pick<Card, "id" | "back">[], signal: AbortSignal): Promise<AskResult> {
	return parseAsk(await runJson(plugin, askPrompt(korean, patterns), SYSTEM, signal));
}

// ── 내가 쓴 영어 문장 고치기 (「아침 시작」 영어: 오늘의 패턴 · 오늘의 한 문장) ──

import { CHECK_SYSTEM, checkPrompt, parseCheck, type Checked } from "./check.ts";
export type { Checked } from "./check.ts";

export async function checkEnglish(plugin: MyLogsPlugin, sentences: string[], use: string[], about: string, signal: AbortSignal): Promise<Checked[]> {
	return parseCheck(await runJson(plugin, checkPrompt(sentences, use, about), CHECK_SYSTEM, signal), sentences);
}

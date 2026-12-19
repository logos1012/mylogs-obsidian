/**
 * 글쓰기 주제 — AI가 새 주제를 만든다. 루미's engine (this computer: Claude Code / Codex login) is
 * used only as a text generator — no tools, no saved session; where 루미 cannot run (phone, tablet)
 * the Claude API with this device's key (설정, same key as Study). Topics land in the record's
 * 「대기 주제」 and are given one a day from there.
 */

import { Platform, requestUrl } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { LumiChat } from "../lumi/controller.ts";
import { API_URL, DEFAULT_API_MODEL } from "../study/api-engine.ts";
import { loadApiKey } from "../study/api-key.ts";
import { GENRE_DEFS, GENRES } from "./prompt-bank.ts";
import { parseAiTopics, type QueuedPrompt } from "./prompt-model.ts";

export interface AiContext {
	/** Recent pieces (title + a few lines), newest first. */
	recent: { title: string; excerpt: string }[];
	/** Topics already given or queued (not to repeat). */
	avoid: string[];
}

const INSTRUCTIONS =
	"너는 성인 작가를 위한 글쓰기 주제 출제자다. 학창 시절 백일장 · 논술 시험처럼, 받으면 생각해야만 쓸 수 있는 주제를 낸다. " +
	"유치하거나 교과서 같은 주제, 뻔한 자기계발 주제는 내지 않는다. 짧고 구체적인 한 줄로 낸다. 도구는 쓰지 않는다.";

export function aiPrompt(ctx: AiContext, n = 7): string {
	const genres = GENRES.map((g) => `${g}(${GENRE_DEFS[g].label}: ${GENRE_DEFS[g].hint})`).join(", ");
	const lines = [
		`글쓰기 주제 ${n}개를 만들어 줘.`,
		"",
		`갈래: ${genres}. 갈래를 골고루 섞어.`,
		"주제는 한국어 한 줄(40자 이내). 질문형 · 명사형 · 상황 제시형을 섞어.",
		"쓰는 사람의 최근 글을 참고해 관심사와 이어지되, 같은 이야기를 반복하게 하지 말고 한 걸음 옆이나 더 깊은 곳을 건드려.",
		"",
	];
	if (ctx.recent.length) {
		lines.push("최근 쓴 글:");
		for (const r of ctx.recent.slice(0, 8)) lines.push(`- ${r.title || "제목 없음"}: ${r.excerpt.slice(0, 120)}`);
		lines.push("");
	}
	if (ctx.avoid.length) {
		lines.push("이미 받은 주제(반복 금지):");
		for (const a of ctx.avoid.slice(0, 40)) lines.push(`- ${a}`);
		lines.push("");
	}
	lines.push("답은 다른 말 없이 한 줄에 하나씩, 이 모양으로만:", "갈래 | 주제", "예) opinion | 기억은 믿을 만한가");
	return lines.join("\n");
}

/** Can this device make AI topics now? */
export function aiAvailable(plugin: MyLogsPlugin): boolean {
	if (Platform.isDesktopApp && plugin.lumi?.available) return true;
	return !!loadApiKey(plugin.app).trim();
}

async function viaLumi(plugin: MyLogsPlugin, prompt: string): Promise<string> {
	const s = plugin.settings;
	const chat = new LumiChat(plugin.lumi, s.lumiEngine, s.lumiEngine === "claude" ? s.lumiClaudeModel : s.lumiCodexModel);
	chat.fixedTitle = "[글쓰기] 주제 만들기";
	chat.noSave = true;
	chat.instructions = INSTRUCTIONS;
	chat.toolFilter = () => false;
	await chat.send(prompt);
	const last = chat.messages[chat.messages.length - 1];
	if (!last || last.role !== "lumi") throw new Error("답을 받지 못했어요.");
	if (!last.text.trim() && last.error) throw new Error(last.error);
	return last.text;
}

async function viaApi(plugin: MyLogsPlugin, prompt: string): Promise<string> {
	const key = loadApiKey(plugin.app).trim();
	if (!key) throw new Error("이 기기에서는 설정에 Claude API 키가 있어야 AI 주제를 만들 수 있어요.");
	const r = await requestUrl({
		url: API_URL,
		method: "POST",
		contentType: "application/json",
		headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
		body: JSON.stringify({ model: plugin.settings.studyApiModel || DEFAULT_API_MODEL, max_tokens: 1500, system: INSTRUCTIONS, messages: [{ role: "user", content: prompt }] }),
		throw: false,
	});
	if (r.status >= 400) {
		const msg = (r.json as { error?: { message?: string } } | null)?.error?.message;
		throw new Error(`Claude API ${r.status}${msg ? `: ${msg}` : ""}`);
	}
	const content = (r.json as { content?: { type: string; text?: string }[] }).content ?? [];
	return content.map((b) => (b.type === "text" ? (b.text ?? "") : "")).join("\n");
}

/** New topics from the AI (already deduplicated against `ctx.avoid`). */
export async function makeAiTopics(plugin: MyLogsPlugin, ctx: AiContext): Promise<QueuedPrompt[]> {
	const prompt = aiPrompt(ctx);
	const text = Platform.isDesktopApp && plugin.lumi?.available ? await viaLumi(plugin, prompt) : await viaApi(plugin, prompt);
	const out = parseAiTopics(text, ctx.avoid);
	if (!out.length) throw new Error("주제를 알아보지 못했어요. 다시 해 주세요.");
	return out;
}

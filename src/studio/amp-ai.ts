/**
 * The studio's AI calls (원고 질문·초안·채널로·뉴스레터 엮기, and the old 글 증폭): one question → one
 * JSON answer, through 루미's engine (the user's own Claude Code / Codex login). No MyLogs tools;
 * nothing is written by the AI; web only when asked. Desktop only — the engine module is loaded on
 * first use, like 루미. Phones get 「데스크톱에서 이어서」.
 */

import { FileSystemAdapter, Platform } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { AMP_SYSTEM, parseJsonReply } from "./amp.ts";

export const ampAvailable = (plugin: MyLogsPlugin) => Platform.isDesktopApp && plugin.app.vault.adapter instanceof FileSystemAdapter;

export async function ampAsk<T>(plugin: MyLogsPlugin, prompt: string, o: { web?: boolean; signal: AbortSignal; instructions?: string }): Promise<T> {
	return parseJsonReply<T>(await ampText(plugin, prompt, o));
}

/** The same call with the answer as written, for a caller that reads it itself (삽화). */
export async function ampText(plugin: MyLogsPlugin, prompt: string, o: { web?: boolean; signal: AbortSignal; instructions?: string }): Promise<string> {
	if (!ampAvailable(plugin)) throw new Error("AI는 데스크톱 앱에서만 쓸 수 있어요.");
	const { runLumi } = await import("../lumi/engines.ts");
	const s = plugin.settings;
	const engine = s.lumiEngine;
	const vaultPath = (plugin.app.vault.adapter as FileSystemAdapter).getBasePath();
	let text = "";
	for await (const ev of runLumi(prompt, {
		engine,
		path: engine === "claude" ? s.lumiClaudePath : s.lumiCodexPath,
		model: engine === "claude" ? s.lumiClaudeModel : s.lumiCodexModel,
		vaultPath,
		instructions: o.instructions ?? AMP_SYSTEM,
		resume: null,
		signal: o.signal,
		tools: { tools: [], call: async () => ({ text: "", isError: true }) },
		allowWeb: !!o.web,
	})) {
		if (ev.type === "delta") text += ev.text;
		else if (ev.type === "text") text = ev.text;
		else if (ev.type === "error") throw new Error(ev.message);
	}
	if (o.signal.aborted) throw new Error("멈췄어요.");
	return text;
}

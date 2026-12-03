/**
 * Study chat on 루미's engines (Claude Code / Codex, the user's own login). One `LumiChat` per open
 * notebook: it keeps the engine thread, so 「이어서 묻기」 continues the same conversation, and it saves
 * the session like any 루미 conversation (title 「[Study] 노트북」). It reads the vault, never writes it —
 * except 정리본 and 지식 체계도 through the `study_*` tools, and only when asked to summarise.
 */

import type MyLogsPlugin from "../main.ts";
import { LumiChat } from "../lumi/controller.ts";
import type { ChatEngine } from "./controller.ts";

/** Free chat: look things up and bring them in, or draw a picture. The 정리본 and the map change only on 「정리 맡기기」. */
export const CHAT_TOOLS = new Set(["study_sources", "study_raw", "study_research", "study_source_add", "study_image_add"]);

/**
 * Runs in parallel. The notebook's own conversation (`main`) keeps one engine thread so 「이어서 묻기」 continues;
 * a long job (정리, 도식, 조사) or a question asked while `main` is busy gets a fresh chat of its own, so nothing
 * waits for anything else. Each fresh chat is saved as its own session.
 */
export class LumiStudyEngine implements ChatEngine {
	private main: LumiChat | null = null;
	private runs = new Map<string, LumiChat>();
	private seq = 0;

	constructor(private plugin: MyLogsPlugin) {}

	get available(): boolean {
		return this.plugin.lumi.available;
	}

	private make(title: string, save = false): LumiChat {
		const s = this.plugin.settings;
		const chat = new LumiChat(this.plugin.lumi, s.lumiEngine, s.lumiEngine === "claude" ? s.lumiClaudeModel : s.lumiCodexModel);
		chat.fixedTitle = title;
		// Only the notebook's own conversation is kept as a session; jobs and side questions leave their result in the notebook.
		chat.noSave = !save;
		return chat;
	}

	async ask(a: { title: string; prompt: string; instructions: string; tools: "none" | "chat" | "study"; runId?: string; recap?: string; onStep(s: string): void }): Promise<string> {
		const lumi = this.plugin.lumi;
		// Jobs always get their own chat; a question uses the notebook's thread unless it is busy.
		const job = a.tools === "study";
		let chat: LumiChat;
		if (!job && (this.main?.busy !== true)) chat = this.main ??= this.make(a.title, true);
		else chat = this.make(`${a.title} · ${job ? "작업" : "병렬"} ${++this.seq}`);
		const fresh = chat !== this.main;
		const id = a.runId ?? `r${this.seq}-${Date.now()}`;
		this.runs.set(id, chat);
		chat.instructions = a.instructions;
		chat.toolFilter = a.tools === "study" ? (n) => n.startsWith("study_") : a.tools === "chat" ? (n) => CHAT_TOOLS.has(n) : () => false;
		const off = lumi.on(() => {
			const last = chat.messages[chat.messages.length - 1];
			const act = last?.activity?.[last.activity.length - 1];
			if (act && chat.busy) a.onStep(act);
		});
		try {
			// A fresh thread does not know the conversation so far: the controller sends a short recap.
			await chat.send(fresh && a.recap ? `${a.recap}\n\n${a.prompt}` : a.prompt);
		} finally {
			off();
			this.runs.delete(id);
		}
		const last = chat.messages[chat.messages.length - 1];
		if (!last || last.role !== "lumi") throw new Error("답을 받지 못했어요.");
		const text = last.text.trim();
		if (!text && last.error) throw new Error(last.error);
		if (!text && !(last.actions?.length)) throw new Error("멈췄어요.");
		return text;
	}

	/** One run, or all of them without an id. */
	stop(runId?: string): void {
		if (runId) this.runs.get(runId)?.stop();
		else for (const c of this.runs.values()) c.stop();
	}

	reset(): void {
		this.stop();
		this.main = null;
	}
}

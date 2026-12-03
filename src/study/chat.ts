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
export const CHAT_TOOLS = new Set(["study_sources", "study_research", "study_source_add", "study_image_add"]);

export class LumiStudyEngine implements ChatEngine {
	private chat: LumiChat | null = null;

	constructor(private plugin: MyLogsPlugin) {}

	get available(): boolean {
		return this.plugin.lumi.available;
	}

	async ask(a: { title: string; prompt: string; instructions: string; tools: "none" | "chat" | "study"; onStep(s: string): void }): Promise<string> {
		const lumi = this.plugin.lumi;
		const s = this.plugin.settings;
		if (!this.chat) {
			this.chat = new LumiChat(lumi, s.lumiEngine, s.lumiEngine === "claude" ? s.lumiClaudeModel : s.lumiCodexModel);
			this.chat.fixedTitle = a.title;
		}
		const chat = this.chat;
		chat.instructions = a.instructions;
		chat.toolFilter = a.tools === "study" ? (n) => n.startsWith("study_") : a.tools === "chat" ? (n) => CHAT_TOOLS.has(n) : () => false;
		const off = lumi.on(() => {
			const last = chat.messages[chat.messages.length - 1];
			const act = last?.activity?.[last.activity.length - 1];
			if (act && chat.busy) a.onStep(act);
		});
		try {
			await chat.send(a.prompt);
		} finally {
			off();
		}
		const last = chat.messages[chat.messages.length - 1];
		if (!last || last.role !== "lumi") throw new Error("답을 받지 못했어요.");
		const text = last.text.trim();
		if (!text && last.error) throw new Error(last.error);
		if (!text && !(last.actions?.length)) throw new Error("멈췄어요.");
		return text;
	}

	stop(): void {
		this.chat?.stop();
	}

	reset(): void {
		this.chat?.stop();
		this.chat = null;
	}
}

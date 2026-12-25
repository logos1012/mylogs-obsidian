/**
 * The AI of 「물어보기」 and of the English sentences: 루미's own runner in its plain way (no tools, no
 * settings, no session, an empty folder), with the plugin's prompts. One call at a time, and so many a day.
 */

import { readFile } from "node:fs/promises";
import { CHECK_SYSTEM, checkPrompt, type Checked, parseCheck } from "../../src/english/check.ts";
import { runLumi } from "../../src/lumi/engines.ts";
import { askSystem } from "../../src/morning/ask.ts";
import type { MyLogsSettings } from "../../src/settings.ts";

export const MOST_PROMPT = 80_000;
export class Busy extends Error {}

export class Ai {
	private busy = false;
	private readonly tokenFile: string;
	constructor(tokenFile: string) {
		this.tokenFile = tokenFile;
	}

	private async run(s: MyLogsSettings, system: string, prompt: string, on: (text: string) => void, signal: AbortSignal): Promise<string> {
		if (this.busy) throw new Busy();
		this.busy = true;
		try {
			// read each time, so a new token needs no restart; it stays in this process and the one it starts
			if (this.tokenFile) process.env.CLAUDE_CODE_OAUTH_TOKEN = (await readFile(this.tokenFile, "utf8")).trim();
			let text = "";
			const stop = AbortSignal.any([signal, AbortSignal.timeout(180_000)]);
			for await (const ev of runLumi(prompt, {
				engine: "claude",
				path: "",
				model: s.lumiClaudeModel,
				vaultPath: "",
				instructions: system,
				resume: null,
				signal: stop,
				tools: { tools: [], call: async () => ({ text: "", isError: true }) },
				plain: { chat: true },
			})) {
				if (stop.aborted) break;
				if (ev.type === "error") throw new Error(ev.message);
				if (ev.type !== "delta" && ev.type !== "text") continue;
				text = ev.type === "delta" ? text + ev.text : ev.text;
				on(text);
			}
			return text;
		} finally {
			this.busy = false;
		}
	}

	ask(s: MyLogsSettings, web: boolean, prompt: string, on: (text: string) => void, signal: AbortSignal): Promise<string> {
		return this.run(s, askSystem(web), prompt, on, signal);
	}

	async check(s: MyLogsSettings, sentences: string[], use: string[], about: string, signal: AbortSignal): Promise<Checked[]> {
		const t = (await this.run(s, CHECK_SYSTEM, checkPrompt(sentences, use, about), () => undefined, signal)).replace(/```(?:json)?/g, "");
		const a = t.indexOf("{");
		const b = t.lastIndexOf("}");
		if (a < 0 || b < a) throw new Error("AI 답에서 결과를 읽지 못했어요. 다시 해 주세요.");
		return parseCheck(JSON.parse(t.slice(a, b + 1)), sentences);
	}
}

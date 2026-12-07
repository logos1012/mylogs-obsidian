/**
 * Study chat on the Claude API (Messages API, the user's own key). Used where 루미 cannot run — the
 * phone, the tablet — so chat, 「채팅으로 설명」, 주석 and 정리 맡기기 work there too. Same contract as
 * `LumiStudyEngine`: the notebook's own conversation keeps its turns so 「이어서 묻기」 continues; a job
 * or a question asked while that one is busy runs on a fresh thread (with the controller's recap).
 *
 * No Obsidian here: the view hands in the HTTP call and the tools, so the loop is testable.
 */

import type { ChatEngine } from "./controller.ts";

export interface ApiTool {
	name: string;
	description: string;
	/** JSON Schema of the input (an object). */
	schema: Record<string, unknown>;
	/** Runs the tool; throws with a readable message. */
	run(args: Record<string, unknown>): Promise<string>;
}

export interface ApiDeps {
	key(): string;
	model(): string;
	/** POST to the Messages API; resolves with HTTP status and parsed JSON. */
	post(body: unknown, key: string): Promise<{ status: number; json: unknown }>;
	/** The tools for one mode (`chat`: look things up · `study`: 정리본 and 지식 체계도). */
	tools(mode: "chat" | "study"): ApiTool[];
}

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; [k: string]: unknown };
type Msg = { role: "user" | "assistant"; content: string | Block[] };

export const API_URL = "https://api.anthropic.com/v1/messages";
export const DEFAULT_API_MODEL = "claude-sonnet-5-5";
/** Tool rounds in one turn before giving up (a summary reads the source in a few calls). */
const MAX_ROUNDS = 24;

const STEP: Record<string, string> = {
	study_raw: "원문을 읽는 중…",
	study_sources: "소스 목록을 보는 중…",
	study_research: "자료를 찾는 중…",
	study_source_add: "소스를 넣는 중…",
	study_image_add: "그림을 넣는 중…",
	study_summary_write: "정리본을 쓰는 중…",
	study_map_place: "지식 체계도에 넣는 중…",
	study_map_set: "지식 체계도를 고치는 중…",
	study_studio_write: "자료를 저장하는 중…",
};

export class ApiStudyEngine implements ChatEngine {
	/** The notebook's own conversation (Messages API turns). */
	private history: Msg[] = [];
	private mainBusy = false;
	private stopped = new Set<string>();
	private live = new Set<string>();
	private seq = 0;
	private deps: ApiDeps;

	constructor(deps: ApiDeps) {
		this.deps = deps;
	}

	get available(): boolean {
		return !!this.deps.key().trim();
	}

	async ask(a: { title: string; prompt: string; instructions: string; tools: "none" | "chat" | "study"; runId?: string; recap?: string; onStep(s: string): void }): Promise<string> {
		const key = this.deps.key().trim();
		if (!key) throw new Error("설정에서 Claude API 키를 넣어 주세요.");
		const job = a.tools === "study";
		const main = !job && !this.mainBusy;
		const id = a.runId ?? `r${++this.seq}-${Date.now()}`;
		const tools = a.tools === "none" ? [] : this.deps.tools(a.tools);
		const prompt = !main && a.recap ? `${a.recap}\n\n${a.prompt}` : a.prompt;
		const msgs: Msg[] = [...(main ? this.history : []), { role: "user", content: prompt }];
		if (main) this.mainBusy = true;
		this.live.add(id);
		try {
			const text = await this.loop(id, key, a.instructions, msgs, tools, job ? 32000 : 8000, a.onStep);
			if (main) this.history = msgs.slice(-40);
			return text;
		} finally {
			if (main) this.mainBusy = false;
			this.live.delete(id);
			this.stopped.delete(id);
		}
	}

	private async loop(id: string, key: string, system: string, msgs: Msg[], tools: ApiTool[], maxTokens: number, onStep: (s: string) => void): Promise<string> {
		const defs = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }));
		for (let round = 0; round < MAX_ROUNDS; round++) {
			const body: Record<string, unknown> = { model: this.deps.model().trim() || DEFAULT_API_MODEL, max_tokens: maxTokens, system, messages: msgs };
			if (defs.length) body.tools = defs;
			const r = await this.deps.post(body, key);
			if (this.stopped.has(id)) throw new Error("멈췄어요.");
			if (r.status < 200 || r.status >= 300) throw new Error(apiError(r.status, r.json));
			const res = r.json as { content?: Block[]; stop_reason?: string };
			const content = res.content ?? [];
			msgs.push({ role: "assistant", content });
			const uses = content.filter((b) => b.type === "tool_use");
			if (res.stop_reason !== "tool_use" || !uses.length) {
				const text = content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
				if (!text) throw new Error(res.stop_reason === "max_tokens" ? "답이 너무 길어 끊겼어요." : "답을 받지 못했어요.");
				return res.stop_reason === "max_tokens" ? `${text}\n\n(답이 길어서 여기서 끊겼어요.)` : text;
			}
			const results: Block[] = [];
			for (const u of uses) {
				const tool = tools.find((t) => t.name === u.name);
				onStep(STEP[u.name ?? ""] ?? `${u.name} 실행 중…`);
				let out: string;
				let isError = false;
				if (!tool) {
					out = `없는 도구예요: ${u.name}`;
					isError = true;
				} else {
					try {
						out = await tool.run((u.input ?? {}) as Record<string, unknown>);
					} catch (e) {
						out = `못 했어요: ${e instanceof Error ? e.message : String(e)}`;
						isError = true;
					}
				}
				if (this.stopped.has(id)) throw new Error("멈췄어요.");
				results.push({ type: "tool_result", tool_use_id: u.id, content: out, ...(isError ? { is_error: true } : {}) });
			}
			msgs.push({ role: "user", content: results });
			onStep("생각하는 중…");
		}
		throw new Error("도구를 너무 여러 번 불러서 멈췄어요.");
	}

	stop(runId?: string): void {
		for (const id of runId ? [runId] : [...this.live]) if (this.live.has(id)) this.stopped.add(id);
	}

	reset(): void {
		this.stop();
		this.history = [];
	}
}

function apiError(status: number, json: unknown): string {
	const msg = (json as { error?: { message?: string } } | null)?.error?.message;
	if (status === 401) return "Claude API 키가 맞지 않아요. 설정에서 다시 넣어 주세요.";
	if (status === 429) return "Claude API 사용량 한도에 걸렸어요. 잠시 뒤에 다시 해 주세요.";
	if (status === 529 || status === 503) return "Claude API가 지금 붐벼요. 잠시 뒤에 다시 해 주세요.";
	return `Claude API 오류 ${status}${msg ? `: ${msg}` : ""}`;
}

/**
 * 루미 engines — the user's own local agents, run with their own login (no API key):
 *   Claude Code through the Claude Agent SDK (`claude` executable),
 *   Codex through the Codex SDK (`codex` executable).
 *
 * Node-only (child processes). Loaded with a dynamic `import()` from `./controller.ts` the first
 * time 루미 is asked something, so the plugin still loads on a phone, where this file never runs.
 *
 * Both read the vault freely but never write it directly: Claude may Read / Glob / Grep and every other
 * built-in tool is denied, Codex runs in its read-only sandbox. Writes go through the MyLogs tools
 * (`./tools.ts`) — in-process for Claude, over `./mcp-http.ts` for Codex — so each one is recorded
 * and can be undone.
 *
 * `plain` runs are different: one question about an untrusted document, one answer, and nothing else. No tools
 * at all, none of the user's or the vault's settings and instructions, no saved session, an empty folder to run in.
 */

import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import { Codex } from "@openai/codex-sdk";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import type { ZodRawShape } from "zod";

export type EngineId = "claude" | "codex";

export type LumiEvent =
	| { type: "delta"; text: string }
	/** Whole text of the current answer so far (replaces what was streamed). */
	| { type: "text"; text: string }
	| { type: "activity"; label: string }
	| { type: "done"; sessionId: string | null }
	| { type: "error"; message: string };

/** The MyLogs tools offered for one run, and how to call them (the plugin runs them). */
export interface ToolBridge {
	tools: { name: string; description: string; shape: ZodRawShape }[];
	call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
}

export interface RunOptions {
	engine: EngineId;
	/** Executable path from settings ("" = look in the usual places). */
	path: string;
	model: string;
	vaultPath: string;
	/** 루미's instructions + the MyLogs 현황 요약 for this turn. */
	instructions: string;
	/** Engine session/thread id to continue, or null for a new conversation. */
	resume: string | null;
	signal: AbortSignal;
	tools: ToolBridge;
	/** Also allow web search / fetch (글 증폭 「근거 찾아 줘」 only). */
	allowWeb?: boolean;
	/** No tools, no settings, no session (see the top). `tools`, `resume`, `vaultPath` and `allowWeb` are not used. */
	plain?: {
		image?: { data: ArrayBuffer; mime: string; ext: string };
		/** Someone is reading along: stream the answer, with the model chosen in settings and not the small one. */
		chat?: boolean;
	};
}

const READ_TOOLS = ["Read", "Glob", "Grep"];
const WEB_TOOLS = ["WebSearch", "WebFetch"];

/** Where the installers put `claude` / `codex` (Obsidian started from the Dock has a short PATH). */
export function findExecutable(name: EngineId, configured: string): string | null {
	if (configured.trim()) return existsSync(configured.trim()) ? configured.trim() : null;
	const home = homedir();
	const candidates = [
		join(home, ".local", "bin", name),
		join(home, ".claude", "local", name),
		`/opt/homebrew/bin/${name}`,
		`/usr/local/bin/${name}`,
		join(home, ".npm-global", "bin", name),
		...(process.env.PATH ?? "").split(delimiter).filter(Boolean).map((d) => join(d, name)),
	];
	return candidates.find((p) => existsSync(p)) ?? null;
}

function envFor(exe: string): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [k, v] of Object.entries(process.env)) if (typeof v === "string") env[k] = v;
	const extra = [dirname(exe), join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
	env.PATH = [...extra, env.PATH ?? ""].filter(Boolean).join(delimiter);
	return env;
}

export async function* runLumi(prompt: string, o: RunOptions): AsyncGenerator<LumiEvent> {
	const exe = findExecutable(o.engine, o.path);
	if (!exe) {
		yield { type: "error", message: o.engine === "claude" ? "Claude Code(`claude`)를 찾지 못했어요. 설치하고 로그인한 뒤, 필요하면 설정에서 경로를 적어 주세요." : "Codex(`codex`)를 찾지 못했어요. 설치하고 로그인한 뒤, 필요하면 설정에서 경로를 적어 주세요." };
		return;
	}
	try {
		if (o.plain) yield* o.engine === "claude" ? plainClaude(prompt, exe, o) : plainCodex(prompt, exe, o);
		else if (o.engine === "claude") yield* runClaude(prompt, exe, o);
		else yield* runCodex(prompt, exe, o);
	} catch (err) {
		if (o.signal.aborted) {
			yield { type: "done", sessionId: o.resume };
			return;
		}
		yield { type: "error", message: err instanceof Error ? err.message : String(err) };
	}
}

async function* runClaude(prompt: string, exe: string, o: RunOptions): AsyncGenerator<LumiEvent> {
	const abort = new AbortController();
	o.signal.addEventListener("abort", () => abort.abort(), { once: true });
	const mylogs = createSdkMcpServer({
		name: "mylogs",
		version: "1.0.0",
		tools: o.tools.tools.map((t) =>
			tool(t.name, t.description, t.shape, async (args) => {
				const r = await o.tools.call(t.name, args as Record<string, unknown>);
				return { content: [{ type: "text" as const, text: r.text }], isError: r.isError };
			}),
		),
	});
	const q = query({
		prompt,
		options: {
			pathToClaudeCodeExecutable: exe,
			cwd: o.vaultPath,
			env: envFor(exe),
			model: o.model || undefined,
			resume: o.resume ?? undefined,
			// The vault's CLAUDE.md / .claude settings, not the user's personal setup.
			settingSources: ["project"],
			systemPrompt: { type: "preset", preset: "claude_code", append: o.instructions },
			includePartialMessages: true,
			// Reads are allowed in the callback (not `allowedTools`, which would bypass it).
			mcpServers: { mylogs },
			permissionMode: "default",
			canUseTool: async (toolName, input) =>
				READ_TOOLS.includes(toolName) || toolName.startsWith("mcp__mylogs__") || (o.allowWeb && WEB_TOOLS.includes(toolName))
					? { behavior: "allow", updatedInput: input }
					: { behavior: "deny", message: "볼트 파일은 MyLogs 도구(mcp__mylogs__*)로만 바꿔요. 맞는 도구가 없으면 무엇을 바꿀지 사용자에게 보여 주세요." },
			abortController: abort,
		},
	});
	let sessionId: string | null = o.resume;
	let text = "";
	for await (const m of q) {
		if ("session_id" in m && typeof m.session_id === "string") sessionId = m.session_id;
		if (m.type === "stream_event") {
			const ev = m.event as { type: string; delta?: { type: string; text?: string } };
			if (m.parent_tool_use_id === null && ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) {
				text += ev.delta.text;
				yield { type: "delta", text: ev.delta.text };
			}
		} else if (m.type === "assistant" && m.parent_tool_use_id === null) {
			for (const b of m.message.content as { type: string; name?: string; input?: Record<string, unknown> }[]) {
				if (b.type === "tool_use") yield { type: "activity", label: activityLabel(b.name ?? "", b.input ?? {}) };
			}
		} else if (m.type === "result") {
			if (m.subtype !== "success") yield { type: "error", message: "답을 끝까지 만들지 못했어요. 다시 물어봐 주세요." };
			else if (!text && typeof m.result === "string") yield { type: "text", text: m.result };
		}
	}
	yield { type: "done", sessionId };
}

const TOOL_LABEL: Record<string, string> = { study_raw: "원문 읽는 중", study_sources: "소스 목록 보는 중", study_research: "자료 조사 중 (몇 분 걸려요)", study_source_add: "조사 결과를 소스로 넣는 중", study_image_add: "그림 넣는 중" };

function activityLabel(name: string, input: Record<string, unknown>): string {
	const known = TOOL_LABEL[name.replace("mcp__mylogs__", "")];
	if (known) return known;
	const path = String(input.file_path ?? input.path ?? input.pattern ?? "");
	const short = path.split("/").slice(-2).join("/");
	if (name.startsWith("mcp__mylogs__")) return "MyLogs에 쓰는 중";
	if (name === "Read") return `읽는 중 · ${short}`;
	if (name === "Glob" || name === "Grep") return `찾는 중 · ${String(input.pattern ?? "")}`;
	return name;
}

async function* runCodex(prompt: string, exe: string, o: RunOptions): AsyncGenerator<LumiEvent> {
	const { openRun, token } = await import("./mcp-http.ts");
	const run = await openRun(o.tools);
	try {
		yield* codexTurn(prompt, exe, o, run.url, token);
	} finally {
		run.close();
	}
}

async function* codexTurn(prompt: string, exe: string, o: RunOptions, url: string, token: string): AsyncGenerator<LumiEvent> {
	const codex = new Codex({
		codexPathOverride: exe,
		env: { ...envFor(exe), MYLOGS_LUMI_TOKEN: token },
		// Only this server's tools are pre-approved (they are recorded and undoable); the sandbox stays read-only.
		config: { mcp_servers: { mylogs: { url, bearer_token_env_var: "MYLOGS_LUMI_TOKEN", tool_timeout_sec: 1500, default_tools_approval_mode: "approve" } } },
	});
	const opts = {
		workingDirectory: o.vaultPath,
		skipGitRepoCheck: true,
		sandboxMode: "read-only" as const,
		approvalPolicy: "never" as const,
		model: o.model || undefined,
		...(o.allowWeb ? { webSearchEnabled: true } : {}),
	};
	const thread = o.resume ? codex.resumeThread(o.resume, opts) : codex.startThread(opts);
	// Codex has no system prompt option: 루미's instructions ride in front of the message.
	const { events } = await thread.runStreamed(`${o.instructions}\n\n---\n사용자: ${prompt}`, { signal: o.signal });
	for await (const e of events) {
		if ((e.type === "item.updated" || e.type === "item.completed") && e.item.type === "agent_message") yield { type: "text", text: e.item.text };
		else if (e.type === "item.started" && e.item.type === "command_execution") yield { type: "activity", label: `살펴보는 중 · ${e.item.command.slice(0, 60)}` };
		else if (e.type === "item.started" && e.item.type === "mcp_tool_call") yield { type: "activity", label: TOOL_LABEL[(e.item as { tool?: string }).tool ?? ""] ?? "MyLogs에 쓰는 중" };
		else if (e.type === "turn.failed") yield { type: "error", message: e.error.message };
		else if (e.type === "error") yield { type: "error", message: e.message };
	}
	yield { type: "done", sessionId: thread.id };
}

// ───────────────────────── plain: a question about a document that is not trusted ─────────────────────────

const TOOL_USED = "답만 받아야 하는데 도구를 쓰려고 해서 멈췄어요.";

async function* plainClaude(prompt: string, exe: string, o: RunOptions): AsyncGenerator<LumiEvent> {
	const abort = new AbortController();
	o.signal.addEventListener("abort", () => abort.abort(), { once: true });
	if (o.signal.aborted) abort.abort();
	const cwd = mkdtempSync(join(tmpdir(), "mylogs-ai-"));
	const image = o.plain?.image;
	type Media = "image/png" | "image/jpeg" | "image/webp" | "image/gif";
	// Text and picture go in through stdin, never as an argument or a file.
	async function* ask() {
		yield {
			type: "user" as const,
			session_id: "",
			parent_tool_use_id: null,
			message: { role: "user" as const, content: [{ type: "text" as const, text: prompt }, ...(image ? [{ type: "image" as const, source: { type: "base64" as const, media_type: image.mime as Media, data: Buffer.from(image.data).toString("base64") } }] : [])] },
		};
	}
	try {
		const q = query({
			prompt: ask(),
			options: {
				pathToClaudeCodeExecutable: exe,
				cwd,
				env: { ...envFor(exe), CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
				model: o.model || undefined,
				systemPrompt: o.instructions,
				tools: [],
				mcpServers: {},
				strictMcpConfig: true,
				settingSources: [],
				settings: { disableAllHooks: true },
				skills: [],
				plugins: [],
				persistSession: false,
				maxTurns: 1,
				includePartialMessages: !!o.plain?.chat,
				thinking: { type: "disabled" },
				permissionMode: "dontAsk",
				canUseTool: async () => ({ behavior: "deny", message: "도구는 쓸 수 없어요." }),
				abortController: abort,
			},
		});
		for await (const m of q) {
			if (m.type === "system" && m.subtype === "init" && (m.tools.length || m.mcp_servers.length)) throw new Error(TOOL_USED);
			if (m.type === "assistant" && (m.message.content as { type: string }[]).some((b) => b.type === "tool_use")) throw new Error(TOOL_USED);
			if (m.type === "stream_event") {
				const ev = m.event as { type: string; delta?: { type: string; text?: string } };
				if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta" && ev.delta.text) yield { type: "delta", text: ev.delta.text };
			}
			if (m.type !== "result") continue;
			if (m.subtype === "success" && !m.is_error) yield { type: "text", text: m.result };
			else yield { type: "error", message: "답을 끝까지 만들지 못했어요. 다시 물어봐 주세요." };
		}
	} finally {
		abort.abort();
		rmSync(cwd, { recursive: true, force: true });
	}
	yield { type: "done", sessionId: null };
}

/** Everything of Codex that is, or brings, a tool. */
const CODEX_OFF = ["shell_tool", "unified_exec", "apps", "plugins", "remote_plugin", "hooks", "browser_use", "browser_use_external", "in_app_browser", "computer_use", "image_generation", "view_image", "multi_agent", "goals", "memories", "sleep_tool", "skill_search", "skill_mcp_dependency_install", "tool_suggest", "code_mode_host", "workspace_dependencies"];

type CodexModel = Record<string, unknown> & { slug: string };
/** The fast, cheap model of this user's list; else the one from settings; else the first. */
export function lightCodexModel(models: CodexModel[], preferred: string): CodexModel | null {
	const shown = models.filter((m) => m.visibility !== "hide").sort((a, b) => Number(a.priority ?? 99) - Number(b.priority ?? 99));
	return shown.find((m) => /\b(fast|affordable|small)\b/i.test(String(m.description ?? "")) || /-(mini|nano|luna)\b/.test(m.slug)) ?? shown.find((m) => m.slug === preferred) ?? shown[0] ?? null;
}

/** The model of the settings; Codex's own first one when none is set or it is gone. */
export function chosenCodexModel(models: CodexModel[], preferred: string): CodexModel | null {
	const shown = models.filter((m) => m.visibility !== "hide").sort((a, b) => Number(a.priority ?? 99) - Number(b.priority ?? 99));
	return models.find((m) => m.slug === preferred) ?? shown[0] ?? null;
}

/**
 * Codex gives tools by model, whatever the settings say (`apply_patch`, sub-agents, a script runner). So it gets
 * a model list of its own: this one model, with every tool taken off. Without that list it does not run.
 */
export const toolless = (m: CodexModel): CodexModel => ({ ...m, shell_type: "disabled", apply_patch_tool_type: null, experimental_supported_tools: [], tool_mode: "direct", multi_agent_version: null, supports_search_tool: false });

export function plainCodexArgs(dir: string, model: string, image: string | null): string[] {
	const set = (k: string, v: string | number | boolean) => ["--config", `${k}=${JSON.stringify(v)}`];
	return [
		"exec",
		"--experimental-json",
		"--ignore-user-config",
		"--ignore-rules",
		"--ephemeral",
		"--skip-git-repo-check",
		...["--sandbox", "read-only"],
		...["--cd", dir],
		...["--model", model],
		...CODEX_OFF.flatMap((f) => ["--disable", f]),
		...set("approval_policy", "never"),
		...set("web_search", "disabled"),
		...set("model_reasoning_effort", "low"),
		...set("model_catalog_json", join(dir, "models.json")),
		...set("model_instructions_file", join(dir, "instructions.txt")),
		...set("project_doc_max_bytes", 0),
		...set("tools.experimental_request_user_input.enabled", false),
		...set("skills.include_instructions", false),
		...set("skills.bundled.enabled", false),
		...["environment_context", "permissions_instructions", "apps_instructions", "collaboration_mode_instructions"].flatMap((k) => set(`include_${k}`, false)),
		...(image ? ["--image", image] : []),
	];
}

/** Started here and not through the SDK, which has no way to leave out the user's config or the session file. */
async function* plainCodex(prompt: string, exe: string, o: RunOptions): AsyncGenerator<LumiEvent> {
	const model = (o.plain?.chat ? chosenCodexModel : lightCodexModel)(codexModels() as CodexModel[], o.model);
	if (!model) throw new Error("Codex 모델 목록이 없어요. Codex를 한 번 열어 주세요.");
	const dir = mkdtempSync(join(tmpdir(), "mylogs-ai-"));
	let child: ReturnType<typeof spawn> | null = null;
	try {
		const file = (name: string, data: string | Uint8Array) => writeFileSync(join(dir, name), data, { mode: 0o600 });
		file("models.json", JSON.stringify({ models: [toolless(model)] }));
		file("instructions.txt", o.instructions);
		const image = o.plain?.image;
		if (image) file(`image.${image.ext}`, new Uint8Array(image.data));
		child = spawn(exe, plainCodexArgs(dir, model.slug, image ? join(dir, `image.${image.ext}`) : null), { cwd: dir, env: envFor(exe), signal: o.signal, stdio: ["pipe", "pipe", "ignore"] });
		const ended = new Promise<void>((resolve, reject) => {
			child!.once("error", reject);
			child!.once("close", (code) => (code === 0 ? resolve() : reject(new Error(`Codex가 답하지 못했어요 (${code ?? "멈춤"}).`))));
		});
		ended.catch(() => undefined);
		child.stdin!.on("error", () => undefined);
		child.stdin!.end(prompt);
		for await (const line of createInterface({ input: child.stdout!, crlfDelay: Infinity })) {
			if (!line.startsWith("{")) continue;
			const e = JSON.parse(line) as { type: string; item?: { type: string; text?: string } };
			if (e.item && !["agent_message", "reasoning", "error"].includes(e.item.type)) throw new Error(TOOL_USED);
			if ((e.type === "item.completed" || (o.plain?.chat && e.type === "item.updated")) && e.item?.type === "agent_message") yield { type: "text", text: e.item.text ?? "" };
			else if (e.type === "turn.failed") throw new Error("Codex가 답하지 못했어요.");
		}
		await ended;
	} finally {
		child?.kill();
		rmSync(dir, { recursive: true, force: true });
	}
	yield { type: "done", sessionId: null };
}

/** Raw entries of `~/.codex/models_cache.json`. */
function codexModels(): { slug?: string; display_name?: string; visibility?: string; priority?: number }[] {
	try {
		const raw = JSON.parse(readFileSync(join(homedir(), ".codex", "models_cache.json"), "utf8")) as { models?: { slug?: string }[] };
		return (raw.models ?? []).filter((m) => m.slug);
	} catch {
		return [];
	}
}

/** Codex models offered to this user (`~/.codex/models_cache.json`, visible ones by priority). */
export function listCodexModels(): { id: string; label: string }[] {
	return codexModels()
		.filter((m) => m.visibility !== "hide")
		.sort((a, b) => (a.priority ?? 99) - (b.priority ?? 99))
		.map((m) => ({ id: m.slug!, label: m.display_name ?? m.slug! }));
}

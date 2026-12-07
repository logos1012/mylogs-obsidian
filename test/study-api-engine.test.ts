import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiStudyEngine, type ApiDeps } from "../src/study/api-engine.ts";

type Call = { body: any; key: string };

function engine(replies: Array<{ status?: number; json: unknown }>, opts: Partial<ApiDeps> = {}) {
	const calls: Call[] = [];
	const ran: Array<{ name: string; args: unknown }> = [];
	const e = new ApiStudyEngine({
		key: () => "sk-test",
		model: () => "",
		post: async (body, key) => {
			calls.push({ body: structuredClone(body), key });
			const r = replies.shift();
			if (!r) throw new Error("no reply");
			return { status: r.status ?? 200, json: r.json };
		},
		tools: (mode) => [
			{ name: "study_raw", description: "원문", schema: { type: "object", properties: {} }, run: async (a) => (ran.push({ name: "study_raw", args: a }), "원문 내용") },
			...(mode === "study" ? [{ name: "study_summary_write", description: "쓰기", schema: { type: "object" }, run: async () => { throw new Error("깨짐"); } }] : []),
		],
		...opts,
	});
	return { e, calls, ran };
}

const text = (t: string) => ({ json: { content: [{ type: "text", text: t }], stop_reason: "end_turn" } });
const base = { title: "[Study] T", instructions: "SYS", onStep: () => {} };

test("plain answer, default model, key header, no tools for none", async () => {
	const { e, calls } = engine([text("답")]);
	assert.equal(await e.ask({ ...base, prompt: "질문", tools: "none" }), "답");
	assert.equal(calls[0].key, "sk-test");
	assert.equal(calls[0].body.model, "claude-sonnet-5-5");
	assert.equal(calls[0].body.system, "SYS");
	assert.equal(calls[0].body.tools, undefined);
});

test("tool loop runs the tool and sends the result back", async () => {
	const steps: string[] = [];
	const { e, calls, ran } = engine([
		{ json: { content: [{ type: "text", text: "볼게요" }, { type: "tool_use", id: "tu1", name: "study_raw", input: { path: "a" } }], stop_reason: "tool_use" } },
		text("근거는 이것"),
	]);
	const out = await e.ask({ ...base, prompt: "q", tools: "chat", onStep: (s) => steps.push(s) });
	assert.equal(out, "근거는 이것");
	assert.deepEqual(ran, [{ name: "study_raw", args: { path: "a" } }]);
	assert.equal(calls[0].body.tools.length, 1);
	const last = calls[1].body.messages.at(-1);
	assert.equal(last.role, "user");
	assert.deepEqual(last.content[0], { type: "tool_result", tool_use_id: "tu1", content: "원문 내용" });
	assert.ok(steps.includes("원문을 읽는 중…"));
});

test("a failing tool comes back as is_error, not a crash", async () => {
	const { e, calls } = engine([{ json: { content: [{ type: "tool_use", id: "t", name: "study_summary_write", input: {} }], stop_reason: "tool_use" } }, text("못 썼어요")]);
	assert.equal(await e.ask({ ...base, prompt: "정리", tools: "study" }), "못 썼어요");
	const r = calls[1].body.messages.at(-1).content[0];
	assert.equal(r.is_error, true);
	assert.match(r.content, /깨짐/);
	assert.equal(calls[0].body.max_tokens, 32000);
});

test("the notebook thread continues; a job does not join it", async () => {
	const { e, calls } = engine([text("하나"), text("작업"), text("둘")]);
	await e.ask({ ...base, prompt: "첫 질문", tools: "chat" });
	await e.ask({ ...base, prompt: "정리해", tools: "study", recap: "RECAP" });
	await e.ask({ ...base, prompt: "둘째 질문", tools: "chat", recap: "RECAP" });
	assert.equal(calls[1].body.messages.length, 1);
	assert.equal(calls[1].body.messages[0].content, "RECAP\n\n정리해");
	const m = calls[2].body.messages;
	assert.equal(m.length, 3);
	assert.equal(m[0].content, "첫 질문");
	assert.equal(m[2].content, "둘째 질문");
	e.reset();
});

test("errors are readable; no key means not available", async () => {
	const { e } = engine([{ status: 401, json: { error: { message: "invalid x-api-key" } } }]);
	await assert.rejects(e.ask({ ...base, prompt: "q", tools: "none" }), /키가 맞지 않아요/);
	const none = engine([], { key: () => "" });
	assert.equal(none.e.available, false);
	await assert.rejects(none.e.ask({ ...base, prompt: "q", tools: "none" }), /API 키/);
});

test("stop ends the run after the current call", async () => {
	let eng!: ApiStudyEngine;
	const { e } = engine([], {
		post: async () => {
			eng.stop("run1");
			return { status: 200, json: { content: [{ type: "text", text: "x" }], stop_reason: "end_turn" } };
		},
	});
	eng = e;
	await assert.rejects(e.ask({ ...base, prompt: "q", tools: "none", runId: "run1" }), /멈췄어요/);
});

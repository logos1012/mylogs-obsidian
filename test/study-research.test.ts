import { test } from "node:test";
import assert from "node:assert/strict";
import { accountFromError, buildResearchPrompt, parseAsideJson, runResearch, type Runner } from "../src/study/research.ts";

const OK = JSON.stringify({ session: { id: "S1" }, outcome: "completed", answer: "표…", error: null });

test("the brief demands source, base date and unit, forbids guessing and side effects", () => {
	const p = buildResearchPrompt("  아마존 연도별 설비투자  ");
	assert.match(p, /질문: 아마존 연도별 설비투자\n/);
	for (const w of ["출처 URL", "기준일", "못 찾음", "추정", "구매, 결제"]) assert.ok(p.includes(w), w);
});

test("aside --json output is read; plain text is taken as the answer; failures are reported", () => {
	assert.deepEqual(parseAsideJson(OK), { answer: "표…", session: "S1", failed: null });
	assert.equal(parseAsideJson("그냥 글").answer, "그냥 글");
	assert.match(parseAsideJson(JSON.stringify({ outcome: "timeout", answer: "", error: null })).failed ?? "", /timeout/);
	assert.equal(parseAsideJson(JSON.stringify({ outcome: "failed", answer: "", error: "boom" })).failed, "boom");
});

test("the account named by the CLI error is found", () => {
	assert.equal(accountFromError("Error: ... or rerun with --account u1."), "u1");
	assert.equal(accountFromError("Error: ... --account u0:Profile-2, then"), "u0:Profile-2");
	assert.equal(accountFromError("nothing"), null);
});

test("research runs with fixed flags and no shell, retries once with the account the CLI asks for", async () => {
	const calls: string[][] = [];
	const run: Runner = async (_exe, args) => {
		calls.push(args);
		return args.includes("--account") ? { code: 0, stdout: OK, stderr: "" } : { code: 1, stdout: "", stderr: "Error: signed out. rerun with --account u1." };
	};
	const r = await runResearch("질문", run, { exe: "/x/aside", minutes: 99 });
	assert.deepEqual([r.answer, r.account, r.session], ["표…", "u1", "S1"]);
	assert.equal(calls.length, 2);
	assert.deepEqual(calls[1].slice(0, 6), ["--account", "u1", "--json", "--permission", "guard", "--timeout"]);
	assert.equal(calls[1][6], "20m", "capped at 20 minutes");
	assert.ok(!calls[1].includes("--permission") || calls[1][calls[1].indexOf("--permission") + 1] === "guard");
	// a remembered account is used right away
	calls.length = 0;
	await runResearch("질문", run, { exe: "/x/aside", account: "u1" });
	assert.equal(calls.length, 1);
});

test("errors say what went wrong", async () => {
	const fail: Runner = async () => ({ code: 1, stdout: "", stderr: "Aside Browser is not running" });
	await assert.rejects(runResearch("q", fail, { exe: "x" }), /Aside Browser is not running/);
	await assert.rejects(runResearch("  ", fail, { exe: "x" }), /질문/);
	const empty: Runner = async () => ({ code: 0, stdout: JSON.stringify({ outcome: "completed", answer: "" }), stderr: "" });
	await assert.rejects(runResearch("q", empty, { exe: "x" }), /빈 답/);
});

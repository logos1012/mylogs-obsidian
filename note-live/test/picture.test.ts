import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checked, sheetOf } from "../server/sketch.ts";
import { promptOf, resultOf, Studio, wordsOf } from "../server/picture.ts";

const NOTE = "---\nview: 구조\n---\n# 여름이 산책\n- 준비\n  - **물** 300ml\n  - [x] 목줄\n- 여름이가 갈 곳\n\n## 말한 그대로\n- 비밀 이야기\n";

test("보내는 글: 말한 그대로는 빼고, 숨길 말은 바꾸고, 숫자는 그대로", () => {
	const w = wordsOf(NOTE, { 여름이: "개", 여름이가: "개가" });
	assert.equal(w, "개 산책\n- 준비\n  - 물 300ml\n  - (완료) 목줄\n- 개가 갈 곳");
	assert.ok(promptOf(w).includes(w));
});
test("결과 주소를 찾는다", () => {
	assert.equal(resultOf('[{"result_url":"https://x.test/a.jpeg","n":1}]'), "https://x.test/a.jpeg");
	assert.equal(resultOf("no"), "");
});

const done = async (s: Studio, text = NOTE) => {
	for (let i = 0; i < 300 && (await s.state(text)).busy; i++) await new Promise((r) => setTimeout(r, 20));
	return s.state(text);
};
test("누를 때만 한 장, 한 번에 하나, 노트가 바뀌면 알린다", async () => {
	const dir = mkdtempSync(join(tmpdir(), "note-pic-"));
	const s = new Studio({ data: dir, command: join(dir, "hf"), changed: () => undefined });
	assert.equal((await s.state(NOTE)).ready, false);
	// printed as the real command prints it; the test has no https of its own
	const url = "https://pictures.example.test/a.jpeg";
	writeFileSync(join(dir, "hf"), `#!/bin/sh\necho x >> "${dir}/calls"\nsleep 0.1\necho '[{"result_url":"${url}"}]'\n`);
	chmodSync(join(dir, "hf"), 0o755);
	const real = globalThis.fetch;
	const asked: string[] = [];
	globalThis.fetch = (async (u: string) => (asked.push(String(u)), new Response(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(3000)])))) as typeof fetch;
	try {
		assert.deepEqual([(await s.state(NOTE)).ready, (await s.state(NOTE)).pictures], [true, []]);
		assert.equal(s.start("---\nview: 구조\n---\n", "higgsfield"), false);
		assert.equal(s.start(NOTE, "higgsfield"), true);
		assert.equal(s.start(NOTE, "higgsfield"), false);
		const r = await done(s);
		assert.equal(r.error, "");
		assert.equal(r.pictures[0].same, true);
		assert.equal((await s.read(r.pictures[0].name))!.length, 3002);
		assert.equal((await s.state(`${NOTE}- 더`)).pictures[0].same, false);
		assert.equal(await s.read("../config.json"), null);
		assert.deepEqual([asked, readFileSync(join(dir, "calls"), "utf8")], [[url], "x\n"]);
	} finally {
		globalThis.fetch = real;
	}
	writeFileSync(join(dir, "hf"), "#!/bin/sh\necho 'not logged in' >&2\nexit 1\n");
	assert.equal(s.start(NOTE, "higgsfield"), true);
	assert.equal((await done(s)).error, "login");
});

const SHEET = `<svg viewBox="0 0 900 1000"><path class="p" d="M1 2L3 4" stroke="#2c2c30" fill="none"/><text x="60" y="90" font-size="60">개 산책</text><text x="60" y="200" font-size="40"><tspan x="60">물</tspan><tspan x="60" dy="48">300ml</tspan></text></svg>`;
test("코드로 그린 그림: 글자가 노트와 똑같을 때만", () => {
	const words = "개 산책\n- 물 300ml";
	const good = checked(`네:\n${SHEET}`, words);
	assert.ok("inner" in good && good.height === 1000);
	assert.ok(sheetOf(good.inner, good.height, "AA").includes("300ml"));
	const wrong = (svg: string, w = words) => {
		const r = checked(svg, w);
		return "wrong" in r ? r.wrong.join("; ") : "";
	};
	assert.match(wrong(SHEET.replace("300", "30")), /not a line.*missing: "물 300ml"/);
	assert.match(wrong(SHEET, `${words}\n- 목줄`), /missing: "목줄"/);
	assert.match(wrong(SHEET.replace("</svg>", '<text x="9" y="9" font-size="40">덤</text></svg>')), /not a line/);
	assert.match(wrong(SHEET.replace('x="60" y="90"', 'x="800" y="90"')), /over the edge/);
	for (const bad of ["<script>x()</script>", '<image href="https://x.test/a.png"/>', '<path d="M0 0" onload="x()"/>', '<rect fill="url(#a)"/>', "<path d='M0'/>", "떠도는 글"]) assert.notEqual(wrong(SHEET.replace("</svg>", `${bad}</svg>`)), "", bad);
	assert.notEqual(wrong("미안해요"), "");
});
test("코드로 그리기: 틀리면 다시 시키고, 맞으면 보여 준다", async () => {
	const dir = mkdtempSync(join(tmpdir(), "note-code-"));
	const text = "# 개 산책\n- 물 300ml\n";
	writeFileSync(join(dir, "bad"), SHEET.replace("300", "30"));
	writeFileSync(join(dir, "good"), SHEET);
	writeFileSync(join(dir, "claude"), `#!/bin/sh\ncat > "${dir}/said"\nif [ -f "${dir}/once" ]; then cat "${dir}/good"; else touch "${dir}/once"; cat "${dir}/bad"; fi\n`);
	chmodSync(join(dir, "claude"), 0o755);
	const s = new Studio({ data: join(dir, "data"), command: join(dir, "none"), claude: join(dir, "claude"), changed: () => undefined });
	assert.equal(s.start(text, "code"), true);
	const r = await done(s, text);
	assert.deepEqual([r.error, r.pictures.map((p) => p.how + p.same)], ["", ["codetrue"]]);
	assert.match(readFileSync(join(dir, "said"), "utf8"), /Put these right/);
	assert.match(String(await s.read(r.pictures[0].name)), /^<svg xmlns.*300ml/s);
	// the sheets before stay, the newest on top
	assert.equal(s.start(text, "code"), true);
	const again = await done(s, text);
	assert.equal(again.pictures.length, 2);
	assert.deepEqual(again.pictures[1], r.pictures[0]);
	assert.deepEqual((await s.state(`${text}- 더`)).pictures.map((p) => p.same), [false, false]);
	// changed since: still this note's; another title: another note's
	assert.deepEqual((await s.state(`${text}- 더`)).pictures.map((p) => p.mine), [true, true]);
	assert.deepEqual((await s.state("# 딴 노트\n- 가\n")).pictures.map((p) => p.mine), [false, false]);
	assert.equal((await s.finder())(text)[0], again.pictures[0].name);
});

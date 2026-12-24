import { test } from "node:test";
import assert from "node:assert/strict";
import { addFolder, addMaterials, cleanFolderName, folderProblem, formatMaterial, type Material, moveMaterial, newMaterial, newMaterialsNote, readFolders, readMaterials, removeFolder, renameFolder } from "../src/projects/materials.ts";

const DAY = "2026-12-24";
let n = 0;
const make = (name: string, folder?: string): Material => newMaterial({ dir: "P-1", name, folder, size: 2048, bucket: "test-bucket", now: new Date(2026, 11, 24, 10, 15, 30), random: String(++n).padStart(6, "0") });
const line = (name: string) => formatMaterial(make(name));
const at = (text: string) => Object.fromEntries(readMaterials(text).map((m) => [m.name, m.folder]));
const the = (text: string, name: string) => readMaterials(text).find((m) => m.name === name)!;
/** Everything but empty lines, in any order: nothing a person wrote may be lost. */
const words = (text: string) => text.split(/\r?\n/).filter((l) => l.trim()).sort();

test("지금 쓰는 노트는 그대로 읽히고, 폴더가 없으면 예전과 같은 자리에 적힌다", () => {
	const old = addMaterials(newMaterialsNote("P-1", DAY), [make("a.pdf"), make("b.pdf")], DAY);
	assert.deepEqual(readFolders(old), []);
	assert.deepEqual(at(old), { "a.pdf": "", "b.pdf": "" });
	const c = make("c.pdf");
	assert.equal(addMaterials(old, [c], DAY), `${old}${formatMaterial(c)}\n`);
	assert.equal(addMaterials(old, [], DAY), old);
});

test("폴더 만들기: 빈 폴더도 남고, 자료는 제목 아래에 적힌다", () => {
	const base = addMaterials(newMaterialsNote("P-1", DAY), [make("a.pdf")], DAY);
	const b = make("b.pdf", "계약");
	const t = addFolder(addFolder(base, "계약", DAY), "영상", DAY);
	assert.equal(t, `${base}\n## 계약\n\n## 영상\n`);
	assert.deepEqual(readFolders(t), ["계약", "영상"]);
	const c = make("c.pdf");
	assert.equal(addMaterials(t, [b, c], DAY), t.replace("## 계약\n", `## 계약\n\n${formatMaterial(b)}\n`).replace("\n\n## 계약", `\n${formatMaterial(c)}\n\n## 계약`));
	// 없어진 폴더로 온 자료는 폴더 밖.
	assert.equal(at(addMaterials(t, [make("d.pdf", "없음")], DAY))["d.pdf"], "");
});

test("이름: 어떤 글자든 쓴 대로 읽히고 제목 한 줄을 벗어나지 않는다", () => {
	for (const name of ["#회사", "C# 자료 #", "## 둘", "a\\b", "[[링크]] | 표", "*별* `코드` ==칠==", "%%숨김%%", "$x$ ^id", "1. 하나", "- 줄", "🎬 영상", "```", "---", "__proto__", "constructor", "\\#"]) {
		const t = addFolder("x\n", name, DAY);
		assert.deepEqual(readFolders(t), [name], name);
		assert.equal(t.split("\n").length, 4, name);
		assert.doesNotMatch(t, /(^|[^\\])#회사/);
		assert.equal(at(addMaterials(t, [make("a.pdf", name)], DAY))["a.pdf"], name);
		assert.deepEqual(readFolders(renameFolder(t, name, "새 이름", DAY)!), ["새 이름"]);
	}
	assert.equal(cleanFolderName("  계약\r\n## 서류\t2 "), "계약 ## 서류 2");
	assert.equal(cleanFolderName("계약".normalize("NFD")), "계약");
	for (const bad of ["", "  ", "\n", "\u200b"]) assert.match(folderProblem(bad, [])!, /이름을 적어/);
	assert.match(folderProblem("가".repeat(61), [])!, /60자/);
	assert.match(folderProblem(" 계약 ", ["계약"])!, /같은 이름/);
	assert.throws(() => addFolder("## 계약\n", "계약", DAY), /같은 이름/);
	assert.throws(() => renameFolder("## 계약\n\n## 영상\n", "계약", "영상", DAY), /같은 이름/);
	assert.equal(renameFolder("## 계약\n", "계약", "계약 ", DAY), "## 계약\n");
});

const MINE = ["---", "type: project-materials", `updated: ${DAY}`, "---", "", "# 참고자료", "내 글", "", line("root.pdf"), "", "## 계약 ##", "이 폴더는 이번 주에 정리", "", line("one.pdf") + " 중요", "    - 3쪽만", "", "  둘째 문단", line("two.pdf"), "", "### 더 볼 것", "- https://example.com", "", "```", "## 코드 안", "```", "", "## 빈 폴더", "", "# 다른 글", "끝"];

for (const [label, eol] of [["LF", "\n"], ["CRLF", "\r\n"]] as const) test(`옮기기: 메모가 함께 가고 나머지는 그대로다 (${label})`, () => {
	const t = MINE.join(eol);
	assert.deepEqual(readFolders(t), ["계약", "빈 폴더"]);
	assert.deepEqual(at(t), { "root.pdf": "", "one.pdf": "계약", "two.pdf": "계약" });
	const moved = moveMaterial(t, the(t, "one.pdf"), "빈 폴더", DAY)!;
	assert.deepEqual(words(moved), words(t));
	const one = the(t, "one.pdf").raw;
	assert.ok(moved.includes(["## 빈 폴더", "", one, "    - 3쪽만", "", "  둘째 문단", "", "# 다른 글", "끝"].join(eol)), moved);
	assert.ok(moved.includes(["정리", "", the(t, "two.pdf").raw, "", "### 더"].join(eol)));
	assert.equal(moved.includes("\r\n"), eol === "\r\n");
	assert.doesNotMatch(moved.replace(/\r\n/g, ""), eol === "\n" ? /\r/ : /\n/);
	// 폴더 밖으로 뺐다가 다시 넣어도 빈 줄이 늘지 않는다.
	const out = moveMaterial(moved, the(moved, "one.pdf"), "", DAY)!;
	assert.ok(out.includes([the(t, "root.pdf").raw, one, "    - 3쪽만", "", "  둘째 문단", "", "## 계약"].join(eol)), out);
	assert.equal(moveMaterial(out, the(out, "one.pdf"), "빈 폴더", DAY), moved);
	assert.equal(moveMaterial(moved, the(moved, "one.pdf"), "빈 폴더", DAY), moved);
	assert.equal(moveMaterial(t, { ...the(t, "one.pdf"), folder: "" }, "빈 폴더", DAY), null);
	assert.equal(moveMaterial(t, the(t, "one.pdf"), "없음", DAY), null);
});

test("없애기: 안의 자료와 글은 모두 폴더 밖으로 나온다", () => {
	for (const eol of ["\n", "\r\n"]) {
		const t = MINE.join(eol);
		const x = removeFolder(t, "계약", DAY)!;
		assert.deepEqual(readFolders(x), ["빈 폴더"]);
		assert.deepEqual(at(x), { "root.pdf": "", "one.pdf": "", "two.pdf": "" });
		assert.deepEqual(words(x), words(t).filter((l) => l !== "## 계약 ##"));
		const y = removeFolder(t, "빈 폴더", DAY)!;
		assert.equal(y, t.replace(`## 빈 폴더${eol}${eol}`, ""));
	}
	// 자료만 있는 폴더는 앞 목록에 바로 이어진다. 앞 폴더에 섞이지 않는다.
	const [a, b, c] = [line("a.pdf"), line("b.pdf"), line("c.pdf")];
	assert.equal(removeFolder(`${a}\n\n## 하나\n\n${b}\n\n## 둘\n\n${c}`, "둘", DAY), `${a}\n${c}\n\n## 하나\n\n${b}\n\n`);
	assert.equal(removeFolder("## 하나\n", "없음", DAY), null);
	assert.equal(removeFolder("## 하나\n", "", DAY), null);
});

test("이름 바꾸기: 제목 줄만 바뀐다. 손으로 만든 같은 이름 둘은 한 폴더로 본다", () => {
	const t = MINE.join("\r\n");
	assert.equal(renameFolder(t, "계약", "계약서", DAY), t.replace("## 계약 ##", "## 계약서"));
	assert.equal(renameFolder(t, "없음", "계약서", DAY), null);
	const twice = `## 하나\n\n${line("a.pdf")}\n\n## 둘\n\n## 하나\n${line("b.pdf")}\n`;
	assert.deepEqual(readFolders(twice), ["하나", "둘"]);
	assert.deepEqual(at(twice), { "a.pdf": "하나", "b.pdf": "하나" });
	assert.deepEqual(at(renameFolder(twice, "하나", "셋", DAY)!), { "a.pdf": "셋", "b.pdf": "셋" });
	const gone = removeFolder(twice, "하나", DAY)!;
	assert.deepEqual([readFolders(gone), at(gone)], [["둘"], { "a.pdf": "", "b.pdf": "" }]);
});

test("닫히지 않은 코드 칸이 폴더를 삼키게 되는 저장은 하지 않는다", () => {
	assert.throws(() => addFolder("```\n글\n", "계약", DAY), /코드 칸/);
	assert.throws(() => removeFolder("## 하나\n\n## 둘\n```\n글\n", "둘", DAY), /코드 칸/);
});

test("아무 순서로 옮기고 바꾸고 없애도 자료와 메모를 잃지 않는다", () => {
	let seed = 7;
	const rnd = (k: number) => (seed = (seed * 48271) % 2147483647) % k;
	for (let round = 0; round < 40; round++) {
		let t = MINE.join(round % 2 ? "\r\n" : "\n");
		const rest = (x: string) => words(x).filter((l) => !/^## (?!코드)/.test(l));
		const want = rest(t);
		for (let i = 0; i < 25; i++) {
			const fs = readFolders(t), ms = readMaterials(t);
			const f = fs[rnd(Math.max(1, fs.length))];
			const k = rnd(5);
			if (k === 0) t = addFolder(t, `폴더 ${round}-${i} #`, DAY);
			else if (k === 1 && f) t = renameFolder(t, f, `이름 ${round}-${i}`, DAY)!;
			else if (k === 2 && f) t = removeFolder(t, f, DAY)!;
			else t = moveMaterial(t, ms[rnd(ms.length)], rnd(3) && f ? f : "", DAY)!;
			assert.deepEqual(rest(t), want);
			assert.ok(t.includes("    - 3쪽만") && /중요\r?\n    - 3쪽만\r?\n\r?\n  둘째 문단/.test(t));
		}
	}
});

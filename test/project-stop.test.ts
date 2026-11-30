// Projects 「중단」 (2026-11-30): a second way to end a project, distinct from 완료.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseFrontmatterText } from "../src/pinboard/model.ts";
import {
	buildKanban,
	columnOf,
	groupByArea,
	hubLocation,
	isCompleted,
	isStopped,
	parseProject,
	type Project,
	stateOf,
	stoppedProjects,
	timelineBars,
	timelineYears,
} from "../src/projects/model.ts";
import { applyHubChange, formatLogEntry, getFmValue, moveRowToDone, parseRegistry, statusChangeTexts, stoppedReason, stoppedResult } from "../src/projects/ops.ts";
import { projectStatusTargets } from "../src/projects/mobile-targets.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fx = (p: string) => readFileSync(join(here, "fixtures/projects", p), "utf8");

function load(text: string, path: string): Project {
	const { data, body } = parseFrontmatterText(text);
	const loc = hubLocation(path, "05 Project Folders", "10 Archive Box/Projects");
	assert.ok(loc, path);
	const p = parseProject(data, body, loc, path);
	assert.ok(p, path);
	return p;
}

const ARCHIVED = "10 Archive Box/Projects/회사/연말 보고서/연말 보고서.md";
const done = () => load(fx("vault/hub-done.md"), ARCHIVED);
const stopped = () => load(fx("vault/hub-done.md").replace("status: 완료", "status: 중단"), ARCHIVED);
const active = () => load(fx("vault/hub-active.md"), "05 Project Folders/개인/혼팀 브랜드/혼팀 브랜드.md");

test("an archived hub with status: 중단 reads as 중단, not 완료", () => {
	const s = stopped();
	assert.equal(s.archived, true);
	assert.equal(s.status, "중단");
	assert.equal(isStopped(s), true);
	assert.equal(isCompleted(s), false);
	assert.equal(stateOf(s), "중단");
	assert.equal(columnOf(s), "완료", "it sits under the 완료 column (folded)");
	const d = done();
	assert.equal(isStopped(d), false);
	assert.equal(isCompleted(d), true);
	assert.equal(stateOf(d), "완료");
	// anything else archived stays 완료
	assert.equal(stateOf({ ...d, status: "진행" }), "완료");
	// a live hub is never 중단 (중단 is reached only through the archive flow)
	assert.equal(isStopped({ ...active(), status: "중단" }), false);
});

test("kanban: the 완료 column shows only 완료; 중단 is a separate folded list", () => {
	const ps = [
		active(),
		{ ...done(), id: "d1", completed: "2026-05-20" },
		{ ...done(), id: "d2", completed: "2026-06-20" },
		{ ...stopped(), id: "s1", completed: "2026-07-01" },
		{ ...stopped(), id: "s2", completed: "2026-08-01", scope: "개인" },
	];
	const col = buildKanban(ps).find((c) => c.status === "완료")!;
	assert.deepEqual(col.cards.map((c) => c.id), ["d2", "d1"]);
	assert.equal(col.total, 2, "중단 is not counted as 완료");
	assert.deepEqual(col.stopped?.map((c) => c.id), ["s2", "s1"]);
	assert.deepEqual(buildKanban(ps, "회사").find((c) => c.status === "완료")!.stopped?.map((c) => c.id), ["s1"]);
	for (const c of buildKanban(ps).filter((c) => c.status !== "완료")) assert.equal(c.stopped, undefined);
	// list view: 중단 is not in the area groups, but folded at the end
	assert.deepEqual(groupByArea(ps).flatMap((g) => g.projects.map((p) => p.id)).sort(), ["P-honteam", "d1", "d2"].sort());
	assert.deepEqual(stoppedProjects(ps).map((p) => p.id), ["s2", "s1"]);
	assert.deepEqual(stoppedProjects(ps, "개인").map((p) => p.id), ["s2"]);
});

test("완료 타임라인 excludes 중단 projects", () => {
	const s = { ...stopped(), started: "2024-02-01", completed: "2024-03-01" };
	assert.deepEqual(timelineYears([done(), s]), [2026]);
	assert.deepEqual(timelineBars([done(), s], 2026).map((b) => b.project.id), ["P-report"]);
	assert.equal(timelineBars([s], 2024).length, 0);
});

test("status pickers: 중단 is offered only as 「중단하기…」 (the archive flow), never for archived cards", () => {
	const t = projectStatusTargets({ status: "진행", archived: false });
	assert.deepEqual(t.map((x) => x.status), ["후보", "대기", "보류", "완료", "중단"]);
	assert.equal(t.find((x) => x.status === "중단")?.label, "중단하기…");
	assert.deepEqual(projectStatusTargets({ status: "중단", archived: true }), []);
});

test("stoppedResult / stoppedReason: 「중단: 이유」, never doubled", () => {
	assert.equal(stoppedResult("우선순위가 바뀜"), "중단: 우선순위가 바뀜");
	assert.equal(stoppedResult("중단: 우선순위가 바뀜"), "중단: 우선순위가 바뀜");
	assert.equal(stoppedResult(" 두 줄\n이유 "), "중단: 두 줄 이유");
	assert.equal(stoppedReason("중단: 우선순위가 바뀜"), "우선순위가 바뀜");
});

test("close as 중단: log entry, log index line, hub decision and registry change say 중단 + reason", () => {
	const p = active();
	const t = statusChangeTexts(p, "중단", "2026-11-30", { result: stoppedResult("다른 프로젝트에 집중하기로 함") });
	assert.equal(
		formatLogEntry(t.entry),
		[
			"## 2026-11-30 — 상태 변경: 진행 → 중단 (다른 프로젝트에 집중하기로 함)",
			"",
			"- **맥락:** MyLogs Project Folders 화면에서 사용자가 상태를 바꿈",
			"- **수행:** 허브 `status`를 중단으로 변경, 폴더를 Archive Box로 옮김",
			"- **결과:** 중단: 다른 프로젝트에 집중하기로 함",
			"- **결정:** 프로젝트를 끝내지 않고 중단한다. 이유: 다른 프로젝트에 집중하기로 함. 사용자 결정",
			"- **미해결:** 없음",
			"- **다음:** 없음 (중단, Archive Box로 옮김)",
			"- **근거:** MyLogs 플러그인, 사용자 조작",
		].join("\n"),
	);
	assert.equal(t.recent, "상태 변경: 진행 → 중단 (다른 프로젝트에 집중하기로 함)");
	assert.equal(t.change, "P-honteam 상태 진행 → 중단 (다른 프로젝트에 집중하기로 함), 「완료」 표로 옮김 (플러그인)");
	// 완료 is unchanged
	const c = statusChangeTexts(p, "완료", "2026-11-30", { result: "릴스 30개 발행" });
	assert.equal(c.entry.result, "완료. 릴스 30개 발행");
	assert.equal(c.change, "P-honteam 상태 진행 → 완료, 「완료」 표로 옮김 (플러그인)");
});

test("close as 중단: hub status / completed / 결과 line, registry row 「중단: 이유」 in the 완료 table", () => {
	const hub = applyHubChange(fx("vault/hub-active.md"), { today: "2026-11-30", status: "중단", completed: "2026-11-30", result: stoppedResult("하지 않기로 함") });
	assert.equal(getFmValue(hub, "status"), "중단");
	assert.equal(getFmValue(hub, "completed"), "2026-11-30");
	assert.match(hub, /- \*\*결과:\*\* 중단: 하지 않기로 함/);
	const r = moveRowToDone(fx("vault/registry-filled.md"), {
		id: "P-honteam",
		name: "혼팀 브랜드",
		scope: "개인",
		started: "2026-09-01",
		completed: "2026-11-30",
		result: stoppedResult("하지 않기로 함"),
		path: "10 Archive Box/Projects/개인/혼팀 브랜드",
	});
	assert.ok(r.ok);
	const reg = parseRegistry(r.text);
	assert.deepEqual(reg.active.map((a) => a.id), ["P-other"]);
	assert.equal(reg.done[0].result, "중단: 하지 않기로 함");
});

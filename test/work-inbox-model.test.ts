import { test } from "node:test";
import assert from "node:assert/strict";
import { ro, parseRequestNote, parseRegistry, registrySetStatus, setNoteStatus, sortActive, dLabel, isEnded, matchesQuery, sameSeries, groupEndedByYear, requestIdOf, stripRequestField, effectiveDue, prependRegistryLog } from "../src/work-inbox/model.ts";
import { scanDesk, scanPad, scanWall, openRefs } from "../src/work-inbox/calendar.ts";
import { newMonthSkeleton } from "../src/desk/model.ts";
import { parseItem } from "../src/parser.ts";
import { hubLocation } from "../src/projects/model.ts";
import { splitTitle } from "../src/title.ts";
import { ONE_NOTE, ONE_PATH, OLD_NOTE, WEEK_NOTE, WEEK_PATH, REGISTRY, DESK_LINE, deskDec, WI_ROOT } from "./support/work-inbox-fixtures.ts";

test("노트: 단발 건 frontmatter와 섹션", () => {
	const r = parseRequestNote(ONE_PATH, ONE_NOTE)!;
	assert.equal(r.id, "R-20261201-1");
	assert.equal(r.title, "독서 동아리 예산 조사");
	assert.equal(r.requester, "박서연 (총무팀)");
	assert.equal(r.due, "2026-12-04");
	assert.equal(r.status, "접수");
	assert.equal(r.series, "동아리 예산 조사");
	assert.equal(r.project, "");
	assert.equal(r.weekly, false);
	assert.equal(r.side, "회사");
	assert.equal(parseRequestNote("x.md", ONE_NOTE, "개인")!.side, "개인");
	assert.deepEqual(r.issues, []);
	assert.match(r.sections.get("작성할 것")!, /C열/);
	assert.match(r.sections.get("원문")!, /박서연입니다/);
	assert.equal(r.folder, ONE_PATH.slice(0, ONE_PATH.lastIndexOf("/")));
});

test("노트: 빈 due · 빈 series, type이 다르면 null", () => {
	const r = parseRequestNote(ONE_PATH, ONE_NOTE.replace("due: 2026-12-04", "due:").replace("series: 동아리 예산 조사", "series:"))!;
	assert.equal(r.due, "");
	assert.equal(r.series, "");
	assert.equal(dLabel(r.due, "2026-12-01"), "");
	assert.equal(parseRequestNote("x.md", ONE_NOTE.replace("type: work-request", "type: project")), null);
});

test("노트: 매주 노트는 ## 기록의 날짜 칸을 최신순으로", () => {
	const r = parseRequestNote(WEEK_PATH, WEEK_NOTE)!;
	assert.equal(r.weekly, true);
	assert.equal(r.received, "");
	assert.equal(r.due, "");
	assert.deepEqual(r.records.map((x) => x.date), ["2026-11-24", "2026-11-17"]);
	assert.equal(r.records[0].due, "2026-11-26");
	assert.equal(r.records[0].requester, "이도윤 (교육팀)");
	assert.equal(effectiveDue(r), "2026-11-26");
	assert.deepEqual(r.issues, []);
});

test("D-n, 정렬, 검색, series", () => {
	assert.equal(dLabel("2026-12-04", "2026-12-01"), "D-3");
	assert.equal(dLabel("2026-12-01", "2026-12-01"), "D-day");
	assert.equal(dLabel("2026-11-30", "2026-12-01"), "D+1");
	const a = parseRequestNote(ONE_PATH, ONE_NOTE)!;
	const b = parseRequestNote("x/y.md", ONE_NOTE.replace("R-20261201-1", "R-20261201-2").replace("due: 2026-12-04", "due:"))!;
	const c = parseRequestNote("x/z.md", ONE_NOTE.replace("R-20261201-1", "R-20261201-3").replace("due: 2026-12-04", "due: 2026-12-02"))!;
	assert.deepEqual(sortActive([b, a, c]).map((x) => x.id), ["R-20261201-3", "R-20261201-1", "R-20261201-2"]);
	assert.ok(matchesQuery(a, "박서연"));
	assert.ok(matchesQuery(a, "동아리 예산"));
	assert.ok(!matchesQuery(a, "출석"));
	const old = parseRequestNote("o/o.md", OLD_NOTE)!;
	assert.deepEqual(sameSeries([a, old, b], a).map((x) => x.id), ["R-20261201-2", "R-20260901-2"]);
	assert.deepEqual(groupEndedByYear([old]).map(([y]) => y), ["2026"]);
	assert.ok(isEnded("끝") && isEnded("취소") && !isEnded("제출"));
});

test("노트 상태: status와 updated만 바뀐다", () => {
	const out = setNoteStatus(ONE_NOTE, "작성 중", "2026-12-02");
	const before = ONE_NOTE.split("\n"), after = out.split("\n");
	assert.equal(before.length, after.length);
	const diff = before.map((l, i) => (l === after[i] ? null : [l, after[i]])).filter(Boolean);
	assert.deepEqual(diff, [["status: 접수", "status: 작성 중"], ["updated: 2026-12-01", "updated: 2026-12-02"]]);
});

test("등록부: 행 읽기", () => {
	const reg = parseRegistry(REGISTRY);
	assert.equal(reg.team, "독서지원팀");
	assert.equal(reg.rows.length, 2);
	assert.equal(reg.rows[0].table, "진행 중");
	assert.equal(reg.rows[0].get("마감"), "2026-12-04");
	assert.equal(reg.rows[1].get("이름"), "주간 독서 모임 출석표");
});

test("등록부: 상태 칸, 끝 → 끝남으로, 되돌리면 진행 중으로, 변경 기록과 updated", () => {
	const r = parseRequestNote(ONE_PATH, ONE_NOTE)!;
	const w = registrySetStatus(REGISTRY, r, "작성 중", "2026-12-02", "R-20261201-1 상태 접수 → 작성 중");
	assert.ok(w.ok);
	if (!w.ok) return;
	let reg = parseRegistry(w.text);
	assert.equal(reg.rows.find((x) => x.cells[0] === "R-20261201-1")!.get("상태"), "작성 중");
	assert.equal(w.moved, false);
	assert.match(w.text, /## 변경 기록\n- 2026-12-02: R-20261201-1 상태 접수 → 작성 중 \(플러그인\)\n- 2026-12-01: 업무함 시작/);
	assert.match(w.text, /updated: 2026-12-02/);
	const e = registrySetStatus(w.text, r, "끝", "2026-12-05", "끝");
	assert.ok(e.ok && e.moved);
	if (!e.ok) return;
	reg = parseRegistry(e.text);
	const row = reg.rows.find((x) => x.cells[0] === "R-20261201-1")!;
	assert.equal(row.table, "끝남");
	assert.equal(row.get("상태"), "끝");
	assert.equal(row.get("경로"), r.folder);
	assert.equal(reg.rows.filter((x) => x.table === "진행 중").length, 0);
	const back = registrySetStatus(e.text, r, "제출", "2026-12-06", "되돌림");
	assert.ok(back.ok && back.moved);
	if (!back.ok) return;
	assert.equal(parseRegistry(back.text).rows.find((x) => x.cells[0] === "R-20261201-1")!.table, "진행 중");
	// The 매주 table and the 기본 정보 are untouched.
	assert.ok(back.text.includes("| R-20261103-1 | 주간 독서 모임 출석표 |"));
	assert.ok(back.text.includes("- 팀명: 독서지원팀"));
});

test("등록부: 매주 노트는 행을 옮기지 않고, 없는 행은 노트로 만든다", () => {
	const wk = parseRequestNote(WEEK_PATH, WEEK_NOTE)!;
	const w = registrySetStatus(REGISTRY, wk, "끝", "2026-12-02", "끝");
	assert.ok(w.ok && !w.moved);
	if (!w.ok) return;
	assert.equal(parseRegistry(w.text).rows.find((x) => x.cells[0] === "R-20261103-1")!.table, "매주");
	const r = parseRequestNote("a/b.md", ONE_NOTE.replace("R-20261201-1", "R-20261202-1"))!;
	const add = registrySetStatus(REGISTRY, r, "작성 중", "2026-12-02", "추가");
	assert.ok(add.ok && add.added);
	if (!add.ok) return;
	assert.equal(parseRegistry(add.text).rows.find((x) => x.cells[0] === "R-20261202-1")!.get("상태"), "작성 중");
	assert.match(add.text, /등록부에 없던 행을 노트로 만듦/);
});

test("변경 기록 섹션이 없으면 끝에 만든다", () => {
	const t = prependRegistryLog("# x\n", "2026-12-01", "a");
	assert.match(t, /## 변경 기록\n- 2026-12-01: a \(플러그인\)/);
});

test("달력 줄: (request::) 추출 · 제목에서 숨김 · 고칠 때 보존", async () => {
	const it = parseItem(DESK_LINE.slice(2));
	assert.equal(requestIdOf(it.fields), "R-20261201-1");
	assert.equal(splitTitle(it.text).title, "동아리 예산 조사 제출");
	assert.ok(!it.text.includes("request"));
	assert.equal(stripRequestField("영발 (request:: R-1) #회사"), "영발 #회사");
	// Editing a Desk line keeps the unknown field (planEdit).
	const { parseMonthFile } = await import("../src/desk/model.ts");
	const { planEdit, runPlan } = await import("../src/desk/ops.ts");
	const text = deskDec(newMonthSkeleton(2026, 12, "2026-12-01"));
	const m = parseMonthFile(text, 2026, 12);
	const src = m.days.get("2026-12-04")!.find((x) => x.line.includes("request::"))!;
	const plan = planEdit(src, { text: "동아리 예산 조사 최종 제출 — 총무팀 박서연" }, [], null, "2026-12-01");
	const r = runPlan(plan, { "2026-12": text });
	assert.ok(r.ok);
	if (r.ok) assert.match(r.files["2026-12"], /- \[ \] 동아리 예산 조사 최종 제출 — 총무팀 박서연 \(request:: R-20261201-1\) #회사/);
});

test("달력 스캔: Desk · Wall · Daily Pad", () => {
	const desk = scanDesk(deskDec(newMonthSkeleton(2026, 12, "2026-12-01")), 2026, 12, "03 Desk Calendar/2026/2026-12.md");
	assert.equal(desk.length, 1);
	assert.equal(desk[0].date, "2026-12-04");
	assert.equal(desk[0].where, "Desk 12/04");
	assert.equal(desk[0].anchor, "03 Desk Calendar/2026/2026-12#2026-12-04");
	assert.equal(desk[0].title, "동아리 예산 조사 제출");
	assert.equal(openRefs(desk).length, 1);
	const wall = scanWall("---\nupdated: 2026-12-01\n---\n\n## 인박스\n- [ ] 출석표 (request:: R-20261103-1) #회사\n\n## 2027-01\n- [ ] 1/05 예산 조사 제출 (request:: R-20261201-1) #회사\n", 2027, "02 Wall Calendar/2027.md");
	assert.deepEqual(wall.map((r) => [r.id, r.month, r.date]), [["R-20261201-1", "2027-01", "2027-01-05"], ["R-20261103-1", "2027", ""]]);
	const pad = scanPad("# 2026-12-04\n\n## 회사 할 일\n- [x] 동아리 예산 조사 제출 (request:: R-20261201-1)\n", "2026-12-04", "04 Daily Pad/2026/2026-12-04.md");
	assert.equal(pad[0].where, "Daily Pad 12/04 · 회사 할 일");
	assert.equal(pad[0].status, "done");
	assert.equal(openRefs(pad).length, 0);
});

test("업무함 노트는 프로젝트 허브 경로가 아니다 (칸반·리스트에 섞이지 않음)", () => {
	assert.equal(hubLocation(ONE_PATH, "05 Project Folders", "10 Archive Box/Projects"), null);
	assert.equal(hubLocation(WEEK_PATH, "05 Project Folders", "10 Archive Box/Projects"), null);
	assert.equal(hubLocation(`${WI_ROOT}/회사 업무함 Index.md`, "05 Project Folders", "10 Archive Box/Projects"), null);
});

test("등록부 고치기는 파일 끝 줄바꿈을 지킨다, 조사 「로 / 으로」", () => {
	const r = parseRequestNote(ONE_PATH, ONE_NOTE)!;
	const w = registrySetStatus(REGISTRY, r, "작성 중", "2026-12-02", "x");
	assert.ok(w.ok && w.text.endsWith("\n") && !w.text.endsWith("\n\n"));
	const noNl = REGISTRY.replace(/\n$/, "");
	const w2 = registrySetStatus(noNl, r, "끝", "2026-12-02", "x");
	assert.ok(w2.ok && !w2.text.endsWith("\n"));
	assert.ok(prependRegistryLog(REGISTRY, "2026-12-02", "y").endsWith("## 변경 기록\n- 2026-12-02: y (플러그인)\n- 2026-12-01: 업무함 시작 (Aside)\n"));
	assert.deepEqual(["접수", "작성 중", "제출", "끝", "취소", "진행"].map(ro), ["로", "으로", "로", "으로", "로", "으로"]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlanIndex, groupPlan, hubMsMap, placeLine, type HubInput } from "../src/plan/structure.ts";
import { readMilestones } from "../src/projects/milestones.ts";

// 김하루의 독서 모임 프로젝트 (예시).
const HUB = `---
id: P-book-club
---
# 독서 모임

## 마일스톤
- [ ] 첫 모임 열기 (due:: 2026-12-10) (ms:: M-aaaaaaaa)
- [x] 회원 5명 모으기 (due:: 2026-11-20) (ms:: M-bbbbbbbb)
- [ ] 회원 수 (kind:: 성과) (current:: 3) (target:: 10) (due:: 2026-12-31)

## 할 일
- [ ] 장소 정하기 (ms:: M-aaaaaaaa)
    - [x] 후보 카페 세 곳 보기 (task:: T-1)
    - 발제문 쓰기 (task:: T-2) (project:: P-book-club)
- 모집 글 올리기 (task:: T-3) (project:: P-book-club) (ms:: M-bbbbbbbb)
- [ ] 굿즈 아이디어 (task:: T-4)
`;
const hub = (): HubInput => ({ id: "P-book-club", title: "독서 모임", name: "독서 모임", path: "05 Project Folders/개인/독서 모임/독서 모임.md", scope: "개인", status: "진행", archived: false, text: HUB, source: readMilestones(HUB).source, milestones: readMilestones(HUB).items });

test("hubMsMap: a 하위 row follows its 묶음, a top row its own (ms::)", () => {
	const m = hubMsMap(HUB);
	assert.equal(m.get("T-1"), "M-aaaaaaaa");
	assert.equal(m.get("T-2"), "M-aaaaaaaa");
	assert.equal(m.get("T-3"), "M-bbbbbbbb");
	assert.equal(m.get("T-4"), undefined);
});

test("placeLine: calendar copy → project and 마일스톤 through the hub", () => {
	const idx = buildPlanIndex([hub()], () => undefined);
	const p = placeLine("- [ ] 발제문 쓰기 (task:: T-2) (project:: P-book-club)", idx);
	assert.equal(p.project?.title, "독서 모임");
	assert.equal(p.milestone?.title, "첫 모임 열기");
	assert.equal(placeLine("- [ ] 굿즈 (task:: T-4) (project:: P-book-club)", idx).milestone, undefined);
	assert.equal(placeLine("- [ ] 장보기", idx).project, undefined);
	assert.equal(placeLine("- [ ] x (project:: 독서 모임)", idx).project?.id, "P-book-club", "a project named by title");
});

test("progress: checkbox rows read their box, reference rows their calendar copy", () => {
	const idx = buildPlanIndex([hub()], (id) => (id === "T-2" ? "done" : id === "T-3" ? "scheduled" : undefined));
	const first = idx.projects[0].milestones.find((m) => m.title === "첫 모임 열기")!;
	assert.deepEqual(first.progress, { done: 2, total: 2 });
	const second = idx.projects[0].milestones.find((m) => m.title === "회원 5명 모으기")!;
	assert.deepEqual(second.progress, { done: 0, total: 1 });
	assert.equal(idx.projects[0].milestones[2].metric, true);
});

test("groupPlan: by project, then 마일스톤 by due (none last); unlinked apart; extra 마일스톤 shown empty", () => {
	const idx = buildPlanIndex([hub()], () => undefined);
	const lines = ["- [ ] 굿즈 (task:: T-4) (project:: P-book-club)", "- [ ] 발제문 (task:: T-2) (project:: P-book-club)", "- [ ] 모집 글 (task:: T-3) (project:: P-book-club)", "- [ ] 장보기"];
	const first = idx.projects[0].milestones[0];
	const g = groupPlan(lines, (l) => l, idx, [first]);
	assert.equal(g.unlinked.length, 1);
	assert.equal(g.projects.length, 1);
	assert.deepEqual(g.projects[0].buckets.map((b) => b.milestone?.title ?? "-"), ["회원 5명 모으기", "첫 모임 열기", "-"]);
	assert.equal(g.projects[0].count, 3);
	const empty = groupPlan<string>([], (l) => l, idx, [first]);
	assert.equal(empty.projects[0].buckets[0].items.length, 0);
});

test("isActiveProject: only 진행 and not archived gets a row", async () => {
	const { isActiveProject } = await import("../src/plan/structure.ts");
	assert.equal(isActiveProject({ archived: false, status: "진행" }), true);
	assert.equal(isActiveProject({ archived: true, status: "진행" }), false);
	assert.equal(isActiveProject({ archived: false, status: "완료" }), false);
	assert.equal(isActiveProject({ archived: false, status: "대기" }), false);
});

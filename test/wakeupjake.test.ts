import { test } from "node:test";
import assert from "node:assert/strict";
import { presignGet } from "../src/studio/s3.ts";
import { parseVideo } from "../src/studio/youtube-model.ts";
import {
	archiveCommand,
	canArchive,
	clipKeys,
	clipsByDay,
	editClip,
	isStale,
	lastLog,
	nextEmptySlot,
	parseClipLine,
	parseClips,
	pendingClips,
	placeholder,
	retroEntries,
	setLineField,
	weekSlots,
	migrateRhythm,
	RHYTHM,
} from "../src/wakeupjake/model.ts";

// 가상의 실험 노트 (실제 기록 아님)
const NOTE = `---
type: experiment
id: X-202701-01
title: 매일 만보 걷기 한 달
stage: 진행
start: 2027-01-01
publish: 2027-02-04
thumbnail:
---
# 매일 만보 걷기 한 달

## 회고
### 2027-01-17
- (자동 전사) 주말엔 확실히 안 돼요.

## 클립 메모
<!-- 맥미니가 적는 칸 (clip:: batch/stem) -->
### 2026-12-03
- clips/2026-12-03/IMG_0001.mov — 0:42

### 2027-01-19
- 07:42 IMG_0412 — 출근길, 장면 3번용 (clip:: 20270119-074210/IMG_0412) (len:: 1:42)
  - 설명: "출근길, 장면 3번용. 비 와서 우산 들고."
  - 클립 소리: "…오늘은 비가 와서…"
- 07:44 IMG_0413 (clip:: 20270119-074210/IMG_0413) (len:: 0:21) (scene:: 05) (pick:: 1)

## 숫자 기록
- 걸음 수 12000
`;

test("clip lines: s3 with transcripts, drive, fields", () => {
	const cs = parseClips(NOTE);
	assert.equal(cs.length, 3);
	const [d, a, b] = cs;
	assert.equal(d.kind, "drive");
	assert.equal(d.path, "clips/2026-12-03/IMG_0001.mov");
	assert.equal(d.name, "IMG_0001.mov");
	assert.equal(d.len, "0:42");
	assert.equal(d.day, "2026-12-03");
	assert.equal(a.kind, "s3");
	assert.equal(a.clip, "20270119-074210/IMG_0412");
	assert.equal(a.batch, "20270119-074210");
	assert.equal(a.stem, "IMG_0412");
	assert.equal(a.time, "07:42");
	assert.equal(a.name, "IMG_0412");
	assert.equal(a.title, "출근길, 장면 3번용");
	assert.equal(a.len, "1:42");
	assert.equal(a.memo, "출근길, 장면 3번용. 비 와서 우산 들고.");
	assert.equal(a.sound, "…오늘은 비가 와서…");
	assert.equal(a.scene, "");
	assert.equal(a.pick, false);
	assert.equal(b.scene, "05");
	assert.equal(b.pick, true);
	assert.equal(b.title, "");
	assert.equal(parseClipLine("- 그냥 메모"), null);
	assert.deepEqual(clipsByDay(cs).map(([k]) => k), ["2027-01-19", "2026-12-03"]);
});

test("editClip sets scene · pick on one line only", () => {
	let t = editClip(NOTE, "20270119-074210/IMG_0412", { scene: "3", pick: true });
	assert.match(t, /- 07:42 IMG_0412 — 출근길, 장면 3번용 \(clip:: 20270119-074210\/IMG_0412\) \(len:: 1:42\) \(scene:: 03\) \(pick:: 1\)\n/);
	assert.equal(t.split("\n").length, NOTE.split("\n").length);
	t = editClip(t, "20270119-074210/IMG_0413", { scene: "", pick: false });
	assert.match(t, /- 07:44 IMG_0413 \(clip:: 20270119-074210\/IMG_0413\) \(len:: 0:21\)\n/);
	assert.equal(editClip(NOTE, "20270119-074210/IMG_0413", { scene: "05" }), NOTE);
	assert.throws(() => editClip(NOTE, "nope/x", { pick: true }));
	assert.equal(setLineField("- a (scene:: 01) (len:: 1:00)", "scene", "02"), "- a (scene:: 02) (len:: 1:00)");
});

test("clip keys and pending originals", () => {
	assert.deepEqual(clipKeys("X-202701-01", { batch: "20270119-074210", stem: "IMG_0412" }), {
		view: "wakeupjake/view/X-202701-01/20270119-074210/IMG_0412.mp4",
		thumb: "wakeupjake/thumb/X-202701-01/20270119-074210/IMG_0412.jpg",
	});
	const pend = pendingClips(
		"X-202701-01",
		["wakeupjake/orig/X-202701-01/20270119-074210/IMG_0412.MOV", "wakeupjake/orig/X-202701-01/20270119-080000/IMG_0414.MOV", "wakeupjake/orig/X-202701-01/stray.mov"],
		["20270119-074210/IMG_0412"],
	);
	assert.deepEqual(pend, [{ clip: "20270119-080000/IMG_0414", batch: "20270119-080000", name: "IMG_0414.MOV" }]);
});

test("placeholder thumbnail only when thumbnail is empty", () => {
	const v = parseVideo("x.md", NOTE)!;
	assert.deepEqual(placeholder(v, "2027-01-19"), { title: "매일 만보 걷기 한 달", day: "DAY 19 / 30" });
	assert.equal(placeholder({ ...v, thumbnail: "https://x/y.jpg" }, "2027-01-19"), null);
	assert.deepEqual(placeholder({ ...v, stage: "기획" }, "2027-01-19"), { title: "매일 만보 걷기 한 달", day: "" });
	assert.deepEqual(placeholder({ ...v, kind: "talk", title: "" }, "2027-01-19"), { title: "제목 없음", day: "" });
});

test("last log · stale · retro entries", () => {
	const v = parseVideo("x.md", NOTE)!;
	assert.equal(lastLog(v), "2027-01-19");
	assert.equal(isStale(v, "2027-01-22"), false);
	assert.equal(isStale(v, "2027-01-23"), true);
	assert.equal(isStale({ ...v, stage: "편집" }, "2027-02-23"), false);
	assert.deepEqual(retroEntries(v.sec["회고"]), [{ date: "2027-01-17", lines: ["(자동 전사) 주말엔 확실히 안 돼요."] }]);
});

test("week slots · next empty slot (화·목)", () => {
	assert.deepEqual(weekSlots("2027-01-19", [2, 4]), ["2027-01-19", "2027-01-21"]);
	assert.deepEqual(weekSlots("2027-01-24", [2, 4]), ["2027-01-19", "2027-01-21"]); // Sunday ends the week
	const v = parseVideo("x.md", NOTE)!;
	const vs = [{ ...v, publish: "2027-01-19" }, { ...v, publish: "2027-01-21" }];
	assert.equal(nextEmptySlot(vs, "2027-01-19", [2, 4]), "2027-01-26");
	assert.equal(nextEmptySlot(vs, "2027-01-19", []), "");
});

test("archive command only after 공개", () => {
	assert.equal(archiveCommand("X-202701-01"), "python3 ~/Documents/video/tools/wakeupjake-inbox/archive.py X-202701-01 --nas");
	assert.equal(canArchive({ stage: "편집" }), false);
	assert.equal(canArchive({ stage: "공개" }), true);
});

test("presignGet matches the AWS SigV4 documented example", async () => {
	const u = await presignGet(
		{ bucket: "examplebucket", region: "us-east-1", prefix: "", accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
		"test.txt",
		{ expires: 86400, now: new Date("2013-05-24T00:00:00Z"), hostName: "examplebucket.s3.amazonaws.com" },
	);
	assert.equal(
		u,
		"https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
	);
	const k = await presignGet({ bucket: "b", region: "ap-northeast-2", prefix: "", accessKeyId: "A", secretAccessKey: "S" }, "wakeupjake/view/X-1/b/IMG 1.mp4");
	assert.match(k, /^https:\/\/b\.s3\.ap-northeast-2\.amazonaws\.com\/wakeupjake\/view\/X-1\/b\/IMG%201\.mp4\?X-Amz-Algorithm=/);
	assert.match(k, /X-Amz-Expires=3600/);
});

test("youtube rhythm: 화·목 · 8, old defaults moved once", () => {
	assert.deepEqual([...RHYTHM.publishDays], [2, 4]);
	assert.equal(RHYTHM.target, 8);
	const old = { publishDays: [1, 3, 5], target: 12, rhythm: undefined as number | undefined };
	const m = migrateRhythm({ publishDays: [1, 3, 5], target: 12 }, old);
	assert.deepEqual(m.publishDays, [2, 4]);
	assert.equal(m.target, 8);
	assert.equal(m.rhythm, 2);
	const custom = migrateRhythm({ publishDays: [0, 6], target: 5 }, { ...old, publishDays: [0, 6], target: 5 });
	assert.deepEqual(custom.publishDays, [0, 6]);
	assert.equal(custom.target, 5);
	const again = migrateRhythm({ publishDays: [1, 3, 5], target: 12, rhythm: 2 }, old);
	assert.deepEqual(again.publishDays, [1, 3, 5]);
});

/**
 * 회사 업무함 쓰기: 상태 바꾸기(노트 frontmatter `status`·`updated` + 등록부 행·섹션·변경 기록), 달력 줄
 * 체크·놓아주기(기존 달력 코드: Desk `planToggle`·`planLetGo` → `runDeskPlan`, Wall `toggleWallTask`·
 * `cancelWallTask`, Daily Pad `toggleCheckbox`), 파일 더하기(`vault.createBinary`, 덮어쓰지 않음).
 *
 * 상태와 달력 줄 체크는 서로 자동으로 바꾸지 않는다 — 화면이 한 번 묻고, 고른 때만 `calendar`를 넘긴다.
 * 저장 직전에 다시 읽어, 읽은 뒤 바뀌었으면 덮어쓰지 않는다(계획 「기본 방침」 4·6). 화면과 루미가 같이 쓴다.
 */

import { normalizePath, TFile, TFolder } from "obsidian";
import { commitBatch, type Write } from "../pinboard/batch.ts";
import { exclusive, vaultIO } from "../pinboard/create-actions.ts";
import { runDeskPlan } from "../desk/actions.ts";
import { type DeskItem, parseMonthFile, todayIsoLocal } from "../desk/model.ts";
import { markCancelled, planLetGo, planToggle } from "../desk/ops.ts";
import { addIndexChange, cancelWallTask, toggleWallTask, type EditResult as WallEditResult } from "../wall/edit.ts";
import { splitLinesKeepEol, stripEol, TASK_LINE_RE } from "../parser.ts";
import { setFrontmatterScalar, toggleCheckbox } from "../writer.ts";
import { cleanFolder } from "../settings.ts";
import { type CalRef, openRefs } from "./calendar.ts";
import { isEnded, prependRegistryLog, ro, RECEIVED_DIR, REFS_DIR, registrySetStatus, statusesFor, SUBMITTED_DIR, setNoteStatus, type WorkRequest } from "./model.ts";
import { registryOf, type WorkHost, type WorkInboxStore } from "./store.ts";

export type CalendarChoice = "done" | "cancel" | "keep";

export interface StatusOptions {
	/** What to do with the open calendar lines (asked once by the screen; never automatic). */
	calendar?: CalendarChoice;
	/** `(why:: …)` for `cancel`. */
	why?: string;
	/** Note text the caller read (conflict check). Default: the store's copy. */
	expectedText?: string;
	/** Who did it, for the change logs (플러그인 / 루미). */
	by?: string;
}

export interface StatusResult {
	ok: boolean;
	message: string;
	/** Calendar lines changed. */
	calendar: number;
	/** Calendar lines that could not be changed (with reasons). */
	calendarFailed: string[];
}

function fileAt(host: WorkHost, path: string): TFile | null {
	const f = host.app.vault.getAbstractFileByPath(normalizePath(path));
	return f instanceof TFile ? f : null;
}

/**
 * 상태 바꾸기. 노트와 등록부를 한 번에(둘 다 읽은 그대로일 때만) 저장하고, `calendar`가 done/cancel이면
 * 그 건의 아직 안 끝난 달력 줄을 고친다.
 */
export async function changeRequestStatus(host: WorkHost, store: WorkInboxStore, id: string, status: string, o: StatusOptions = {}): Promise<StatusResult> {
	const snap = await store.load();
	const r = snap.byId.get(id);
	if (!r) return { ok: false, message: `업무함에서 찾지 못했어요: ${id}`, calendar: 0, calendarFailed: [] };
	if (!statusesFor(r).includes(status)) return { ok: false, message: `「${status}」는 이 건의 상태로 쓸 수 없어요 (${statusesFor(r).join(" · ")}).`, calendar: 0, calendarFailed: [] };
	if (o.calendar === "cancel" && !(o.why ?? "").trim()) return { ok: false, message: "놓아주는 이유를 적어 주세요.", calendar: 0, calendarFailed: [] };
	const today = todayIsoLocal();
	const before = o.expectedText ?? snap.texts.get(r.path) ?? null;
	const prev = r.status;
	try {
		await exclusive(host, async () => {
			const io = vaultIO(host.app);
			const now = await io.read(r.path);
			if (now === null) throw new Error(`노트가 없어요: ${r.path}`);
			if (before !== null && now !== before) throw new Error("conflict");
			const registryPath = registryOf(snap.roots, r).registryPath;
			const reg = await io.read(registryPath);
			if (reg === null) throw new Error(`등록부가 없어요: ${registryPath}`);
			const what = `${r.id} 「${r.title}」 상태 ${prev || "(없음)"} → ${status}${o.by && o.by !== "플러그인" ? ` (${o.by})` : ""}`;
			const re = registrySetStatus(reg, r, status, today, what);
			if (!re.ok) throw new Error(re.reason);
			const writes: Write[] = [
				{ path: r.path, before: now, after: setNoteStatus(now, status, today) },
				{ path: registryPath, before: reg, after: re.text },
			];
			await commitBatch(io, writes);
		});
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		store.invalidate(r.path);
		return { ok: false, message: msg === "conflict" || msg.startsWith("파일이 바뀌었어요") || msg.includes("동시 변경") ? "노트나 등록부가 그새 바뀌었어요. 덮어쓰지 않았어요. 다시 열어 확인해 주세요." : msg, calendar: 0, calendarFailed: [] };
	}
	store.invalidate(r.path);
	let calendar = 0;
	const calendarFailed: string[] = [];
	if (o.calendar === "done" || o.calendar === "cancel") {
		const refs = openRefs(await store.refsOf(id));
		for (const ref of refs) {
			try {
				await applyCalendar(host, ref, o.calendar, o.why ?? "", o.by);
				calendar++;
			} catch (e) {
				calendarFailed.push(`${ref.where}: ${e instanceof Error ? e.message : String(e)}`);
			}
		}
		store.invalidateAll();
	}
	return { ok: true, message: `「${r.title}」 상태를 「${status}」${ro(status)} 바꿨어요.${calendar ? ` 달력 줄 ${calendar}개도 ${o.calendar === "done" ? "완료" : "놓아줌"}으로.` : ""}`, calendar, calendarFailed };
}

/** Does this choice need the 「달력도?」 question? (제출·끝 → 완료, 취소 → 놓아줌, only with open lines.) */
export function calendarQuestion(status: string, open: number): "done" | "cancel" | null {
	if (!open) return null;
	if (status === "제출" || status === "끝") return "done";
	if (status === "취소") return "cancel";
	return null;
}

export { isEnded };

// ───────────────────────── 달력 줄 ─────────────────────────

/** 화면의 할 일 체크박스 하나: `[ ]` ↔ `[x]` (원본 달력 줄만). */
export async function toggleCalendarRef(host: WorkHost, ref: CalRef, by?: string): Promise<void> {
	await applyCalendar(host, ref, "toggle", "", by);
}

type CalOp = "toggle" | "done" | "cancel";

/** One calendar line: the existing calendar write code for each kind. Throws with a Korean reason. */
export async function applyCalendar(host: WorkHost, ref: CalRef, op: CalOp, why: string, by?: string): Promise<void> {
	if (op === "done" && ref.status !== "scheduled") return;
	if (ref.source === "desk") return deskOp(host, ref, op, why, by);
	if (ref.source === "wall") return wallOp(host, ref, op, why, by);
	return padOp(host, ref, op, why);
}

function allDeskItems(text: string, key: string): DeskItem[] {
	const m = parseMonthFile(text, +key.slice(0, 4), +key.slice(5, 7));
	return [...m.during, ...[...m.weeks.values()].flatMap((w) => w.alloc ?? []), ...[...m.days.values()].flat()];
}

async function deskOp(host: WorkHost, ref: CalRef, op: CalOp, why: string, by?: string): Promise<void> {
	const key = ref.deskKey!;
	const f = fileAt(host, ref.path);
	if (!f) throw new Error(`Desk Calendar 파일이 없어요: ${ref.path}`);
	const items = allDeskItems(await host.app.vault.read(f), key);
	const it = items.find((x) => x.index === ref.index && x.line === ref.line) ?? items.find((x) => x.line === ref.line);
	if (!it) throw new Error("그 줄이 바뀌었어요. 다시 열어 확인해 주세요.");
	const today = todayIsoLocal();
	const plan = op === "cancel" ? planLetGo(it, why, today) : planToggle(it, today);
	await runDeskPlan(host, plan, by && by !== "플러그인" ? by : "플러그인");
}

/** Write `fn(text)` only when the file is still `before` (else 「바뀌었어요」). */
async function processIfSame(host: WorkHost, f: TFile, before: string, fn: (t: string) => string): Promise<void> {
	let changed = false;
	await host.app.vault.process(f, (data) => {
		if (data !== before) {
			changed = true;
			return data;
		}
		return fn(data);
	});
	if (changed) throw new Error("파일이 그새 바뀌었어요. 다시 열어 확인해 주세요.");
}

/** A line by exact content (index first), or -1. */
function locate(lines: string[], ref: CalRef): number {
	if (stripEol(lines[ref.index] ?? "") === ref.line) return ref.index;
	return lines.findIndex((l) => stripEol(l) === ref.line);
}

function editRaw(text: string, ref: CalRef, op: CalOp, why: string): string {
	const lines = splitLinesKeepEol(text);
	const i = locate(lines, ref);
	if (i < 0) throw new Error("그 줄을 찾지 못했어요. 다시 열어 확인해 주세요.");
	if (op === "cancel") {
		const eol = lines[i].slice(stripEol(lines[i]).length);
		const m = TASK_LINE_RE.exec(stripEol(lines[i]));
		if (!m || !(m[2] === " " || m[2] === "x" || m[2] === "X")) throw new Error("놓아줄 수 있는 할 일이 아니에요.");
		lines[i] = markCancelled(stripEol(lines[i]), why) + eol;
		return lines.join("");
	}
	const r = toggleCheckbox(text, { index: i, line: stripEol(lines[i]) });
	if (!r.ok) throw new Error("체크할 수 있는 할 일이 아니에요.");
	return r.text;
}

async function wallOp(host: WorkHost, ref: CalRef, op: CalOp, why: string, by?: string): Promise<void> {
	const f = fileAt(host, ref.path);
	if (!f) throw new Error(`Wall Calendar 파일이 없어요: ${ref.path}`);
	const year = +f.basename;
	const text = await host.app.vault.read(f);
	const today = todayIsoLocal();
	let next: string;
	if (ref.wallMonth) {
		const t = { month: ref.wallMonth, index: ref.index, line: ref.line };
		const r: WallEditResult = op === "cancel" ? cancelWallTask(text, year, t, why) : toggleWallTask(text, year, t);
		if (!r.ok) throw new Error(`Wall Calendar 줄을 고치지 못했어요 (${r.reason}).`);
		next = r.text;
	} else next = editRaw(text, ref, op, why);
	await processIfSame(host, f, text, () => setFrontmatterScalar(next, "updated", today));
	const idx = fileAt(host, `${cleanFolder(host.settings.wallCalendarFolder)}/Wall Calendar Index.md`);
	const label = op === "cancel" ? "놓아줌" : ref.status === "done" ? "완료 취소" : "완료";
	if (idx) await host.app.vault.process(idx, (d) => addIndexChange(d, today, `${by && by !== "플러그인" ? `${by}: ` : ""}업무함 ${ref.id} 할 일 ${label}: ${ref.title}`));
}

async function padOp(host: WorkHost, ref: CalRef, op: CalOp, why: string): Promise<void> {
	const f = fileAt(host, ref.path);
	if (!f) throw new Error(`Daily Pad 파일이 없어요: ${ref.path}`);
	const text = await host.app.vault.read(f);
	const next = editRaw(text, ref, op, why);
	await processIfSame(host, f, text, () => setFrontmatterScalar(next, "updated", todayIsoLocal()));
}

// ───────────────────────── 파일 더하기 ─────────────────────────

export type FileKind = "received" | "submitted" | "refs";
/** Folder name under the 건 folder; also the label on screen and in the registry log. */
export const KIND_DIR: Record<FileKind, string> = { received: RECEIVED_DIR, submitted: SUBMITTED_DIR, refs: REFS_DIR };
export interface IncomingFile {
	name: string;
	data: ArrayBuffer;
}

/** `양식.xlsx` → `양식 (2).xlsx`, … until free. */
export function freeName(taken: (name: string) => boolean, name: string): string {
	if (!taken(name)) return name;
	const dot = name.lastIndexOf(".");
	const stem = dot > 0 ? name.slice(0, dot) : name;
	const ext = dot > 0 ? name.slice(dot) : "";
	for (let n = 2; n < 1000; n++) {
		const c = `${stem} (${n})${ext}`;
		if (!taken(c)) return c;
	}
	return `${stem} (${Date.now()})${ext}`;
}

function safeName(name: string): string {
	return name.replace(/[\\/:*?"<>|]/g, "_").replace(/^\.+/, "_").trim() || "파일";
}

/**
 * 받은 파일 · 관련 자료 · 제출본에 복사 (`vault.createBinary`). 같은 이름이 있으면 `ask`가 고른다 — 덮어쓰지 않는다.
 * 매주는 `date` 폴더(`받은 파일/YYYY-MM-DD/`). 등록부 「변경 기록」에 한 줄.
 */
export async function addRequestFiles(host: WorkHost, store: WorkInboxStore, r: WorkRequest, kind: FileKind, files: IncomingFile[], ask: (name: string) => Promise<"rename" | "skip">, date = "", by = "플러그인"): Promise<string[]> {
	const dir = normalizePath(`${r.folder}/${KIND_DIR[kind]}${date ? `/${date}` : ""}`);
	const vault = host.app.vault;
	const parts = dir.split("/");
	for (let i = 1; i <= parts.length; i++) {
		const p = parts.slice(0, i).join("/");
		const f = vault.getAbstractFileByPath(p);
		if (!f) await vault.createFolder(p);
		else if (!(f instanceof TFolder)) throw new Error(`폴더 자리에 파일이 있어요: ${p}`);
	}
	const added: string[] = [];
	for (const file of files) {
		let name = safeName(file.name);
		const taken = (n: string) => !!vault.getAbstractFileByPath(`${dir}/${n}`);
		if (taken(name)) {
			if ((await ask(name)) === "skip") continue;
			name = freeName(taken, name);
		}
		await vault.createBinary(`${dir}/${name}`, file.data);
		added.push(name);
	}
	if (added.length) {
		const reg = fileAt(host, registryOf(store.roots(), r).registryPath);
		const today = todayIsoLocal();
		const what = `${r.id} ${KIND_DIR[kind]} 추가${date ? ` (${date})` : ""}: ${added.join(", ")}${by !== "플러그인" ? ` (${by})` : ""}`;
		if (reg) await vault.process(reg, (d) => setFrontmatterScalar(prependRegistryLog(d, today, what), "updated", today));
	}
	store.invalidate(r.folder);
	return added;
}

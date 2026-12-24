/**
 * 「참고자료」 of a project or a 업무함 건: drop or pick files, folders, one click to open.
 * In a project it is where files go in: the AI files them (`./materials-sort.ts`) and they show in 「작업 자료」
 * (`materialsInTree`); here stay what goes up, what is being filed, what has no place yet, and the user's own folders.
 * Writes: `./materials-actions.ts`. Desktop drags files and rows onto folders; every one of those
 * steps is in the ⋯ menus too (a phone has no drag).
 */

import { type App, type Component, Menu, Notice, Platform, setIcon, TFile } from "obsidian";
import { promptText } from "../desk/modals.ts";
import { confirmAsk } from "../toolbox/modals.ts";
import { chooseFiles, pickTarget } from "../ui/mobile.ts";
import { tip } from "../ui/tip.ts";
import type { ProjectsHost } from "./actions.ts";
import { cleanFolderName, extOf, folderProblem, type MaterialLine } from "./materials.ts";
import { cancelUploads, changed, changeFolderName, createFolder, dissolveFolder, loadMaterials, type MaterialsList, materialsState, moveToFolder, openMaterial, pendingText, removeMaterial, retryPending, uploadMaterials } from "./materials-actions.ts";
import type { MaterialsOwner } from "./materials-owner.ts";
import { FEW_FILES, isPlace, placeLabel, PLACES } from "./materials-places.ts";
import { autoSort, cancelSort, canSort, foldersFor, forget, sortAdded, type Sorted, sortNow, sortState, sortWaiting, undoSort } from "./materials-sort.ts";

const FEW = 8;
/** Results of the AI shown at once. */
const FEW_DONE = 3;
/** Last list drawn per owner, so a redraw of the view does not flash empty. */
const seen = new Map<string, MaterialsList>();
/** `{owner}\n{folder}` whose whole list is shown. */
const showAll = new Set<string>();
/** The row being dragged (its data cannot be read before the drop). Only `DRAG_TYPE` says that it still is. */
const DRAG_TYPE = "application/x-mylogs-material";
let dragged: { key: string; m: MaterialLine } | null = null;

const say = (e: unknown) => void new Notice(e instanceof Error ? e.message : String(e), 9000);

/** Folders left open, on this device. */
const OPEN_KEY = "mylogs-materials-open";
function openFolders(app: App, key: string): Set<string> {
	const all: unknown = app.loadLocalStorage(OPEN_KEY);
	const mine = all && typeof all === "object" ? (all as Record<string, unknown>)[key] : null;
	return new Set(Array.isArray(mine) ? mine.map(String) : []);
}
function saveOpen(app: App, key: string, open: Set<string>): void {
	const { [key]: _old, ...rest } = (app.loadLocalStorage(OPEN_KEY) ?? {}) as Record<string, unknown>;
	app.saveLocalStorage(OPEN_KEY, open.size ? { ...rest, [key]: [...open] } : rest);
}

function iconOf(key: string): string {
	const x = extOf(key);
	if (/^(png|jpe?g|gif|webp|heic|svg)$/.test(x)) return "image";
	if (/^(mp4|mov|m4v|webm|avi|mkv)$/.test(x)) return "film";
	if (/^(mp3|m4a|aac|wav|ogg|flac)$/.test(x)) return "music";
	if (/^(xlsx?|csv)$/.test(x)) return "table";
	if (/^(pdf|hwpx?|docx?|pptx?|txt|md)$/.test(x)) return "file-text";
	return "file";
}

function iconButton(el: HTMLElement, icon: string, label: string, onClick: (e: MouseEvent) => void): void {
	const b = el.createEl("button", { cls: "clickable-icon pf-icon-btn", attr: { type: "button", "aria-label": label } });
	setIcon(b, icon);
	b.addEventListener("click", (e) => { e.stopPropagation(); onClick(e); });
}

/** What can be done with a row, in 「참고자료」 and in 「작업 자료」 alike. */
function rowActions(host: ProjectsHost, owner: MaterialsOwner, now: () => MaterialsList | null, load: () => Promise<void>, opened: (folder: string) => void = () => {}) {
	/** Change the note, then draw what is there now (also when it failed: it may have changed). */
	const change = async (job: () => Promise<void>): Promise<boolean> => {
		let ok = true;
		await job().catch((e) => { ok = false; say(e); });
		await load().catch(say);
		changed(materialsState(host, owner.key));
		return ok;
	};
	/** Asks until the name can be used; null = cancelled. */
	const askName = async (title: string, okText: string, old = ""): Promise<string | null> => {
		for (let value = old, desc = ""; ; ) {
			const v = await promptText(host.app, title, { value, desc, placeholder: "폴더 이름", okText });
			if (v === null || (old && cleanFolderName(v) === old)) return null;
			const why = owner.places && isPlace(cleanFolderName(v)) ? "작업 자료에 있는 자리 이름이에요. 다른 이름을 적어 주세요." : folderProblem(v, now()?.folders ?? []);
			if (!why) return cleanFolderName(v);
			value = v;
			desc = why;
		}
	};
	const move = (m: MaterialLine, to: string, create = false) => change(() => moveToFolder(host, owner, m, to, create));
	const askMove = async (m: MaterialLine) => {
		const list = now();
		const mine = (list?.folders ?? []).filter((f) => !(owner.places && isPlace(f)));
		const used = owner.places ? foldersFor(host, owner, list?.folders ?? []) : [];
		const places = owner.places ? PLACES.flatMap((p) => [{ label: p.name, sub: p.holds.split(":")[0], to: p.name, create: false }, ...used.filter((f) => f.startsWith(`${p.name}/`)).map((f) => ({ label: placeLabel(f), to: f, create: false }))]) : [];
		const others = [...places, ...mine.map((f) => ({ label: f, to: f, create: false }))].filter((t) => t.to !== m.folder);
		let create = !others.length && !m.folder;
		let to = "";
		if (!create) {
			const t = await pickTarget(host.app, owner.places ? "어디로 옮길까요?" : "폴더로 옮기기", [
				...others,
				...(m.folder ? [{ label: owner.places ? "참고자료로 빼기" : "폴더 밖으로", to: "", create: false }] : []),
				{ label: "+ 새 폴더", to: "", create: true },
			]);
			if (!t) return;
			({ to, create } = t);
		}
		if (create) {
			const name = await askName("새 폴더로 옮기기", "옮기기");
			if (!name) return;
			to = name;
			opened(to);
		}
		await move(m, to, create);
	};
	const remove = async (m: MaterialLine) => {
		const text = [`「${m.name}」을(를) 목록에서 빼요. S3에 있는 파일은 지워지지 않고 그대로 남아요.`];
		if (m.memo) text.push(`같은 줄에 적은 메모도 함께 빠져요: ${m.memo}`);
		if (!(await confirmAsk(host.app, { title: "목록에서 빼기", text, ok: "빼기" }))) return;
		await change(() => removeMaterial(host, owner, m));
	};
	const menu = (e: MouseEvent, m: MaterialLine) => {
		const x = new Menu();
		x.addItem((i) => i.setTitle(owner.places ? "다른 자리로 옮기기…" : "폴더로 옮기기…").setIcon("folder-input").onClick(() => void askMove(m)));
		if (!m.folder && canSort(host) && !sortState(host, owner.key).queue.includes(m.key)) x.addItem((i) => i.setTitle("AI로 정리").setIcon("sparkles").onClick(() => void sortNow(host, owner, [m]).catch(say)));
		x.addItem((i) => i.setTitle("목록에서 빼기…").setIcon("list-x").onClick(() => void remove(m)));
		x.showAtMouseEvent(e);
	};
	return { change, askName, move, askMove, remove, menu };
}

function makeDraggable(el: HTMLElement, key: string, m: MaterialLine): void {
	el.draggable = true;
	el.addEventListener("dragstart", (e) => {
		dragged = { key, m };
		e.dataTransfer?.setData(DRAG_TYPE, m.key);
		if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
		el.addClass("is-dragged");
	});
	el.addEventListener("dragend", () => {
		dragged = null;
		el.removeClass("is-dragged");
	});
}
/** What is over the screen: a row of this list, files from outside, or nothing of ours. */
function carried(e: DragEvent, key: string): { m: MaterialLine | null } | null {
	const types = e.dataTransfer?.types ?? [];
	const m = dragged?.key === key && types.includes(DRAG_TYPE) ? dragged.m : null;
	return m || types.includes("Files") ? { m } : null;
}

/** Filed materials for the 「작업 자료」 tree. */
export interface MaterialsTree {
	/** Called now and whenever the filed ones change. */
	watch(draw: (filed: MaterialLine[]) => void): void;
	row(parent: HTMLElement, m: MaterialLine): void;
	/** Rows and files can be dropped on a numbered folder. The AI does not move those. */
	drop(el: HTMLElement, folder: string): void;
}
export function materialsInTree(host: ProjectsHost, owner: MaterialsOwner, component: Component): MaterialsTree {
	const { key, readOnly } = owner;
	let list = seen.get(key) ?? null;
	let draw: (filed: MaterialLine[]) => void = () => {};
	const show = () => draw((list?.items ?? []).filter((m) => !!m.folder && isPlace(m.folder)));
	const load = async () => {
		const next = await loadMaterials(host, owner);
		if (list && JSON.stringify(next) === JSON.stringify(list)) return;
		list = next;
		show();
	};
	const act = rowActions(host, owner, () => list, load);
	return {
		watch(fn) {
			draw = fn;
			const { listeners } = materialsState(host, key);
			const on = () => void load().catch(() => undefined);
			listeners.add(on);
			component.register(() => listeners.delete(on));
			show();
			on();
		},
		row(parent, m) {
			const el = parent.createDiv({ cls: "pf-mat-row pf-mat-filed" });
			const b = el.createEl("button", { cls: "pf-workspace-link", attr: { type: "button", "aria-label": `${m.name} 열기, S3에 있는 자료` } });
			setIcon(b.createSpan({ cls: "pf-mat-cloud" }), "cloud");
			b.createSpan({ cls: "pf-mat-name", text: m.name });
			tip(b, [m.ai, [m.size, m.date.replace(/-/g, ".")].filter(Boolean).join(" · ")].filter(Boolean).join("\n"));
			b.addEventListener("click", () => void openMaterial(host, m).catch(say));
			if (readOnly) return;
			iconButton(el, "more-horizontal", `${m.name} 메뉴`, (e) => act.menu(e, m));
			if (!Platform.isMobile) makeDraggable(el, key, m);
		},
		drop(el, folder) {
			if (readOnly || Platform.isMobile || !isPlace(folder)) return;
			el.addEventListener("dragover", (e) => {
				const c = carried(e, key);
				if (!c || c.m?.folder === folder) return;
				e.preventDefault();
				e.dataTransfer!.dropEffect = c.m ? "move" : "copy";
				el.addClass("is-drop");
			});
			el.addEventListener("dragleave", (e) => {
				if (!el.contains(e.relatedTarget as Node | null)) el.removeClass("is-drop");
			});
			el.addEventListener("drop", (e) => {
				el.removeClass("is-drop");
				const c = carried(e, key);
				const files = [...(e.dataTransfer?.files ?? [])];
				if (!c || c.m?.folder === folder || (!c.m && !files.length)) return;
				e.preventDefault();
				e.stopPropagation();
				if (c.m) void act.move(c.m, folder);
				else void uploadMaterials(host, owner, files, folder).catch(say);
			});
		},
	};
}

/** `note`: one short line under the title, where the screen has other file boxes too. */
export function renderMaterials(parent: HTMLElement, host: ProjectsHost, owner: MaterialsOwner, component: Component, note = ""): void {
	const { key, readOnly } = owner;
	const st = materialsState(host, key);
	const box = parent.createDiv({ cls: "pf-workspace-group pf-mat" });
	const head = box.createDiv({ cls: "pf-mat-head" });
	const auto = autoSort(host, owner);
	const able = canSort(host);
	const sorting = sortState(host, key);
	tip(head.createEl("h2", { text: "참고자료" }), `파일은 볼트가 아니라 S3 비공개 폴더에 올라가고, 노트에는 링크만 남아요. 한 파일에 5GB까지.${auto ? " 넣은 파일은 내용 일부를 AI에 보내 알맞은 자리에 정리해요. 설정에서 끌 수 있어요." : ""}`);
	if (note) box.createDiv({ cls: "pf-workspace-muted pf-mat-note", text: note });
	const body = box.createDiv();

	let list = seen.get(key) ?? null;
	const open = openFolders(host.app, key);
	const setOpen = (folder: string, on: boolean) => {
		if (open.has(folder) === on) return;
		if (on) open.add(folder);
		else open.delete(folder);
		saveOpen(host.app, key, open);
	};

	// ── what the buttons, menus and drops do ──

	const add = (files: File[], folder = "", ai = auto) => {
		if (!files.length) return;
		if (folder) setOpen(folder, true);
		void uploadMaterials(host, owner, files, folder, {}, ai && !folder ? (m, f) => void sortAdded(host, owner, m, f).catch(say) : undefined).catch(say);
	};
	const pick = (folder = "", ai = auto) => void chooseFiles("").then((fl) => add([...(fl ?? [])], folder, ai));
	const { change, askName, move, askMove, menu } = rowActions(host, owner, () => list, () => load(), (folder) => setOpen(folder, true));
	const openNote = async () => {
		const f = host.app.vault.getAbstractFileByPath(await owner.notePath(host));
		if (f instanceof TFile) await host.app.workspace.getLeaf("tab").openFile(f);
		else new Notice("아직 노트가 없어요. 자료를 넣으면 생겨요.");
	};
	const newFolder = async () => {
		const name = await askName("새 폴더", "만들기");
		if (!name) return;
		setOpen(name, true);
		await change(() => createFolder(host, owner, name));
	};
	const rename = async (folder: string) => {
		const name = await askName("폴더 이름 바꾸기", "바꾸기", folder);
		if (!name) return;
		const was = open.has(folder);
		setOpen(name, was);
		if (await change(() => changeFolderName(host, owner, folder, name))) setOpen(folder, false);
	};
	const dissolve = async (folder: string, n: number) => {
		if (n && !(await confirmAsk(host.app, { title: "폴더 없애기", text: [`「${folder}」 폴더만 없애요. 안에 있는 자료 ${n}개는 지워지지 않고 폴더 밖으로 나와요.`], ok: "없애기" }))) return;
		if (await change(() => dissolveFolder(host, owner, folder))) setOpen(folder, false);
	};
	if (!readOnly) {
		const acts = head.createDiv({ cls: "pf-mat-acts" });
		iconButton(acts, "more-horizontal", "참고자료 메뉴", (e) => {
			const x = new Menu();
			if (auto) x.addItem((i) => i.setTitle("AI 없이 넣기…").setIcon("file-lock").onClick(() => pick("", false)));
			x.addItem((i) => i.setTitle("새 폴더…").setIcon("folder-plus").onClick(() => void newFolder()));
			x.addItem((i) => i.setTitle("링크 노트 열기").setIcon("file-text").onClick(() => void openNote().catch(say)));
			x.showAtMouseEvent(e);
		});
		acts.createEl("button", { cls: "pf-btn", text: "+ 자료 넣기", attr: { type: "button" } }).addEventListener("click", () => pick());

		// Files from outside and rows of this list: onto a folder, or anywhere else in the box (= no folder).
		let marked: HTMLElement | null = null;
		const mark = (el: HTMLElement | null) => {
			if (marked === el) return;
			marked?.removeClass("is-drop");
			marked = el;
			el?.addClass("is-drop");
		};
		const target = (e: DragEvent) => {
			const c = carried(e, key);
			if (!c) return null;
			const { m } = c;
			const n = e.target as Node | null;
			const zone = (n?.nodeType === 1 ? (n as HTMLElement) : n?.parentElement)?.closest<HTMLElement>("[data-mat-folder]") ?? null;
			const folder = zone?.dataset.matFolder ?? "";
			return m && (m.folder ?? "") === folder ? null : { m, folder, el: zone ?? box };
		};
		box.addEventListener("dragover", (e) => {
			const t = target(e);
			mark(t?.el ?? null);
			if (!t) return;
			e.preventDefault();
			e.dataTransfer!.dropEffect = t.m ? "move" : "copy";
		});
		box.addEventListener("dragleave", (e) => {
			if (!box.contains(e.relatedTarget as Node | null)) mark(null);
		});
		box.addEventListener("drop", (e) => {
			const t = target(e);
			mark(null);
			if (!t || (!t.m && !e.dataTransfer?.files.length)) return;
			e.preventDefault();
			e.stopPropagation();
			if (t.m) void move(t.m, t.folder);
			else add([...e.dataTransfer!.files], t.folder);
		});
	}

	// ── drawing ──

	/** The upload line. Returns what moves the text and the bar without drawing the rest again. */
	const progress = (el: HTMLElement): (() => void) => {
		const step = el.createDiv({ cls: "pf-mat-step" });
		const line = step.createDiv({ cls: "pf-mat-step-line" });
		// Read out once per file, not at every percent: the bar says that.
		const text = line.createSpan({ cls: "pf-mat-step-text", attr: st.percent === null ? { role: "status" } : {} });
		if (st.canCancel) {
			const b = line.createEl("button", { cls: "pf-btn pf-btn-quiet", text: "취소", attr: { type: "button", "aria-label": "올리기 취소" } });
			b.addEventListener("click", () => cancelUploads(host, key));
		}
		const bar = st.percent === null ? null : step.createDiv({ cls: "pf-mat-bar", attr: { role: "progressbar", "aria-label": "올리기", "aria-valuemin": "0", "aria-valuemax": "100" } });
		const fill = bar?.createDiv();
		const move = () => {
			text.setText(st.step);
			if (!bar || !fill) return;
			fill.style.width = `${st.percent ?? 0}%`;
			bar.setAttr("aria-valuenow", String(st.percent ?? 0));
		};
		move();
		return move;
	};
	let tick = () => {};
	const draw = () => {
		body.empty();
		tick = st.running && st.step ? progress(body) : () => {};
		if (!st.running && st.pending.length) {
			const w = body.createDiv({ cls: "pf-mat-warn", attr: { role: "alert" } });
			w.createDiv({ cls: "pf-mat-warn-names", text: st.pending.map((m) => m.name).join(", ") });
			w.createDiv({ text: pendingText(st.pending.length) });
			if (!readOnly) {
				const b = w.createEl("button", { cls: "pf-btn", text: "다시 적기", attr: { type: "button" } });
				b.addEventListener("click", () => void retryPending(host, owner).then((ok) => { if (!ok) say("아직 적지 못했어요. 잠시 뒤 다시 눌러 주세요."); }, say));
			}
		}
		if (st.problems.length) {
			const w = body.createDiv({ cls: "pf-mat-warn", attr: { role: "alert" } });
			for (const x of st.problems) {
				w.createDiv({ cls: "pf-mat-warn-names", text: x.names.join(", ") });
				w.createDiv({ text: x.why });
			}
			const b = w.createEl("button", { cls: "pf-btn", text: "닫기", attr: { type: "button" } });
			b.addEventListener("click", () => { st.problems = []; draw(); });
		}
		if (sorting.now) reading();
		if (!list) return;
		done(list.items);
		// In a project the filed ones are in 「작업 자료」.
		const here = (f?: string) => !(owner.places && f && isPlace(f));
		const items = list.items.filter((m) => here(m.folder));
		const folders = list.folders.filter(here);
		if (!items.length && !folders.length) {
			if (st.running) return;
			const filed = !!list.items.length;
			const text = readOnly ? (filed ? "모두 작업 자료에 있어요" : "비어 있어요") : Platform.isMobile ? (filed ? "모두 작업 자료에 정리했어요" : "아직 넣은 자료가 없어요") : auto && owner.places ? "파일을 여기에 끌어다 놓으면 AI가 작업 자료에 정리해요" : "파일을 여기에 끌어다 놓으세요";
			body.createDiv({ cls: `pf-workspace-muted${readOnly ? "" : " pf-mat-empty"}`, text });
			return;
		}
		for (const f of folders) folderRow(f, items.filter((m) => m.folder === f));
		const loose = items.filter((m) => !m.folder);
		rows(body, loose, "");
		if (!readOnly) askAi(loose, items.length, folders.length);
	};
	/** The file the AI reads now. */
	const reading = () => {
		const name = list?.items.find((m) => m.key === sorting.now)?.name ?? "자료";
		const line = body.createDiv({ cls: "pf-mat-step" }).createDiv({ cls: "pf-mat-step-line" });
		line.createSpan({ cls: "pf-mat-step-text", text: `${name} 읽고 정리하는 중…${sorting.queue.length > 1 ? ` (${sorting.queue.length}개 남음)` : ""}`, attr: { role: "status" } });
		const b = line.createEl("button", { cls: "pf-btn pf-btn-quiet", text: "취소", attr: { type: "button", "aria-label": "AI 정리 취소" } });
		b.addEventListener("click", () => void cancelSort(host, owner).catch(say));
	};
	/** What the AI did, until it is closed or no longer true. */
	const done = (items: MaterialLine[]) => {
		const rs = sorting.results.filter((r) => r.to && items.some((m) => m.key === r.key && m.folder === r.to));
		if (!rs.length) return;
		const w = body.createDiv({ cls: "pf-mat-done" });
		const all = `${key}\ndone`;
		for (const r of showAll.has(all) ? rs : rs.slice(0, FEW_DONE)) doneRow(w, r, items);
		const foot = w.createDiv({ cls: "pf-mat-done-foot" });
		if (rs.length > FEW_DONE && !showAll.has(all)) foot.createEl("button", { cls: "pf-btn pf-btn-quiet", text: `${rs.length - FEW_DONE}개 더 보기`, attr: { type: "button" } }).addEventListener("click", () => { showAll.add(all); draw(); });
		foot.createEl("button", { cls: "pf-btn pf-btn-quiet", text: "닫기", attr: { type: "button", "aria-label": "정리 결과 닫기" } }).addEventListener("click", () => { showAll.delete(all); forget(host, owner); });
	};
	const doneRow = (parent: HTMLElement, r: Sorted, items: MaterialLine[]) => {
		const el = parent.createDiv({ cls: "pf-mat-done-row" });
		el.createDiv({ cls: "pf-mat-name", text: r.name });
		el.createDiv({ cls: "pf-mat-done-text", text: `${placeLabel(r.to)}에 정리했어요${r.why ? ` · ${r.why}` : ""}`, attr: { role: "status" } });
		if (readOnly) return;
		const acts = el.createDiv({ cls: "pf-mat-done-acts" });
		const m = items.find((x) => x.key === r.key)!;
		acts.createEl("button", { cls: "pf-btn pf-btn-quiet", text: "바꾸기", attr: { type: "button", "aria-label": `${r.name} 다른 곳으로 옮기기` } }).addEventListener("click", () => void askMove(m));
		acts.createEl("button", { cls: "pf-btn pf-btn-quiet", text: "되돌리기", attr: { type: "button", "aria-label": `${r.name} 정리 되돌리기` } }).addEventListener("click", () => void change(() => undoSort(host, owner, r)));
	};
	/** 「AI로 정리」 for what has no place, or why it waits. */
	const askAi = (loose: MaterialLine[], files: number, folders: number) => {
		const free = loose.filter((m) => !sorting.queue.includes(m.key));
		// A 건 with a file or two needs no folders.
		const worth = owner.places || folders > 0 || files >= FEW_FILES;
		const todo = free.filter((m) => (owner.places || !m.ai) && (m.wait ? able && (!auto || sorting.failed.has(m.key)) : able || auto));
		if (free.some((m) => m.wait) && (!able || sorting.noEngine)) body.createDiv({ cls: "pf-workspace-muted pf-mat-hint", text: able ? "Claude Code나 Codex가 있는 컴퓨터에서 열면 AI가 정리해요." : "컴퓨터에서 이 화면을 열면 AI가 정리해요." });
		if (!worth || !todo.length) return;
		const b = body.createEl("button", { cls: "pf-btn pf-mat-ask", text: todo.length > 1 ? `AI로 정리 (${todo.length}개)` : "AI로 정리", attr: { type: "button" } });
		tip(b, "파일 내용 일부를 AI에 보내요.");
		b.addEventListener("click", () => { b.disabled = true; void sortNow(host, owner, todo).catch(say).finally(draw); });
	};
	const folderRow = (folder: string, items: MaterialLine[]) => {
		const isOpen = open.has(folder);
		const el = body.createDiv({ cls: `pf-tree-folder pf-mat-folder${isOpen ? " is-open" : ""}`, attr: { "data-mat-folder": folder } });
		const line = el.createDiv({ cls: "pf-mat-row" });
		const b = line.createEl("button", { cls: "pf-tree-row", attr: { type: "button", "aria-expanded": String(isOpen), "aria-label": `${folder} 폴더, 자료 ${items.length}개` } });
		setIcon(b.createSpan({ cls: "pf-tree-chevron" }), "chevron-right");
		setIcon(b.createSpan({ cls: "pf-tree-icon" }), "folder");
		b.createSpan({ cls: "pf-tree-name", text: folder });
		if (items.length) b.createSpan({ cls: "pf-tree-count", text: String(items.length) });
		b.addEventListener("click", () => {
			setOpen(folder, !isOpen);
			draw();
			body.querySelector<HTMLElement>(`[data-mat-folder="${CSS.escape(folder)}"] .pf-tree-row`)?.focus();
		});
		if (!readOnly) iconButton(line, "more-horizontal", `${folder} 폴더 메뉴`, (e) => {
			const menu = new Menu();
			menu.addItem((i) => i.setTitle("여기에 자료 넣기").setIcon("plus").onClick(() => pick(folder)));
			menu.addItem((i) => i.setTitle("이름 바꾸기…").setIcon("pencil").onClick(() => void rename(folder)));
			menu.addItem((i) => i.setTitle("폴더 없애기…").setIcon("folder-x").onClick(() => void dissolve(folder, items.length)));
			menu.showAtMouseEvent(e);
		});
		if (!isOpen) return;
		const inside = el.createDiv({ cls: "pf-tree-children" });
		if (items.length) rows(inside, items, folder);
		else inside.createDiv({ cls: "pf-workspace-muted pf-mat-none", text: "비어 있어요" });
	};
	const rows = (parent: HTMLElement, items: MaterialLine[], folder: string) => {
		if (!items.length) return;
		const all = `${key}\n${folder}`;
		const ul = parent.createEl("ul", { cls: "pf-mat-list" });
		for (const m of showAll.has(all) ? items : items.slice(0, FEW)) row(ul, m);
		if (items.length <= FEW || showAll.has(all)) return;
		const b = parent.createEl("button", { cls: "pf-btn pf-btn-quiet", text: `${items.length - FEW}개 더 보기`, attr: { type: "button" } });
		b.addEventListener("click", () => { showAll.add(all); draw(); });
	};
	const row = (ul: HTMLElement, m: MaterialLine) => {
		const li = ul.createEl("li", { cls: "pf-mat-row" });
		const b = li.createEl("button", { cls: "pf-mat-open", attr: { type: "button", "aria-label": `${m.name} 열기` } });
		setIcon(b.createSpan({ cls: "pf-mat-icon" }), iconOf(m.key));
		const t = b.createSpan({ cls: "pf-mat-text" });
		t.createSpan({ cls: "pf-mat-name", text: m.name });
		if (m.ai) t.createSpan({ cls: "pf-mat-meta", text: m.ai });
		const step = m.folder ? "" : sorting.queue.includes(m.key) ? "정리 중" : sorting.failed.has(m.key) ? "정리하지 못했어요" : m.wait ? "정리 전" : "";
		t.createSpan({ cls: "pf-mat-meta", text: [m.size, m.date.replace(/-/g, "."), step].filter(Boolean).join(" · ") });
		b.addEventListener("click", () => void openMaterial(host, m).catch(say));
		if (readOnly) return;
		iconButton(li, "more-horizontal", `${m.name} 메뉴`, (e) => menu(e, m));
		if (!Platform.isMobile && (owner.places || list?.folders.length)) makeDraggable(li, key, m);
	};
	const load = async () => {
		const next = await loadMaterials(host, owner);
		void sortWaiting(host, owner, next.items).catch(() => undefined);
		if (list && JSON.stringify(next) === JSON.stringify(list)) return;
		list = next;
		seen.set(key, next);
		draw();
	};
	// Uploads outlive a redraw of the view: this box listens while it is on screen.
	const onChange = () => {
		draw();
		void load().catch(say);
	};
	st.listeners.add(onChange);
	const onTick = () => tick();
	st.ticks.add(onTick);
	component.register(() => {
		st.listeners.delete(onChange);
		st.ticks.delete(onTick);
	});
	draw();
	void load().catch(say);
}

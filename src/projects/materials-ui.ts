/**
 * 「참고자료」 of a project or a 업무함 건: drop or pick files, folders, one click to open.
 * Writes: `./materials-actions.ts`. Desktop drags files and rows onto folders; every one of those
 * steps is in the ⋯ menus too (a phone has no drag).
 */

import { type App, type Component, Menu, Notice, Platform, setIcon } from "obsidian";
import { promptText } from "../desk/modals.ts";
import { confirmAsk } from "../toolbox/modals.ts";
import { chooseFiles, pickTarget } from "../ui/mobile.ts";
import { tip } from "../ui/tip.ts";
import type { ProjectsHost } from "./actions.ts";
import { cleanFolderName, extOf, folderProblem, type MaterialLine } from "./materials.ts";
import { cancelUploads, changeFolderName, createFolder, dissolveFolder, loadMaterials, type MaterialsList, materialsState, moveToFolder, openMaterial, pendingText, removeMaterial, retryPending, uploadMaterials } from "./materials-actions.ts";
import type { MaterialsOwner } from "./materials-owner.ts";

const FEW = 8;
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

/** `note`: one short line under the title, where the screen has other file boxes too. */
export function renderMaterials(parent: HTMLElement, host: ProjectsHost, owner: MaterialsOwner, component: Component, note = ""): void {
	const { key, readOnly } = owner;
	const st = materialsState(host, key);
	const box = parent.createDiv({ cls: "pf-workspace-group pf-mat" });
	const head = box.createDiv({ cls: "pf-mat-head" });
	tip(head.createEl("h2", { text: "참고자료" }), "파일은 볼트가 아니라 S3 비공개 폴더에 올라가고, 노트에는 링크만 남아요. 한 파일에 5GB까지.");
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

	const add = (files: File[], folder = "") => {
		if (!files.length) return;
		if (folder) setOpen(folder, true);
		void uploadMaterials(host, owner, files, folder).catch(say);
	};
	const pick = (folder = "") => void chooseFiles("").then((fl) => add([...(fl ?? [])], folder));
	/** Change the note, then draw what is there now (also when it failed: it may have changed). */
	const change = async (job: () => Promise<void>): Promise<boolean> => {
		let ok = true;
		await job().catch((e) => { ok = false; say(e); });
		await load().catch(say);
		return ok;
	};
	/** Asks until the name can be used; null = cancelled. */
	const askName = async (title: string, okText: string, old = ""): Promise<string | null> => {
		for (let value = old, desc = ""; ; ) {
			const v = await promptText(host.app, title, { value, desc, placeholder: "폴더 이름", okText });
			if (v === null || (old && cleanFolderName(v) === old)) return null;
			const why = folderProblem(v, list?.folders ?? []);
			if (!why) return cleanFolderName(v);
			value = v;
			desc = why;
		}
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
	const move = (m: MaterialLine, to: string, create = false) => change(() => moveToFolder(host, owner, m, to, create));
	const askMove = async (m: MaterialLine) => {
		const others = (list?.folders ?? []).filter((f) => f !== m.folder);
		let create = !others.length && !m.folder;
		let to = "";
		if (!create) {
			const t = await pickTarget(host.app, "폴더로 옮기기", [
				...others.map((f) => ({ label: f, to: f, create: false })),
				...(m.folder ? [{ label: "폴더 밖으로", to: "", create: false }] : []),
				{ label: "+ 새 폴더", to: "", create: true },
			]);
			if (!t) return;
			({ to, create } = t);
		}
		if (create) {
			const name = await askName("새 폴더로 옮기기", "옮기기");
			if (!name) return;
			to = name;
			setOpen(to, true);
		}
		await move(m, to, create);
	};
	const remove = async (m: MaterialLine) => {
		const text = [`「${m.name}」을(를) 목록에서 빼요. S3에 있는 파일은 지워지지 않고 그대로 남아요.`];
		if (m.memo) text.push(`같은 줄에 적은 메모도 함께 빠져요: ${m.memo}`);
		if (!(await confirmAsk(host.app, { title: "목록에서 빼기", text, ok: "빼기" }))) return;
		await change(() => removeMaterial(host, owner, m));
	};

	const iconButton = (el: HTMLElement, icon: string, label: string, onClick: (e: MouseEvent) => void) => {
		const b = el.createEl("button", { cls: "clickable-icon pf-icon-btn", attr: { type: "button", "aria-label": label } });
		setIcon(b, icon);
		b.addEventListener("click", (e) => { e.stopPropagation(); onClick(e); });
	};

	if (!readOnly) {
		const acts = head.createDiv({ cls: "pf-mat-acts" });
		iconButton(acts, "folder-plus", "새 폴더", () => void newFolder());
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
			const types = e.dataTransfer?.types ?? [];
			const m = dragged?.key === key && types.includes(DRAG_TYPE) ? dragged.m : null;
			if (!m && !types.includes("Files")) return null;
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
		if (!list) return;
		const { items, folders } = list;
		if (!items.length && !folders.length) {
			if (!st.running) body.createDiv({ cls: `pf-workspace-muted${readOnly ? "" : " pf-mat-empty"}`, text: readOnly ? "비어 있어요" : Platform.isMobile ? "아직 넣은 자료가 없어요" : "파일을 여기에 끌어다 놓으세요" });
			return;
		}
		for (const f of folders) folderRow(f, items.filter((m) => m.folder === f));
		rows(body, items.filter((m) => !m.folder), "");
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
		t.createSpan({ cls: "pf-mat-meta", text: [m.size, m.date.replace(/-/g, ".")].filter(Boolean).join(" · ") });
		b.addEventListener("click", () => void openMaterial(host, m).catch(say));
		if (readOnly) return;
		iconButton(li, "more-horizontal", `${m.name} 메뉴`, (e) => {
			const menu = new Menu();
			menu.addItem((i) => i.setTitle("폴더로 옮기기…").setIcon("folder-input").onClick(() => void askMove(m)));
			menu.addItem((i) => i.setTitle("목록에서 빼기…").setIcon("list-x").onClick(() => void remove(m)));
			menu.showAtMouseEvent(e);
		});
		if (Platform.isMobile || !list?.folders.length) return;
		li.draggable = true;
		li.addEventListener("dragstart", (e) => {
			dragged = { key, m };
			e.dataTransfer?.setData(DRAG_TYPE, m.key);
			if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
			li.addClass("is-dragged");
		});
		li.addEventListener("dragend", () => {
			dragged = null;
			li.removeClass("is-dragged");
		});
	};
	const load = async () => {
		const next = await loadMaterials(host, owner);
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

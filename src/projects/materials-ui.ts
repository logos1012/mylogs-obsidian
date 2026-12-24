/** 「참고자료」 on a 회사 project: drop or pick files, a list, one click to open. Writes: `./materials-actions.ts`. */

import { type Component, Menu, Notice, Platform, setIcon } from "obsidian";
import { confirmAsk } from "../toolbox/modals.ts";
import { chooseFiles } from "../ui/mobile.ts";
import { tip } from "../ui/tip.ts";
import type { ProjectsHost } from "./actions.ts";
import { extOf, type MaterialLine } from "./materials.ts";
import { loadMaterials, materialsState, openMaterial, pendingText, removeMaterial, retryPending, uploadMaterials } from "./materials-actions.ts";
import type { Project } from "./model.ts";

const FEW = 8;
/** Last list drawn per note folder, so a redraw of the view does not flash empty. */
const seen = new Map<string, MaterialLine[]>();
const showAll = new Set<string>();

const say = (e: unknown) => void new Notice(e instanceof Error ? e.message : String(e), 9000);

function iconOf(key: string): string {
	const x = extOf(key);
	if (/^(png|jpe?g|gif|webp|heic|svg)$/.test(x)) return "image";
	if (/^(mp4|mov|m4v|webm|avi|mkv)$/.test(x)) return "film";
	if (/^(mp3|m4a|aac|wav|ogg|flac)$/.test(x)) return "music";
	if (/^(xlsx?|csv)$/.test(x)) return "table";
	if (/^(pdf|hwpx?|docx?|pptx?|txt|md)$/.test(x)) return "file-text";
	return "file";
}

export function renderMaterials(parent: HTMLElement, host: ProjectsHost, p: Project, component: Component): void {
	if (p.scope !== "회사") return;
	const readOnly = p.archived;
	const st = materialsState(host, p.id);
	const box = parent.createDiv({ cls: "pf-workspace-group pf-mat" });
	const head = box.createDiv({ cls: "pf-mat-head" });
	tip(head.createEl("h2", { text: "참고자료" }), "파일은 볼트가 아니라 S3 비공개 폴더에 올라가고, 노트에는 링크만 남아요. 한 파일에 16MB까지.");
	const body = box.createDiv();
	const add = (files: File[]) => void (files.length && uploadMaterials(host, p, files).catch(say));

	if (!readOnly) {
		const b = head.createEl("button", { cls: "pf-btn", text: "+ 자료 넣기", attr: { type: "button" } });
		b.addEventListener("click", () => void chooseFiles("").then((fl) => add([...(fl ?? [])])));
		box.addEventListener("dragover", (e) => {
			if (!e.dataTransfer?.types.includes("Files")) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = "copy";
			box.addClass("is-drop");
		});
		box.addEventListener("dragleave", (e) => {
			if (!box.contains(e.relatedTarget as Node | null)) box.removeClass("is-drop");
		});
		box.addEventListener("drop", (e) => {
			box.removeClass("is-drop");
			if (!e.dataTransfer?.files.length) return;
			e.preventDefault();
			e.stopPropagation();
			add([...e.dataTransfer.files]);
		});
	}

	let items = seen.get(p.folder) ?? null;
	const draw = () => {
		body.empty();
		if (st.running && st.step) body.createDiv({ cls: "pf-mat-step", text: st.step, attr: { role: "status" } });
		if (!st.running && st.pending.length) {
			const w = body.createDiv({ cls: "pf-mat-warn", attr: { role: "alert" } });
			w.createDiv({ cls: "pf-mat-warn-names", text: st.pending.map((m) => m.name).join(", ") });
			w.createDiv({ text: pendingText(st.pending.length) });
			if (!readOnly) {
				const b = w.createEl("button", { cls: "pf-btn", text: "다시 적기", attr: { type: "button" } });
				b.addEventListener("click", () => void retryPending(host, p).then((ok) => { if (!ok) say("아직 적지 못했어요. 잠시 뒤 다시 눌러 주세요."); }, say));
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
		if (!items) return;
		if (!items.length) {
			if (!st.running) body.createDiv({ cls: `pf-workspace-muted${readOnly ? "" : " pf-mat-empty"}`, text: readOnly ? "비어 있어요" : Platform.isMobile ? "아직 넣은 자료가 없어요" : "파일을 여기에 끌어다 놓으세요" });
			return;
		}
		const list = body.createEl("ul", { cls: "pf-mat-list" });
		for (const m of showAll.has(p.id) ? items : items.slice(0, FEW)) row(list, m);
		if (items.length > FEW && !showAll.has(p.id)) {
			const b = body.createEl("button", { cls: "pf-btn pf-btn-quiet", text: `${items.length - FEW}개 더 보기`, attr: { type: "button" } });
			b.addEventListener("click", () => { showAll.add(p.id); draw(); });
		}
	};
	const row = (list: HTMLElement, m: MaterialLine) => {
		const li = list.createEl("li", { cls: "pf-mat-row" });
		const b = li.createEl("button", { cls: "pf-mat-open", attr: { type: "button", "aria-label": `${m.name} 열기` } });
		setIcon(b.createSpan({ cls: "pf-mat-icon" }), iconOf(m.key));
		const t = b.createSpan({ cls: "pf-mat-text" });
		t.createSpan({ cls: "pf-mat-name", text: m.name });
		t.createSpan({ cls: "pf-mat-meta", text: [m.size, m.date.replace(/-/g, ".")].filter(Boolean).join(" · ") });
		b.addEventListener("click", () => void openMaterial(host, m).catch(say));
		if (readOnly) return;
		const more = li.createEl("button", { cls: "clickable-icon pf-icon-btn", attr: { type: "button", "aria-label": `${m.name} 메뉴` } });
		setIcon(more, "more-horizontal");
		more.addEventListener("click", (e) => {
			e.stopPropagation();
			const menu = new Menu();
			menu.addItem((i) => i.setTitle("목록에서 빼기…").setIcon("list-x").onClick(() => void remove(m)));
			menu.showAtMouseEvent(e);
		});
	};
	const remove = async (m: MaterialLine) => {
		const text = [`「${m.name}」을(를) 목록에서 빼요. S3에 있는 파일은 지워지지 않고 그대로 남아요.`];
		if (m.memo) text.push(`같은 줄에 적은 메모도 함께 빠져요: ${m.memo}`);
		if (!(await confirmAsk(host.app, { title: "목록에서 빼기", text, ok: "빼기" }))) return;
		await removeMaterial(host, p, m).catch(say);
		await load();
	};
	const load = async () => {
		const next = await loadMaterials(host, p);
		if (items && JSON.stringify(next) === JSON.stringify(items)) return;
		items = next;
		seen.set(p.folder, next);
		draw();
	};
	// Uploads outlive a redraw of the view: this box listens while it is on screen.
	const onChange = () => {
		draw();
		void load().catch(say);
	};
	st.listeners.add(onChange);
	component.register(() => st.listeners.delete(onChange));
	draw();
	void load().catch(say);
}

/**
 * Flywheel view (`mylogs-flywheel`): one card per element. A card opens the element's screen
 * (hub `workspace` → `workspaces.ts`); without one, its info popup (`element-modal.ts`). ⋯ or a
 * right click on a card has the popup and the hub note.
 *
 * (0.77: 매일 체크 — 「했음」 · 한 줄 · 7일 · 「4주」 · 에이전트 체크인 — was taken out. 12 Flywheel AGENTS 「1」.)
 */

import { flywheelPath } from "./model.ts";
import { debounce, ItemView, Menu, moment, Notice, setIcon, type TAbstractFile, type WorkspaceLeaf } from "obsidian";
import type MyLogsPlugin from "../main.ts";
import { mountAppNav } from "../ui/nav.ts";
import { tip } from "../ui/tip.ts";
import { askForm } from "../ui/modals.ts";
import { prependChangeLog } from "../desk/ops.ts";
import { vaultIO } from "../pinboard/create-actions.ts";
import { commitBatch } from "../pinboard/batch.ts";
import { isPlaceholder } from "./ops.ts";
import { coverSrc, createElement, migrateFolders, wheelRoot } from "./actions.ts";
import { loadScreen, type ScreenData } from "./screen-data.ts";
import { type ElementWorkspace, workspaceOf } from "./workspaces.ts";
import { openElementModal } from "./element-modal.ts";
import type { FlywheelElement } from "./model.ts";

export const VIEW_TYPE_FLYWHEEL = "mylogs-flywheel";

const err = (e: unknown) => new Notice(`MyLogs: ${e instanceof Error ? e.message : String(e)}`, 10000);

export class FlywheelView extends ItemView {
	plugin: MyLogsPlugin;
	private rootEl!: HTMLElement;
	private data: ScreenData | null = null;
	private seq = 0;
	private busy = false;

	constructor(leaf: WorkspaceLeaf, plugin: MyLogsPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE_FLYWHEEL;
	}
	/** 「플러그인 렌더 페이지 경로 복사」: 지금 그리는 파일 (src/rendered-path.ts). */
	renderedPaths(): string[] {
		return [this.data?.wheel.path ?? flywheelPath(this.plugin.settings.flywheelPath)];
	}

	getDisplayText(): string {
		return "Flywheel";
	}
	getIcon(): string {
		return "repeat";
	}

	private root(): string {
		return wheelRoot(this.plugin.settings);
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("mylogs-flywheel-container");
		this.rootEl = this.contentEl.createDiv({ cls: "mylogs-flywheel fw3" });
		mountAppNav(this);
		const later = debounce(() => void this.refresh(), 400, true);
		const watch = (f: TAbstractFile, old?: string) => {
			const r = this.root() + "/";
			if ([f.path, old ?? ""].some((p) => p.startsWith(r) || p.startsWith(this.plugin.settings.pinboardFolder + "/"))) later();
		};
		this.registerEvent(this.app.vault.on("modify", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("create", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("delete", (f) => watch(f)));
		this.registerEvent(this.app.vault.on("rename", (f, old) => watch(f, old)));
		this.registerEvent(this.app.metadataCache.on("changed", (f) => watch(f)));
		await this.refresh();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	async refresh(): Promise<void> {
		if (this.busy) return;
		const seq = ++this.seq;
		try {
			const d = await loadScreen(this.plugin);
			if (seq !== this.seq) return;
			this.data = d;
			this.render();
		} catch (e) {
			console.error("[MyLogs] Flywheel load failed", e);
			this.rootEl.empty();
			this.rootEl.createDiv({ cls: "fw3-empty", text: "Flywheel을 읽지 못했어요. 콘솔을 확인해 주세요." });
		}
	}

	/** Run a write, then redraw; errors become a Notice. */
	private async run(fn: () => Promise<unknown>): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			await fn();
		} catch (e) {
			err(e);
		} finally {
			this.busy = false;
		}
		await this.refresh();
	}

	openElement(id: string): void {
		const d = this.data;
		const s = d?.stats.get(id);
		if (!d || !s) return;
		openElementModal(this.plugin, id, () => void this.refresh());
	}

	// ── render ──

	private render(): void {
		const d = this.data;
		const root = this.rootEl;
		const scroll = this.contentEl.scrollTop;
		root.empty();
		if (!d) return;
		if (d.wheel.text === null) {
			const empty = root.createDiv({ cls: "fw3-empty" });
			empty.createEl("h2", { text: "아직 바퀴가 없어요" });
			empty.createEl("p", { text: "반복할수록 내가 강해지는 일을 골라 둬요." });
			return;
		}
		this.renderHead(root, d);
		if (!d.wheel.registry || d.wheel.elements.some((e) => e.folder && e.folder.slice(e.folder.lastIndexOf("/") + 1) !== e.name)) this.renderMigrate(root, d);
		this.renderCards(root, d);
		this.contentEl.scrollTop = scroll;
	}

	private renderHead(root: HTMLElement, d: ScreenData): void {
		const head = root.createDiv({ cls: "fw3-head" });
		const left = head.createDiv();
		left.createDiv({ cls: "fw3-eyebrow", text: "Flywheel" });
		const purpose = d.wheel.purpose;
		const p = left.createEl("button", { cls: `fw3-purpose${isPlaceholder(purpose) ? " is-empty" : ""}`, text: isPlaceholder(purpose) ? "이 바퀴가 돌면 무엇이 되나요? 한 문장으로 적어 주세요" : purpose, attr: { type: "button" } });
		tip(p, "누르면 고쳐요");
		p.addEventListener("click", () => void this.editPurpose(isPlaceholder(purpose) ? "" : purpose));
		const right = head.createDiv({ cls: "fw3-head-right" });
		const add = right.createEl("button", { cls: "fw3-btn", attr: { type: "button" } });
		setIcon(add.createSpan({ cls: "fw3-ic" }), "plus");
		add.appendText("플라이휠");
		add.addEventListener("click", () => void this.addElementFlow());
		const more = right.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "Flywheel 메뉴" } });
		setIcon(more, "more-horizontal");
		more.addEventListener("click", (ev) => {
			const m = new Menu();
			m.addItem((i) => i.setTitle("Flywheel.md 열기").setIcon("file-text").onClick(() => void this.app.workspace.openLinkText(d.wheel.path, "", "tab")));
			m.addItem((i) => i.setTitle("새 구조로 정리…").setIcon("folder-sync").onClick(() => void this.migrate()));
			m.showAtMouseEvent(ev);
		});
	}

	private renderMigrate(root: HTMLElement, d: ScreenData): void {
		const bar = root.createDiv({ cls: "fw3-banner" });
		bar.createSpan({ text: d.wheel.registry ? "요소 폴더 이름에 번호가 남아 있어요. 정리하면 폴더·허브·기록 파일 이름에서 번호를 빼고 링크도 함께 고쳐요." : "Flywheel.md가 옛 형식이에요." });
		if (d.wheel.registry) {
			const b = bar.createEl("button", { cls: "mod-cta", text: "정리하기", attr: { type: "button" } });
			b.addEventListener("click", () => void this.migrate());
		}
	}

	private renderCards(root: HTMLElement, d: ScreenData): void {
		const shown = d.wheel.elements.filter((e) => e.status !== "폐기");
		if (!shown.length) {
			root.createDiv({ cls: "fw3-empty", text: "아직 없어요. 「＋ 플라이휠」로 시작해요." });
			return;
		}
		const grid = root.createDiv({ cls: "fw3-grid" });
		for (const e of shown) this.renderCard(grid, d, e);
	}

	private renderCard(grid: HTMLElement, d: ScreenData, e: FlywheelElement): void {
		const ws = workspaceOf(e);
		const resting = e.status !== "사용";
		const soon = !resting && !!e.since && e.since > d.today;
		const card = grid.createDiv({
			cls: `fw3-card${resting ? " is-rest" : ""}${soon ? " is-soon" : ""}`,
			attr: { role: "button", tabindex: "0", "aria-label": ws ? `${e.name} — ${ws.label} 열기` : `${e.name} — 정보 열기` },
		});
		const open = () => {
			if (ws) this.openWorkspace(ws, e);
			else this.openElement(e.id);
		};
		card.addEventListener("click", open);
		card.addEventListener("keydown", (ev) => {
			if (ev.target !== card || (ev.key !== "Enter" && ev.key !== " ")) return;
			ev.preventDefault();
			open();
		});
		card.addEventListener("contextmenu", (ev) => {
			ev.preventDefault();
			this.cardMenu(ev, e);
		});
		const cover = coverSrc(this.app, e);
		if (cover) card.createDiv({ cls: "fw3-card-cover" }).createEl("img", { attr: { src: cover, alt: "", loading: "lazy", draggable: "false" } });
		const top = card.createDiv({ cls: "fw3-card-top" });
		top.createEl("h3", { text: e.name });
		if (resting) top.createSpan({ cls: "fw3-badge", text: "쉼" });
		else if (soon) top.createSpan({ cls: "fw3-badge", text: `${moment(e.since, "YYYY-MM-DD").format("M/D")}부터` });
		const more = top.createEl("button", { cls: "clickable-icon fw3-card-more", attr: { type: "button", "aria-label": `${e.name} 메뉴` } });
		setIcon(more, "more-horizontal");
		more.addEventListener("click", (ev) => {
			ev.stopPropagation();
			this.cardMenu(ev, e);
		});
		const go = card.createDiv({ cls: `fw3-go${ws ? "" : " is-info"}` });
		setIcon(go.createSpan({ cls: "fw3-ic" }), ws?.icon ?? "info");
		go.createSpan({ text: ws?.label ?? "정보 보기" });
		if (ws) go.createSpan({ cls: "fw3-go-desc", text: ws.desc });
	}

	/** The element's screen, or its info where that screen cannot open (the Mac app on a phone). */
	private openWorkspace(ws: ElementWorkspace, e: FlywheelElement): void {
		void ws
			.open(this.plugin, this.leaf)
			.then((ok) => {
				if (ok === false) this.openElement(e.id);
			})
			.catch(err);
	}

	private cardMenu(ev: MouseEvent, e: FlywheelElement): void {
		const m = new Menu();
		const ws = workspaceOf(e);
		if (ws) m.addItem((i) => i.setTitle(`${ws.label} 열기`).setIcon(ws.icon).onClick(() => this.openWorkspace(ws, e)));
		m.addItem((i) => i.setTitle("정보 · 이름 · 목표 · 커버").setIcon("panel-top-open").onClick(() => this.openElement(e.id)));
		if (e.hasHub) m.addItem((i) => i.setTitle("허브 원문 열기").setIcon("file-text").onClick(() => void this.app.workspace.openLinkText(e.hubPath, "", "tab")));
		m.showAtMouseEvent(ev);
	}

	// ── actions ──

	private async editPurpose(cur: string): Promise<void> {
		const v = await askForm(this.app, {
			title: "바퀴 한 문장",
			fields: [{ key: "p", label: "이 바퀴가 돌면 무엇이 되나요?", type: "text", value: cur, placeholder: "예: 매일 몸을 쓰고, 배운 걸 쓰고, 쓴 걸 판다" }],
		});
		if (!v) return;
		await this.run(async () => {
			const io = vaultIO(this.app);
			const path = this.data!.wheel.path;
			const before = await io.read(path);
			if (before === null) return;
			const lines = before.split("\n");
			const h1 = lines.findIndex((l) => /^#\s/.test(l));
			let end = h1 + 1;
			while (end < lines.length && !lines[end].startsWith("## ")) end++;
			lines.splice(h1 + 1, end - h1 - 1, "", v.p.replace(/[\r\n]+/g, " "), "");
			await commitBatch(io, [{ path, before, after: prependChangeLog(lines.join("\n"), moment().format("YYYY-MM-DD"), "바퀴 한 문장 고침") }]);
		});
	}

	private async addElementFlow(): Promise<void> {
		const v = await askForm(this.app, {
			title: "플라이휠 추가",
			desc: "요소 교체(추가·폐기)는 분기에 한 번 이하가 좋아요. 폴더와 허브를 함께 만들어요.",
			fields: [
				{ key: "strong", label: "반복할수록 내가 강해지나요?", type: "select", value: "", options: [["", "골라 주세요"], ["yes", "예"], ["no", "아니오"]], desc: "아니면 프로젝트나 할 일이 맞아요." },
				{ key: "name", label: "이름", type: "text", value: "", placeholder: "예: 운동" },
				{ key: "identity", label: "정체성", type: "text", value: "", placeholder: "나는 ~하는 사람이다" },
				{ key: "min", label: "최소", type: "text", value: "", desc: "선택. 바쁜 날에도 2분이면 되는 버전", placeholder: "예: 걷기 15분" },
				{ key: "normal", label: "보통", type: "text", value: "", placeholder: "예: 달리기 5km" },
				{ key: "next", label: "다음", type: "text", value: "", placeholder: "이게 돌면 무엇이 좋아지나요?" },
				{ key: "since", label: "시작", type: "date", value: moment().format("YYYY-MM-DD") },
			],
			cta: "추가",
			validate: (x) => {
				const out: string[] = [];
				if (x.strong !== "yes") out.push("반복해도 나에게 쌓이지 않는 일은 프로젝트나 할 일로 보내요.");
				if (!x.name) out.push("이름을 적어 주세요.");
				return out;
			},
		});
		if (!v) return;
		await this.run(async () => {
			await createElement(this.plugin, { name: v.name, identity: v.identity, min: v.min, normal: v.normal, next: v.next ? `→ ${v.next.replace(/^→\s*/, "")}` : "", since: v.since || moment().format("YYYY-MM-DD") });
			new Notice(`「${v.name}」을(를) 바퀴에 넣었어요.`);
		});
	}

	private async migrate(): Promise<void> {
		const ok = await askForm(this.app, {
			title: "새 구조로 정리",
			desc: "요소 폴더·허브·기록 파일 이름에서 번호(F-N)를 빼고, 옛 요소 폴더에 남은 채널 폴더를 그 채널을 가진 요소의 「02 산출물」로 옮겨요. Obsidian으로 옮기므로 링크가 따라가요. 빈 옛 폴더는 휴지통으로 가요.",
			fields: [],
			cta: "정리하기",
		});
		if (!ok) return;
		await this.run(async () => {
			const log = await migrateFolders(this.plugin);
			new Notice(`Flywheel 정리:\n${log.join("\n")}`, 15000);
		});
	}
}

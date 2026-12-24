/**
 * 회사 업무함 화면 (Project Folders 안): 「업무함」 목록(진행 중 · 매주 · 끝남, 검색 · series)과 건 화면
 * (머리 · 작성할 것 · 작성 요령 · 받은 파일 · 제출본 · 할 일 · 지난 건 · 메모 · 원문, 매주는 기록 카드).
 * 프로젝트 관리 화면과 같은 클래스(`pf-…`)를 쓰고, 업무함 몫만 `wi-…`.
 *
 * 쓰기는 모두 `./actions.ts` (루미 도구와 같은 코드).
 */

import { type App, type Component, MarkdownRenderer, Menu, Modal, Notice, Platform, Setting, setIcon, TFile } from "obsidian";
import { promptText } from "../desk/modals.ts";
import { renderMaterials } from "../projects/materials-ui.ts";
import { chooseFiles, pickTarget } from "../ui/mobile.ts";
import { tip } from "../ui/tip.ts";
import { addRequestFiles, calendarQuestion, changeRequestStatus, type CalendarChoice, type FileKind, type IncomingFile, toggleCalendarRef } from "./actions.ts";
import { type CalRef, openRefs } from "./calendar.ts";
import { requestOwner } from "./materials-owner.ts";
import { withoutStudio } from "./studio-link.ts";
import { renderStudio } from "./studio-link-ui.ts";
import { dLabel, daysLeft, effectiveDue, effectiveReceived, groupEndedByYear, isEnded, matchesQuery, sameSeries, sortActive, statusesFor, type WorkRequest } from "./model.ts";
import type { FileEntry, InboxSnapshot, WorkHost, WorkInboxStore } from "./store.ts";
import type { InboxSide } from "./model.ts";
import { S } from "./strings.ts";

export interface InboxUiHost extends WorkHost {
	component: Component;
	store: WorkInboxStore;
	today(): string;
	/** Redraw the current screen (after a write or a fold). */
	rerender(): void;
	openRequest(id: string): void;
	backToList(): void;
	openProject(id: string): void;
	/** 프로젝트 이름 (못 찾으면 빈 문자열 → id를 그대로 보여 준다). */
	projectTitle?(id: string): string;
	/** 프로젝트가 있는 건을 「끝」으로 바꾼 뒤 (「11-8」 2: 다음 업무를 묻는다). */
	afterFinish?(r: WorkRequest): Promise<void>;
	canNavigate(): boolean;
}

export interface InboxListState {
	query: string;
	series: string;
	/** 끝남: opened years. */
	endedOpen: Set<string>;
}

export interface RequestState {
	rawOpen: boolean;
	/** 이전 버전 칸 펼침. */
	oldOpen?: boolean;
}

const mobile = () => Platform.isMobile;

function button(el: HTMLElement, text: string, onClick: (e: MouseEvent) => void, o: { icon?: string; cls?: string; label?: string } = {}): HTMLButtonElement {
	const b = el.createEl("button", { cls: `pf-btn${o.cls ? ` ${o.cls}` : ""}`, attr: { type: "button" } });
	if (o.label) b.setAttr("aria-label", o.label);
	if (o.icon) setIcon(b.createSpan({ cls: "pf-btn-icon" }), o.icon);
	if (text) b.appendText(text);
	b.addEventListener("click", onClick);
	return b;
}

export function dueChip(parent: HTMLElement, due: string, today: string, ended: boolean): void {
	if (!due) {
		parent.createSpan({ cls: "wi-due is-none", text: S.noDue });
		return;
	}
	const n = daysLeft(due, today);
	const el = parent.createSpan({ cls: "wi-due", text: `${due.slice(5).replace("-", "/")} · ${dLabel(due, today)}` });
	if (!ended && n !== null) {
		if (n < 0) el.addClass("is-over");
		else if (n <= 2) el.addClass("is-soon");
	}
}

export function statusPill(parent: HTMLElement, status: string): HTMLElement {
	return parent.createSpan({ cls: `wi-status st-${status.replace(/\s+/g, "")}`, text: status || "?" });
}

// ───────────────────────── 목록 ─────────────────────────

/** `sides`: 회사 모드 → ["회사"], 개인 → ["개인"], 전체 → both (cards then carry 회사 / 개인). */
export function renderInboxList(root: HTMLElement, h: InboxUiHost, snap: InboxSnapshot, st: InboxListState, sides: InboxSide[] = ["회사", "개인"]): void {
	const mine = snap.requests.filter((r) => sides.includes(r.side));
	const both = sides.length > 1;
	const wrap = root.createDiv({ cls: `wi-list${mobile() ? " is-phone" : ""}` });
	const tools = wrap.createDiv({ cls: "wi-tools" });
	const search = tools.createEl("input", { cls: "wi-search", attr: { type: "search", placeholder: S.search, "aria-label": S.search } });
	search.value = st.query;
	const series = [...new Set(mine.map((r) => r.series).filter(Boolean))].sort();
	const sel = tools.createEl("select", { cls: "dropdown wi-series", attr: { "aria-label": S.series } });
	sel.createEl("option", { text: S.allSeries, attr: { value: "" } });
	for (const s of series) sel.createEl("option", { text: s, attr: { value: s } });
	sel.value = st.series;
	const body = wrap.createDiv({ cls: "wi-list-body" });
	const draw = () => {
		body.empty();
		const shown = mine.filter((r) => matchesQuery(r, st.query) && (!st.series || r.series === st.series));
		if (!mine.length) {
			body.createDiv({ cls: "pf-empty wi-empty", text: S.emptyFor(sides) });
			return;
		}
		if (!shown.length) body.createDiv({ cls: "pf-empty wi-empty", text: S.noMatch });
		const active = sortActive(shown.filter((r) => !r.weekly && !isEnded(r.status)));
		const weekly = shown.filter((r) => r.weekly).sort((a, b) => (effectiveReceived(b) || "").localeCompare(effectiveReceived(a) || ""));
		const ended = shown.filter((r) => !r.weekly && isEnded(r.status));
		if (active.length || !shown.length) {
			const sec = body.createDiv({ cls: "wi-section" });
			sec.createEl("h2", { text: `${S.active} ${active.length}` });
			const grid = sec.createDiv({ cls: "wi-cards" });
			for (const r of active) card(grid, r, h, snap, both);
		}
		if (weekly.length) {
			const sec = body.createDiv({ cls: "wi-section" });
			sec.createEl("h2", { text: `${S.weekly} ${weekly.length}` });
			const grid = sec.createDiv({ cls: "wi-cards" });
			for (const r of weekly) card(grid, r, h, snap, both);
		}
		if (ended.length) {
			const sec = body.createDiv({ cls: "wi-section is-ended" });
			sec.createEl("h2", { text: `${S.ended} ${ended.length}` });
			for (const [year, rs] of groupEndedByYear(ended)) {
				const open = st.endedOpen.has(year) || !!st.query;
				const head = sec.createEl("button", { cls: "wi-year", text: `${open ? "▾" : "▸"} ${year} · ${rs.length}`, attr: { type: "button", "aria-expanded": String(open) } });
				head.addEventListener("click", () => {
					if (st.endedOpen.has(year)) st.endedOpen.delete(year);
					else st.endedOpen.add(year);
					draw();
				});
				if (!open) continue;
				const grid = sec.createDiv({ cls: "wi-cards" });
				for (const r of rs) card(grid, r, h, snap, both);
			}
		}
		if (snap.issues.length) {
			const box = body.createDiv({ cls: "pf-notice wi-issues" });
			box.createDiv({ text: S.issues });
			for (const i of snap.issues) box.createDiv({ text: i });
		}
	};
	search.addEventListener("input", () => {
		st.query = search.value;
		draw();
	});
	sel.addEventListener("change", () => {
		st.series = sel.value;
		draw();
	});
	draw();
	wrap.createDiv({ cls: "pf-foot", text: S.foot(snap.roots.filter((x) => sides.includes(x.side)).map((x) => x.root), mine.length) });
}

function card(parent: HTMLElement, r: WorkRequest, h: InboxUiHost, snap: InboxSnapshot, showSide: boolean): void {
	const ended = r.weekly ? r.status === "끝" : isEnded(r.status);
	const quiet = r.weekly || ended;
	const c = parent.createDiv({ cls: `pf-card wi-card${ended ? " is-archived" : ""}`, attr: { role: "button", tabindex: "0" } });
	const meta = c.createDiv({ cls: "pf-meta" });
	if (showSide) meta.createSpan({ cls: `pf-scope is-${r.side === "회사" ? "work" : "personal"}`, text: r.side });
	statusPill(meta, r.status);
	if (r.weekly) meta.createSpan({ cls: "pf-kind", text: S.weekly });
	if (r.series) meta.createSpan({ cls: "pf-kind wi-series-tag", text: r.series });
	c.createEl("h3", { cls: "pf-name", text: r.title });
	const line = c.createDiv({ cls: "wi-card-line" });
	if (r.requester) line.createSpan({ cls: "wi-req", text: r.requester });
	const foot = c.createDiv({ cls: "pf-card-foot wi-card-foot" });
	dueChip(foot, effectiveDue(r), h.today(), quiet);
	if (r.weekly) foot.createSpan({ text: `${S.recentReceived} ${effectiveReceived(r) || "-"}` });
	const files = snap.files.get(r.id);
	const n = files?.received.length ?? 0;
	const fc = foot.createSpan({ cls: "wi-filecount" });
	setIcon(fc.createSpan({ cls: "wi-fc-ic" }), "paperclip");
	fc.appendText(String(n));
	tip(fc, `${S.received} ${n} · ${S.refs} ${files?.refs.length ?? 0} · ${S.submitted} ${files?.submitted.length ?? 0}`);
	if (r.issues.length) tip(meta.createSpan({ cls: "wi-warn", text: "!" }), r.issues.join("\n"));
	const go = () => h.canNavigate() && h.openRequest(r.id);
	c.addEventListener("click", go);
	c.addEventListener("keydown", (e) => {
		if (e.key === "Enter") go();
	});
}

// ───────────────────────── 건 화면 ─────────────────────────

export function renderRequestScreen(root: HTMLElement, h: InboxUiHost, snap: InboxSnapshot, r: WorkRequest, st: RequestState): void {
	const page = root.createDiv({ cls: `pf-workspace wi-page${mobile() ? " is-phone" : ""}` });
	const nav = page.createDiv({ cls: "pf-workspace-nav" });
	button(nav, `← ${S.back}`, () => h.backToList());
	const acts = nav.createDiv({ cls: "wi-nav-acts" });
	button(acts, S.openNote, () => void h.app.workspace.openLinkText(r.path, "", true), { icon: "file-text" });
	if (!mobile()) button(acts, S.openFolder, () => showInFolder(h.app, r.folder), { icon: "folder-open" });

	const today = h.today();
	// 매주 노트의 지난 마감은 「지남」이 아니다 (주마다 끝난다): 색은 단발 건에만.
	const ended = r.weekly ? true : isEnded(r.status);
	const head = page.createDiv({ cls: "pf-workspace-head wi-head" });
	head.createDiv({ cls: "pf-workspace-meta", text: [r.weekly ? `${S.kindFor(r.side)} · ${r.repeat || S.weekly}` : S.kindFor(r.side), r.source, r.id].filter(Boolean).join(" · ") });
	const titleRow = head.createDiv({ cls: "pf-workspace-titlerow" });
	titleRow.createEl("h1", { text: r.title, attr: { tabindex: "-1" } });
	const pill = titleRow.createEl("button", { cls: `pf-status-pill wi-status st-${r.status.replace(/\s+/g, "")}`, text: `${r.status || "?"} ▾`, attr: { type: "button", "aria-label": S.status } });
	tip(pill, "누르면 상태를 바꿔요");
	pill.addEventListener("click", (e) => {
		const m = new Menu();
		for (const s of statusesFor(r)) m.addItem((i) => i.setTitle(s).setChecked(s === r.status).onClick(() => void statusFlow(h, snap, r, s)));
		m.showAtMouseEvent(e);
	});
	const facts = head.createDiv({ cls: "wi-facts" });
	const fact = (k: string, v: string | ((el: HTMLElement) => void)) => {
		const f = facts.createDiv({ cls: "wi-fact" });
		f.createSpan({ cls: "wi-fact-k", text: k });
		const val = f.createSpan({ cls: "wi-fact-v" });
		if (typeof v === "string") val.setText(v || "-");
		else v(val);
	};
	fact(S.requester, r.requester);
	if (r.weekly) {
		fact(S.recentReceived, effectiveReceived(r));
		fact(S.recentDue, (el) => dueChip(el, effectiveDue(r), today, ended));
	} else {
		fact(S.receivedOn, r.received);
		fact(S.due, (el) => dueChip(el, r.due, today, ended));
	}
	const chips = head.createDiv({ cls: "pf-chips wi-chips" });
	if (r.series) {
		const c = chips.createEl("button", { cls: "pf-chip wi-chip", attr: { type: "button" } });
		setIcon(c.createSpan({ cls: "wi-chip-ic" }), "repeat");
		c.appendText(r.series);
		tip(c, "같은 series 목록");
		c.addEventListener("click", () => {
			const box = page.querySelector<HTMLElement>(".wi-block-past");
			box?.scrollIntoView({ block: "start", behavior: "smooth" });
		});
	}
	if (r.project) {
		const c = chips.createEl("button", { cls: "pf-chip wi-chip is-project", attr: { type: "button" } });
		setIcon(c.createSpan({ cls: "wi-chip-ic" }), "folder-kanban");
		c.appendText(h.projectTitle?.(r.project) || r.project);
		tip(c, `${S.project} 열기 · ${r.project}`);
		c.addEventListener("click", () => h.openProject(r.project));
	}
	if (r.issues.length) {
		const box = page.createDiv({ cls: "pf-notice wi-issues" });
		box.createDiv({ text: `${S.issues}: ${r.issues.join(" · ")}` });
	}

	if (r.studio) renderStudio(page, r.studio);

	const layout = page.createDiv({ cls: "pf-workspace-layout wi-layout" });
	const main = layout.createDiv({ cls: "pf-workspace-main" });
	const side = layout.createDiv({ cls: "pf-workspace-side" });
	const md = (parent: HTMLElement, title: string, text: string | undefined, cls = ""): HTMLElement | null => {
		if (!text || !text.trim()) return null;
		const sec = parent.createDiv({ cls: `pf-workspace-group wi-block ${cls}` });
		sec.createEl("h2", { text: title });
		const body = sec.createDiv({ cls: "pf-workspace-markdown" });
		void MarkdownRenderer.render(h.app, text, body, r.path, h.component);
		return sec;
	};
	const files = snap.files.get(r.id) ?? { received: [], submitted: [], refs: [], old: [] };
	// 메모 칸은 제출본 칸의 아래 끝까지만 늘어난다 (넘치면 칸 안에서 스크롤).
	let anchor: HTMLElement | null = null;
	/** 「참고자료」 (S3, 링크만): 프로젝트 화면과 같은 칸. 볼트 파일 칸들과 떨어진 옆 칸에 둔다. */
	const materials = () => renderMaterials(side, h, requestOwner(r), h.component, S.materialsNote);
	const summary = r.sections.get("요청 요약");
	md(main, S.summary, r.studio && summary ? withoutStudio(summary) : summary);
	if (r.weekly) {
		md(main, S.tips, r.sections.get("작성 요령"));
		anchor = renderRecords(main, h, snap, r, files.received, files.submitted);
		// 관련 자료는 날짜 칸으로 나누지 않는다 (여러 주에 걸쳐 쓰는 자료).
		fileBlock(main, h, r, "refs", files.refs, "");
		renderTasks(side, h, r);
		materials();
		// 날짜 칸 밖의 파일 (있을 때만; 보통은 기록 카드 안에).
		const loose = (xs: FileEntry[]) => xs.filter((f) => !f.group);
		if (loose(files.received).length || !r.records.length) fileBlock(side, h, r, "received", loose(files.received), "");
		if (loose(files.submitted).length) fileBlock(side, h, r, "submitted", loose(files.submitted), "");
		oldBlock(side, h, files.old, st);
	} else {
		md(main, S.toWrite, r.sections.get("작성할 것"));
		md(main, S.tips, r.sections.get("작성 요령"));
		fileBlock(main, h, r, "received", files.received, "");
		fileBlock(main, h, r, "refs", files.refs, "");
		anchor = fileBlock(main, h, r, "submitted", files.submitted, "");
		oldBlock(main, h, files.old, st);
		renderTasks(side, h, r);
		materials();
	}
	renderPast(side, h, snap, r);
	const memo = md(side, S.memo, r.sections.get("메모"), "wi-memo");
	if (memo && anchor && !mobile()) clampToAnchor(memo, anchor, layout);
	const raw = r.weekly ? "" : r.sections.get("원문") ?? "";
	if (raw.trim()) {
		const sec = main.createDiv({ cls: "pf-workspace-group wi-block wi-raw" });
		const t = sec.createEl("button", { cls: "wi-fold", text: `${st.rawOpen ? "▾" : "▸"} ${S.original}`, attr: { type: "button", "aria-expanded": String(st.rawOpen) } });
		t.addEventListener("click", () => {
			st.rawOpen = !st.rawOpen;
			h.rerender();
		});
		if (st.rawOpen) void MarkdownRenderer.render(h.app, raw, sec.createDiv({ cls: "pf-workspace-markdown" }), r.path, h.component);
	}
}

function renderRecords(parent: HTMLElement, h: InboxUiHost, snap: InboxSnapshot, r: WorkRequest, received: FileEntry[], submitted: FileEntry[]): HTMLElement {
	const sec = parent.createDiv({ cls: "pf-workspace-group wi-block wi-records" });
	sec.createEl("h2", { text: `${S.records} ${r.records.length}` });
	if (!r.records.length) {
		sec.createDiv({ cls: "pf-workspace-muted", text: S.weeklyNone });
		return sec;
	}
	const tl = sec.createDiv({ cls: "wi-timeline" });
	void h.store.refsOf(r.id).then((refs) => {
		for (const rec of r.records) {
			const c = tl.createDiv({ cls: "wi-rec" });
			const hd = c.createDiv({ cls: "wi-rec-head" });
			hd.createSpan({ cls: "wi-rec-date", text: rec.date });
			if (rec.due) dueChip(hd, rec.due, h.today(), true);
			const body = c.createDiv({ cls: "pf-workspace-markdown wi-rec-body" });
			void MarkdownRenderer.render(h.app, rec.body, body, r.path, h.component);
			// The calendar lines of this 칸: between this date and the next newer 칸.
			const newer = r.records.find((x) => x.date > rec.date)?.date ?? "9999-99-99";
			const mine = refs.filter((x) => (x.date || `${x.month}-01`) >= rec.date && (x.date || `${x.month}-01`) < newer);
			if (mine.length) refList(c, h, mine);
			fileBlock(c, h, r, "received", received.filter((f) => f.group === rec.date), rec.date, true);
			fileBlock(c, h, r, "submitted", submitted.filter((f) => f.group === rec.date), rec.date, true);
		}
	});
	return sec;
}

function renderTasks(parent: HTMLElement, h: InboxUiHost, r: WorkRequest): void {
	const sec = parent.createDiv({ cls: "pf-workspace-group wi-block wi-tasks" });
	tip(sec.createEl("h2", { text: S.tasks }), "할 일의 정본은 달력 줄이에요. 체크하면 그 줄만 바뀌어요.");
	const box = sec.createDiv({ cls: "wi-task-box", text: "…" });
	void h.store.refsOf(r.id).then((refs) => {
		box.empty();
		if (!refs.length) {
			box.createDiv({ cls: "pf-workspace-muted", text: S.noTasks });
			return;
		}
		refList(box, h, refs);
	});
}

function refList(parent: HTMLElement, h: InboxUiHost, refs: CalRef[]): void {
	const ul = parent.createEl("ul", { cls: "wi-refs" });
	for (const ref of refs) {
		const li = ul.createEl("li", { cls: `wi-ref s-${ref.status}` });
		const toggleable = ref.checkbox !== null && (ref.status === "scheduled" || ref.status === "done");
		const box = li.createEl(toggleable ? "button" : "span", {
			cls: `wi-check${ref.status === "done" ? " is-done" : ""}${toggleable ? "" : " is-readonly"}`,
			attr: { role: "checkbox", "aria-checked": ref.status === "done" ? "true" : ref.status === "scheduled" ? "false" : "mixed", "aria-label": ref.title },
		});
		if (ref.status === "done") setIcon(box, "check");
		else if (ref.status === "moved") box.setText(">");
		else if (ref.status === "cancelled") box.setText("–");
		if (toggleable) {
			box.setAttr("type", "button");
			box.addEventListener("click", async (e) => {
				e.stopPropagation();
				try {
					await toggleCalendarRef(h, ref);
					h.store.invalidateAll();
					h.rerender();
				} catch (err) {
					new Notice(err instanceof Error ? err.message : String(err));
				}
			});
		}
		const go = li.createEl("button", { cls: "wi-ref-go", attr: { type: "button" } });
		go.createSpan({ cls: "wi-ref-where", text: ref.where });
		go.createSpan({ cls: "wi-ref-title", text: ref.title });
		tip(go, "그 달력 칸으로 가기");
		go.addEventListener("click", () => void h.app.workspace.openLinkText(ref.anchor, "", false));
	}
}

function renderPast(parent: HTMLElement, h: InboxUiHost, snap: InboxSnapshot, r: WorkRequest): void {
	const sec = parent.createDiv({ cls: "pf-workspace-group wi-block wi-block-past" });
	sec.createEl("h2", { text: S.past });
	const past = sameSeries(snap.requests, r);
	const text = r.sections.get("지난 건");
	if (!past.length) {
		sec.createDiv({ cls: "pf-workspace-muted", text: r.series ? S.noPast : S.noSeries });
		if (text?.trim()) void MarkdownRenderer.render(h.app, text, sec.createDiv({ cls: "pf-workspace-markdown" }), r.path, h.component);
		return;
	}
	const ul = sec.createEl("ul", { cls: "wi-past" });
	for (const p of past) {
		const b = ul.createEl("li").createEl("button", { cls: "wi-past-row", attr: { type: "button" } });
		b.createSpan({ cls: "wi-past-date", text: effectiveReceived(p) || p.id });
		b.createSpan({ cls: "wi-past-title", text: p.title });
		statusPill(b, p.status);
		b.addEventListener("click", () => h.openRequest(p.id));
	}
}

// ───────────────────────── 파일 ─────────────────────────

function size(n: number): string {
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
	return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
function day(ms: number): string {
	if (!ms) return "";
	const d = new Date(ms);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const ICON: Record<string, string> = { xlsx: "sheet", xls: "sheet", csv: "sheet", hwp: "file-text", hwpx: "file-text", doc: "file-text", docx: "file-text", pdf: "file-type-2", pptx: "presentation", ppt: "presentation", zip: "file-archive", png: "image", jpg: "image", jpeg: "image" };

export function openFile(app: App, path: string): void {
	const f = app.vault.getAbstractFileByPath(path);
	if (!(f instanceof TFile)) {
		new Notice(`파일이 없어요: ${path}`);
		return;
	}
	const a = app as unknown as { openWithDefaultApp?: (p: string) => Promise<void> | void };
	// 노트·캔버스는 Obsidian 안에서, 나머지(hwp·xlsx…)는 기본 앱으로.
	const inside = ["md", "canvas", "base"].includes(f.extension.toLowerCase());
	if (!mobile() && !inside && a.openWithDefaultApp) void a.openWithDefaultApp(path);
	else void app.workspace.getLeaf(true).openFile(f);
}

function showInFolder(app: App, path: string): void {
	const a = app as unknown as { showInFolder?: (p: string) => void };
	if (a.showInFolder) a.showInFolder(path);
	else new Notice(S.desktopOnly);
}

function fileBlock(parent: HTMLElement, h: InboxUiHost, r: WorkRequest, kind: FileKind, files: FileEntry[], date: string, compact = false): HTMLElement | null {
	if (compact && !files.length && kind === "submitted" && !date) return null;
	const sec = parent.createDiv({ cls: `${compact ? "wi-files-compact" : "pf-workspace-group wi-block"} wi-files wi-files-${kind}` });
	const hd = sec.createDiv({ cls: "wi-files-head" });
	const label = S[kind];
	const title = `${label}${files.length ? ` ${files.length}` : ""}`;
	if (compact) hd.createSpan({ cls: "wi-files-title", text: title });
	else hd.createEl("h2", { text: title });
	if (kind === "received") tip(hd.createSpan({ cls: "wi-lock" }), S.readOnlyReceived).setText("원본");
	if (kind === "refs") tip(hd.createSpan({ cls: "wi-lock wi-refs-help", text: "?" }), S.refsTip);
	const add = button(hd, S.addFile, () => void pickAndAdd(h, r, kind, date), { icon: "plus", cls: "wi-add" });
	add.setAttr("aria-label", `${label} ${S.addFile}`);
	const list = sec.createEl("ul", { cls: "wi-file-list" });
	if (!files.length) list.createEl("li", { cls: "pf-workspace-muted wi-nofile", text: mobile() ? S.noFiles : `${S.noFiles} ${S.dropHere}` });
	for (const f of files) {
		const li = list.createEl("li");
		const b = li.createEl("button", { cls: "wi-file", attr: { type: "button", title: f.path } });
		setIcon(b.createSpan({ cls: "wi-file-ic" }), ICON[f.ext.toLowerCase()] ?? "file");
		// 관련 자료는 하위 폴더째 모아 두기도 해서 폴더 경로까지 보인다.
		b.createSpan({ cls: "wi-file-name", text: kind === "refs" ? f.rel : f.name });
		b.createSpan({ cls: "wi-file-meta", text: [size(f.size), day(f.mtime)].filter(Boolean).join(" · ") });
		b.addEventListener("click", () => openFile(h.app, f.path));
		b.addEventListener("contextmenu", (e) => fileMenu(e, h.app, f.path));
	}
	if (mobile()) return sec;
	// 끌어 놓아 더하기 (데스크톱).
	sec.addEventListener("dragover", (e) => {
		if (!e.dataTransfer?.types.includes("Files")) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = "copy";
		sec.addClass("is-drop");
	});
	sec.addEventListener("dragleave", (e) => {
		if (!sec.contains(e.relatedTarget as Node)) sec.removeClass("is-drop");
	});
	sec.addEventListener("drop", (e) => {
		sec.removeClass("is-drop");
		const fl = e.dataTransfer?.files;
		if (!fl || !fl.length) return;
		e.preventDefault();
		e.stopPropagation();
		void addList(h, r, kind, fl, date);
	});
	return sec;
}

/** 이전 버전 (읽기 전용, 접힘): 메모 단 판 · 지난 판. 없으면 칸을 만들지 않는다. */
function oldBlock(parent: HTMLElement, h: InboxUiHost, files: FileEntry[], st: RequestState): void {
	if (!files.length) return;
	const sec = parent.createDiv({ cls: "pf-workspace-group wi-block wi-files wi-files-old" });
	const hd = sec.createDiv({ cls: "wi-files-head" });
	const t = hd.createEl("button", { cls: "wi-fold", text: `${st.oldOpen ? "▾" : "▸"} ${S.old} ${files.length}`, attr: { type: "button", "aria-expanded": String(!!st.oldOpen) } });
	t.addEventListener("click", () => {
		st.oldOpen = !st.oldOpen;
		h.rerender();
	});
	tip(hd.createSpan({ cls: "wi-lock wi-refs-help", text: "?" }), S.oldTip);
	if (!st.oldOpen) return;
	const list = sec.createEl("ul", { cls: "wi-file-list" });
	for (const f of files) {
		const li = list.createEl("li");
		const b = li.createEl("button", { cls: "wi-file", attr: { type: "button", title: f.path } });
		setIcon(b.createSpan({ cls: "wi-file-ic" }), ICON[f.ext.toLowerCase()] ?? "file");
		b.createSpan({ cls: "wi-file-name", text: f.name });
		b.createSpan({ cls: "wi-file-meta", text: [size(f.size), day(f.mtime)].filter(Boolean).join(" · ") });
		b.addEventListener("click", () => openFile(h.app, f.path));
		b.addEventListener("contextmenu", (e) => fileMenu(e, h.app, f.path));
	}
}

/** 파일 우클릭: 열기 · Finder(폴더)에서 보기 · Obsidian 파일 목록에서 보기. */
function fileMenu(e: MouseEvent, app: App, path: string): void {
	e.preventDefault();
	e.stopPropagation();
	const m = new Menu();
	m.addItem((i) => i.setTitle(S.openFile).setIcon("file").onClick(() => openFile(app, path)));
	if (!mobile()) m.addItem((i) => i.setTitle(S.revealOs(Platform.isMacOS)).setIcon("folder-open").onClick(() => showInFolder(app, path)));
	m.addItem((i) => i.setTitle(S.revealVault).setIcon("folder-tree").onClick(() => revealInVault(app, path)));
	m.showAtMouseEvent(e);
}

function revealInVault(app: App, path: string): void {
	const f = app.vault.getAbstractFileByPath(path);
	const fe = (app as unknown as { internalPlugins?: { getPluginById?: (id: string) => { enabled?: boolean; instance?: { revealInFolder?: (f: unknown) => void } } | null } }).internalPlugins?.getPluginById?.("file-explorer");
	if (f && fe?.enabled && fe.instance?.revealInFolder) fe.instance.revealInFolder(f);
	else new Notice(S.notFound);
}

/** 이 화면의 메모 칸 높이 감시 (화면을 다시 그리면 앞의 것은 끊는다). */
let memoObserver: ResizeObserver | null = null;

/**
 * `box`(옆 칸)의 본문이 `anchor`(가운데 칸의 제출본) 아래 끝을 넘지 않게 한다. 넘치는 내용은 칸 안에서 스크롤.
 * 한 줄로 쌓이는 좁은 화면(옆 칸이 아래로 내려감)에서는 제한하지 않는다.
 */
function clampToAnchor(box: HTMLElement, anchor: HTMLElement, layout: HTMLElement): void {
	const body = box.querySelector<HTMLElement>(".pf-workspace-markdown");
	if (!body) return;
	body.addClass("wi-clamp");
	const fit = () => {
		if (!body.isConnected || !anchor.isConnected) return;
		const top = body.getBoundingClientRect().top;
		const bottom = anchor.getBoundingClientRect().bottom;
		const stacked = box.getBoundingClientRect().top >= anchor.getBoundingClientRect().bottom;
		if (stacked) {
			body.style.removeProperty("max-height");
			return;
		}
		body.style.maxHeight = `${Math.max(MEMO_MIN, Math.floor(bottom - top))}px`;
	};
	memoObserver?.disconnect();
	if (typeof ResizeObserver === "undefined") {
		window.requestAnimationFrame(fit);
		return;
	}
	memoObserver = new ResizeObserver(() => fit());
	memoObserver.observe(layout);
	memoObserver.observe(anchor);
	if (box.parentElement) memoObserver.observe(box.parentElement);
	window.requestAnimationFrame(fit);
}
const MEMO_MIN = 160;

async function pickAndAdd(h: InboxUiHost, r: WorkRequest, kind: FileKind, date: string): Promise<void> {
	let d = date;
	if (r.weekly && !d && kind !== "refs" && r.records.length) {
		const picked = await pickTarget(h.app, `${S.dateFolder} (${S[kind]})`, [
			...r.records.map((x) => ({ label: x.date, sub: x.due ? `${S.due} ${x.due}` : "", date: x.date })),
			{ label: "날짜 칸 없이", sub: "폴더 맨 위에", date: "" },
		]);
		if (!picked) return;
		d = picked.date;
	}
	const fl = await chooseFiles("", true);
	if (fl) await addList(h, r, kind, fl, d);
}

async function addList(h: InboxUiHost, r: WorkRequest, kind: FileKind, fl: FileList, date: string): Promise<void> {
	const incoming: IncomingFile[] = [];
	for (const f of Array.from(fl)) incoming.push({ name: f.name, data: await f.arrayBuffer() });
	try {
		const added = await addRequestFiles(h, h.store, r, kind, incoming, (name) => askExists(h.app, name), date);
		if (added.length) new Notice(S.added(added.length));
	} catch (e) {
		new Notice(e instanceof Error ? e.message : String(e));
	}
	h.rerender();
}

// ───────────────────────── 묻기 ─────────────────────────

class ChoiceModal extends Modal {
	private done = false;
	constructor(app: App, private title: string, private desc: string, private choices: { label: string; cta?: boolean }[], private resolve: (i: number | null) => void) {
		super(app);
	}
	onOpen(): void {
		this.modalEl.addClass("mylogs-modal");
		this.setTitle(this.title);
		if (this.desc) this.contentEl.createEl("p", { cls: "mylogs-modal-desc", text: this.desc });
		const s = new Setting(this.contentEl);
		s.addButton((b) => b.setButtonText("닫기").onClick(() => this.finish(null)));
		this.choices.forEach((c, i) =>
			s.addButton((b) => {
				b.setButtonText(c.label).onClick(() => this.finish(i));
				if (c.cta) b.setCta();
			}),
		);
	}
	private finish(v: number | null): void {
		if (this.done) return;
		this.done = true;
		this.resolve(v);
		this.close();
	}
	onClose(): void {
		this.contentEl.empty();
		if (!this.done) {
			this.done = true;
			this.resolve(null);
		}
	}
}

export function askChoice(app: App, title: string, desc: string, choices: { label: string; cta?: boolean }[]): Promise<number | null> {
	return new Promise((res) => new ChoiceModal(app, title, desc, choices, res).open());
}

async function askExists(app: App, name: string): Promise<"rename" | "skip"> {
	const i = await askChoice(app, S.exists(name), S.existsDesc, [{ label: S.skip }, { label: S.rename, cta: true }]);
	return i === 1 ? "rename" : "skip";
}

/** 상태 고르기 → (열린 달력 줄이 있으면) 달력도 바꿀지 한 번 묻기 → 저장. */
export async function statusFlow(h: InboxUiHost, snap: InboxSnapshot, r: WorkRequest, status: string): Promise<void> {
	if (status === r.status) return;
	const open = openRefs(await h.store.refsOf(r.id)).length;
	const q = calendarQuestion(status, open);
	let calendar: CalendarChoice = "keep";
	let why = "";
	if (q === "done") {
		const i = await askChoice(h.app, S.calDoneQ, S.calDoneDesc(open), [{ label: S.calKeep }, { label: S.calDoneYes, cta: true }]);
		if (i === null) return;
		calendar = i === 1 ? "done" : "keep";
	} else if (q === "cancel") {
		const i = await askChoice(h.app, S.calCancelQ, S.calCancelDesc(open), [{ label: S.calKeep }, { label: S.calCancelYes, cta: true }]);
		if (i === null) return;
		if (i === 1) {
			why = (await promptText(h.app, S.whyTitle, { desc: S.whyDesc, placeholder: "예: 요청이 철회됨", okText: S.calCancelYes })) ?? "";
			if (!why.trim()) return;
			calendar = "cancel";
		}
	}
	const res = await changeRequestStatus(h, h.store, r.id, status, { calendar, why, expectedText: snap.texts.get(r.path) });
	new Notice(res.calendarFailed.length ? `${res.message}\n달력 줄을 못 바꾼 곳: ${res.calendarFailed.join(" / ")}` : res.message, res.ok ? 4000 : 8000);
	h.rerender();
	if (res.ok && status === "끝" && r.project) await h.afterFinish?.(r);
}

import { type App, type ItemView, setIcon } from "obsidian";
import { navTabs } from "./nav-tabs.ts";
import { tip } from "./tip.ts";
import { mountLumiButton } from "../lumi/register.ts";
import { mountMemoButton } from "../memo.ts";
import type MyLogsPlugin from "../main.ts";
import { SIDE_MODES, type SideMode } from "../side.ts";

/** Every MyLogs view, in vault folder order (00 Vision Board … 13 Study); Media has no folder and comes last. */
export const APP_VIEWS: { type: string; label: string; icon: string; desc: string }[] = [
	{ type: "mylogs-vision-board", label: "Vision", icon: "sparkles", desc: "Vision Board · 이루고 싶은 모습과 매일 읽는 확언" },
	{ type: "mylogs-pinboard", label: "Pinboard", icon: "target", desc: "올해의 목표와 진척" },
	{ type: "mylogs-wall-calendar", label: "Wall", icon: "calendar-range", desc: "Wall Calendar · 한 해의 달별 일정" },
	{ type: "mylogs-desk-calendar", label: "Desk", icon: "calendar-days", desc: "Desk Calendar · 이번 달 주·날짜 배정" },
	{ type: "mylogs-daily-pad", label: "Daily Pad", icon: "notebook-pen", desc: "오늘 할 일과 기록" },
	{ type: "mylogs-project-folders", label: "Projects", icon: "folder-kanban", desc: "Project Folders · 프로젝트 칸반" },
	{ type: "mylogs-drawer", label: "Drawer", icon: "archive", desc: "지금은 아니지만 꺼낼 조건이 있는 일" },
	{ type: "mylogs-shelf", label: "Shelf", icon: "library", desc: "지식 책장 · 위키별 칸, 주제별 책" },
	{ type: "mylogs-my-life", label: "My Life", icon: "book-open", desc: "하루·주·달·해의 정리" },
	{ type: "mylogs-diary", label: "Diary", icon: "feather", desc: "일기" },
	{ type: "mylogs-toolbox", label: "Toolbox", icon: "wrench", desc: "AI 스킬 등록부" },
	{ type: "mylogs-flywheel", label: "Flywheel", icon: "repeat", desc: "나를 키우는 일과 그 스튜디오" },
	{ type: "mylogs-study", label: "Study", icon: "graduation-cap", desc: "Study · 자료를 넣고 읽고 묻고 형광펜으로 남기는 공부" },
	{ type: "mylogs-media", label: "Media", icon: "images", desc: "미디어 · S3에 있는 사진과 파일, 쓰인 노트" },
];

/**
 * The top navigation shared by every MyLogs view. It sits between the view header and
 * `contentEl` (a sibling, so no view's own layout or scroll container changes) and is removed
 * with the view. A tab switches to an open view of that type, or opens it in this tab.
 */
export function mountAppNav(view: ItemView): void {
	const current = UNDER_FLYWHEEL.has(view.getViewType()) ? "mylogs-flywheel" : view.getViewType();
	view.containerEl.querySelectorAll(":scope > .mylogs-appnav").forEach((e) => e.remove());
	const nav = createDiv({ cls: "mylogs-appnav", attr: { role: "navigation", "aria-label": "MyLogs 화면" } });
	view.contentEl.before(nav);
	view.register(() => nav.remove());
	const list = nav.createDiv({ cls: "mylogs-appnav-list" });
	for (const v of navTabs(APP_VIEWS, current, (view as unknown as { plugin?: MyLogsPlugin }).plugin?.settings.navTabs)) {
		const on = v.type === current;
		const b = list.createEl("button", { cls: `mylogs-appnav-item${on ? " is-active" : ""}`, attr: { type: "button" } });
		if (on) b.setAttr("aria-current", "page");
		setIcon(b.createSpan({ cls: "mylogs-appnav-icon" }), v.icon);
		b.createSpan({ cls: "mylogs-appnav-label", text: v.label });
		tip(b, v.desc);
		b.addEventListener("click", () => {
			if (!on || view.getViewType() !== current) void goToView(view, v.type);
		});
	}
	const plugin = (view as unknown as { plugin?: MyLogsPlugin }).plugin;
	if (plugin) {
		// The band under the bar always shows the mode; the switch only where the page has none of its own.
		nav.dataset.side = plugin.settings.sideMode;
		if (!OWN_SIDE_SWITCH.has(current)) mountSideSwitch(nav, plugin);
	}
	// A mouse wheel scrolls the tabs sideways (the bar has no visible scrollbar and is wider than the window).
	list.addEventListener(
		"wheel",
		(e) => {
			if (list.scrollWidth <= list.clientWidth) return;
			const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
			if (!d) return;
			e.preventDefault();
			list.scrollLeft += d;
		},
		{ passive: false },
	);
	// Keep the current tab visible when the bar scrolls (phone width).
	window.requestAnimationFrame(() => list.querySelector<HTMLElement>(".is-active")?.scrollIntoView({ block: "nearest", inline: "center" }));
	mountLumiButton(view, plugin);
	mountMemoButton(view, plugin);
}

/** Studios opened from a Flywheel card keep the Flywheel tab lit. */
const UNDER_FLYWHEEL = new Set(["mylogs-studio", "mylogs-english-studio", "mylogs-writing", "mylogs-writing-work", "mylogs-reading"]);

/** Views with their own 개인 / 회사 / 전체 switch in the page, so the bar does not repeat it. */
const OWN_SIDE_SWITCH = new Set(["mylogs-daily-pad", "mylogs-project-folders"]);

const SIDE_TIP: Record<SideMode, string> = {
	개인: "개인 모드 · 회사 일은 접어 두고 개인 일만 봐요. 새로 적는 일은 개인이에요",
	회사: "회사 모드 · 회사 일만 봐요. 새로 적는 일에 #회사가 붙어요",
	전체: "전체 · 개인과 회사를 함께 봐요. 새로 적는 일은 개인이에요",
};

/** 개인 / 회사 / 전체 (`../side.ts`). Changed by hand only; the band under the bar shows the mode. */
function mountSideSwitch(nav: HTMLElement, plugin: MyLogsPlugin): void {
	const mode = plugin.settings.sideMode;
	const seg = nav.createDiv({ cls: "mylogs-side-switch", attr: { role: "radiogroup", "aria-label": "개인 / 회사" } });
	for (const m of SIDE_MODES) {
		const b = seg.createEl("button", { cls: "mylogs-side-btn", text: m, attr: { type: "button", role: "radio", "data-side": m } });
		b.toggleClass("is-active", m === mode);
		b.setAttr("aria-checked", String(m === mode));
		tip(b, SIDE_TIP[m]);
		b.addEventListener("click", () => void plugin.setSideMode(m));
	}
}

/**
 * Every open MyLogs view's switch and band to `m` (before the views reload) — in every window,
 * pop-outs included (a view in a pop-out window lives in that window's own document).
 */
export function syncSideSwitches(app: App, m: SideMode): void {
	const docs = new Set<Document>([document]);
	app.workspace.iterateAllLeaves((leaf) => docs.add(leaf.view.containerEl.ownerDocument));
	for (const doc of docs) {
		doc.querySelectorAll<HTMLElement>(".mylogs-appnav").forEach((nav) => (nav.dataset.side = m));
		doc.querySelectorAll<HTMLElement>(".mylogs-side-btn, .ml-side-btn").forEach((b) => {
			const on = b.dataset.side === m;
			b.toggleClass("is-active", on);
			b.setAttr("aria-checked", String(on));
		});
	}
}

async function goToView(from: ItemView, type: string): Promise<void> {
	const ws = from.app.workspace;
	const open = ws.getLeavesOfType(type)[0];
	if (open) {
		await ws.revealLeaf(open);
		ws.setActiveLeaf(open, { focus: true });
		return;
	}
	await from.leaf.setViewState({ type, active: true });
}

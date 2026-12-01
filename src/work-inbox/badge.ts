/**
 * 달력 줄의 업무함 배지 (`(request:: R-…)`): Desk · Wall · Daily Pad가 같이 쓴다. 마우스를 올리면 요청자 ·
 * 마감(D-n) · 상태 · 받은 파일 수, 누르면 건 화면. id를 찾지 못하면 경고색과 「업무함에서 찾지 못했어요」 —
 * 자동으로 다시 만들지 않는다.
 */

import { Notice, setIcon } from "obsidian";
import { hoverCard, type HoverContent } from "../ui/hovercard.ts";
import { dLabel, effectiveDue, requestIdOf, stripRequestField } from "./model.ts";
import type { WorkInboxStore } from "./store.ts";
import { S } from "./strings.ts";

interface Service {
	store: WorkInboxStore;
	open(id: string): void;
	today(): string;
}

let svc: Service | null = null;

/** Set once by the plugin (`main.ts`). */
export function setWorkInboxService(s: Service | null): void {
	svc = s;
}

function hover(id: string): HoverContent {
	const snap = svc?.store.peek();
	const r = snap?.byId.get(id);
	if (!r) return { title: snap ? S.notFound : "업무함", rows: [["id", id]] };
	const due = effectiveDue(r);
	const files = snap!.files.get(id);
	return {
		title: r.title,
		rows: [
			[S.requester, r.requester],
			[S.due, due ? `${due} · ${dLabel(due, svc!.today())}` : S.noDue],
			[S.status, r.status],
			[S.received, files ? String(files.received.length) : ""],
			["id", r.id],
		],
	};
}

function paint(b: HTMLElement, id: string): void {
	const snap = svc?.store.peek();
	if (!snap) return;
	const r = snap.byId.get(id);
	b.toggleClass("is-missing", !r);
	b.setAttr("aria-label", r ? `${S.tab}: ${r.title}` : `${S.notFound}: ${id}`);
	if (r) {
		const due = effectiveDue(r);
		const n = due ? dLabel(due, svc!.today()) : "";
		b.toggleClass("is-overdue", !r.weekly && n.startsWith("D+") && r.status !== "끝" && r.status !== "취소" && r.status !== "제출");
	}
}

/**
 * Append the badge for `fields` (when it has `(request::)`) to `parent`. Returns it, or null.
 * `cls` adds a view-specific class for spacing.
 */
export function renderRequestBadge(parent: HTMLElement, fields: [string, string][], cls = ""): HTMLElement | null {
	const id = requestIdOf(fields);
	if (!id || !svc) return null;
	const b = parent.createSpan({ cls: `mylogs-req-badge${cls ? ` ${cls}` : ""}`, attr: { role: "button", tabindex: "0", "aria-label": S.tab } });
	setIcon(b, "inbox");
	paint(b, id);
	if (!svc.store.peek()) void svc.store.load().then(() => paint(b, id));
	hoverCard(b, () => hover(id), 250);
	const go = (e: Event) => {
		e.preventDefault();
		e.stopPropagation();
		const s = svc;
		if (!s) return;
		void s.store.load().then((snap) => {
			if (!snap.byId.has(id)) {
				paint(b, id);
				new Notice(S.notFoundLong(id), 6000);
				return;
			}
			s.open(id);
		});
	};
	b.addEventListener("click", go);
	b.addEventListener("keydown", (e) => {
		if (e.key === "Enter" || e.key === " ") go(e);
	});
	// Not a drag handle: a press here must not start dragging the row.
	b.addEventListener("mousedown", (e) => e.stopPropagation());
	b.draggable = false;
	return b;
}

/**
 * Daily Pad 섹션(마크다운으로 그린 `- [ ] …`)의 `(request:: …)` 글자를 숨기고 배지로 바꾼다 (파일은 그대로).
 * Returns the badge, or null.
 */
export function badgeRenderedLine(li: HTMLElement, line: string, attach: (li: HTMLElement, el: HTMLElement) => void): HTMLElement | null {
	const m = /\(\s*request\s*::\s*([^)]*?)\s*\)/.exec(line);
	if (!m || !svc) return null;
	const doc = li.doc;
	const walker = doc.createTreeWalker(li, NodeFilter.SHOW_TEXT, {
		// Only this item's own text (not a nested list's items).
		acceptNode: (n) => (n.parentElement?.closest("li") === li ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
	});
	const nodes: Text[] = [];
	for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
	for (const t of nodes) if (t.data.includes("request")) t.data = stripRequestField(t.data);
	const holder = createSpan();
	const b = renderRequestBadge(holder, [["request", m[1]]], "ml-req");
	if (b) attach(li, b);
	return b;
}

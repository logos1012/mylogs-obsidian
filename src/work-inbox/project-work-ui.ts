/**
 * 프로젝트 화면의 「업무」 칸 (05 AGENTS 「11-8」): 지금 하는 업무 카드, 예비 플랜, 끝난 업무.
 * 읽기만 한다. 새 업무 열기는 `./start-work.ts`가 저장한다.
 */

import { effectiveDue, effectiveReceived, type WorkRequest } from "./model.ts";
import { type PlanItem, projectRequests, tomorrowLine } from "./plan.ts";
import { S } from "./strings.ts";
import { studioButton } from "./studio-link-ui.ts";
import { dueChip, statusPill } from "./ui.ts";

export interface ProjectWorkOptions {
	requests: WorkRequest[];
	projectId: string;
	plan: PlanItem[];
	today: string;
	/** 보관된 프로젝트: 새 업무를 열지 않는다. */
	readOnly: boolean;
	open(id: string): void;
	start(item: PlanItem): void;
}

export function renderProjectWork(parent: HTMLElement, o: ProjectWorkOptions): void {
	const { open, ended } = projectRequests(o.requests, o.projectId);
	const plan = o.readOnly ? [] : o.plan;
	if (!open.length && !ended.length && !plan.length) return;
	const sec = parent.createDiv({ cls: "pf-workspace-group wi-pw" });
	sec.createEl("h2", { text: S.nowWork });
	if (!open.length) sec.createDiv({ cls: "pf-workspace-muted", text: plan.length ? S.nowNonePlan : S.nowNone });
	for (const r of open) {
		const c = sec.createEl("button", { cls: "wi-pw-card", attr: { type: "button" } });
		c.createDiv({ cls: "wi-pw-title", text: r.title });
		const meta = c.createDiv({ cls: "wi-pw-meta" });
		statusPill(meta, r.status);
		dueChip(meta, effectiveDue(r), o.today, r.weekly);
		const t = c.createDiv({ cls: "wi-pw-next" });
		t.createSpan({ cls: "wi-pw-k", text: S.tomorrow });
		const line = tomorrowLine(r);
		t.createSpan({ cls: line ? "" : "pf-workspace-muted", text: line || S.tomorrowNone });
		c.addEventListener("click", () => o.open(r.id));
		if (r.studio) {
			const row = sec.createDiv({ cls: "wi-pw-studio" });
			if (r.studio.stage) row.createSpan({ cls: "pf-workspace-muted", text: S.studioNow(r.studio.stage) });
			if (!o.readOnly) studioButton(row, r.studio, true);
		}
	}
	if (plan.length) {
		const d = sec.createEl("details", { cls: "pf-workspace-section wi-pw-plan" });
		d.open = !open.length;
		d.createEl("summary", { text: `${S.plan} ${plan.length}` });
		const ol = d.createEl("ol", { cls: "wi-pw-list" });
		for (const it of plan) {
			const row = ol.createEl("li").createDiv({ cls: "wi-pw-row" });
			const text = row.createDiv({ cls: "wi-pw-text" });
			text.createDiv({ cls: "wi-pw-name", text: it.title });
			if (it.detail) text.createDiv({ cls: "pf-workspace-muted", text: it.detail });
			// 하나가 끝나야 다음을 연다: 열린 업무가 있으면 단추를 두지 않는다.
			if (!open.length) row.createEl("button", { cls: "pf-btn", text: S.startThis, attr: { type: "button", "aria-label": `${it.title} ${S.startThis}` } }).addEventListener("click", () => o.start(it));
		}
	}
	if (ended.length) {
		const d = sec.createEl("details", { cls: "pf-workspace-section wi-pw-ended" });
		d.createEl("summary", { text: `${S.endedWork} ${ended.length}` });
		const ul = d.createEl("ul", { cls: "wi-past" });
		for (const r of ended) {
			const b = ul.createEl("li").createEl("button", { cls: "wi-past-row", attr: { type: "button" } });
			b.createSpan({ cls: "wi-past-date", text: effectiveReceived(r) || r.id });
			b.createSpan({ text: r.status === "끝" ? r.title : `${r.title} · ${r.status}` });
			b.addEventListener("click", () => o.open(r.id));
		}
	}
}

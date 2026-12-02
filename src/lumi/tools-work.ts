/**
 * 루미 도구 — 업무함 (회사 · 개인, 2026-12-01): 화면과 같은 코드(`../work-inbox/actions.ts`)를 부른다.
 *   work_request_list   조회 (진행 중 · 매주 · 끝남, 검색)
 *   work_request_status 상태 바꾸기 (노트 + 등록부, 달력 줄은 사용자가 고른 때만)
 *   work_request_open   건 화면 열기
 * 건 만들기는 하지 않는다(메일 접수는 도구 스킬 T-04).
 */

import { z } from "zod";
import type { LumiTool, ToolCtx } from "./tools.ts";
import { changeRequestStatus } from "../work-inbox/actions.ts";
import { openRefs } from "../work-inbox/calendar.ts";
import { dLabel, effectiveDue, effectiveReceived, isEnded, matchesQuery, sortActive, statusesFor, type WorkRequest } from "../work-inbox/model.ts";
import { type RequestFiles, WorkInboxStore } from "../work-inbox/store.ts";

type WorkPlugin = { workInbox?: WorkInboxStore; openWorkRequest?(id: string): Promise<boolean> };

function storeOf(ctx: ToolCtx): WorkInboxStore {
	const p = ctx.plugin as WorkPlugin | undefined;
	return p?.workInbox ?? new WorkInboxStore(ctx.host);
}

/** id, or a title / requester / series query that matches exactly one 건. */
async function find(ctx: ToolCtx, q: string): Promise<WorkRequest> {
	const snap = await storeOf(ctx).load();
	const byId = snap.byId.get(q.trim());
	if (byId) return byId;
	const hits = snap.requests.filter((r) => r.title === q.trim());
	const loose = hits.length ? hits : snap.requests.filter((r) => matchesQuery(r, q));
	if (loose.length === 1) return loose[0];
	if (!loose.length) throw new Error(`업무함에서 「${q}」을(를) 찾지 못했어요. work_request_list로 id를 확인해 주세요.`);
	throw new Error(`「${q}」에 맞는 건이 ${loose.length}개예요: ${loose.map((r) => `${r.id} ${r.title}`).join(" / ")}. id로 골라 주세요.`);
}

function line(r: WorkRequest, today: string, f?: RequestFiles): string {
	const due = effectiveDue(r);
	return [r.id, `${r.side}`, r.title, r.requester, r.weekly ? `매주 · 최근 접수 ${effectiveReceived(r) || "-"}` : `접수 ${r.received || "-"}`, due ? `마감 ${due} (${dLabel(due, today)})` : "마감 없음", `상태 ${r.status}`, r.series ? `series ${r.series}` : "", f ? `받은 파일 ${f.received.length}` : "", f?.refs.length ? `관련 자료 ${f.refs.length}` : ""].filter(Boolean).join(" · ");
}

export const WORK_TOOLS: LumiTool[] = [
	{
		name: "work_request_list",
		description: "업무함 조회(읽기만). side: 회사 | 개인 | 전체(기본). which: active(진행 중, 마감 빠른 순) | weekly(매주) | ended(끝남) | all. query로 제목·요청자·series 검색. 업무함 = 양식·첨부가 오가는 업무 요청 — 회사 업무함(05 Project Folders/회사 업무함), 개인 업무함(05 Project Folders/개인 업무함: 학교·관공서·보험 등 개인 서류). 할 일 정본은 달력 줄 (request:: id).",
		shape: { which: z.enum(["active", "weekly", "ended", "all"]).optional(), side: z.enum(["회사", "개인", "전체"]).optional(), query: z.string().optional() },
		async run(ctx, a) {
			const store = storeOf(ctx);
			const snap = await store.load();
			const which = String(a.which ?? "active");
			const side = String(a.side ?? "전체");
			let list = snap.requests.filter((r) => (side === "전체" || r.side === side) && matchesQuery(r, String(a.query ?? "")));
			if (which === "active") list = sortActive(list.filter((r) => !r.weekly && !isEnded(r.status)));
			else if (which === "weekly") list = list.filter((r) => r.weekly);
			else if (which === "ended") list = list.filter((r) => !r.weekly && isEnded(r.status));
			if (!list.length) return "해당하는 업무함 건이 없어요.";
			const refs = await store.refs();
			return list
				.map((r) => {
					const open = openRefs(refs.get(r.id) ?? []).length;
					return `- ${line(r, ctx.today, snap.files.get(r.id))}${open ? ` · 남은 달력 할 일 ${open}` : ""}`;
				})
				.join("\n");
		},
	},
	{
		name: "work_request_status",
		description:
			"업무함(회사 · 개인) 건의 상태 바꾸기 — 화면의 상태 고르기와 같은 코드(노트 frontmatter status·updated와 등록부 행·「진행 중」↔「끝남」·변경 기록). 단발: 접수 | 작성 중 | 제출 | 끝 | 취소, 매주: 진행 | 끝. 상태와 달력 줄 체크는 자동으로 같이 바뀌지 않는다: calendar는 기본 keep. 제출·끝이면 사용자에게 「달력 할 일도 완료로 바꿀까요?」를 먼저 묻고 답이 예일 때만 done, 취소면 놓아줌으로 바꿀지 묻고 예일 때만 cancel + why(이유 한 줄). 사용자가 제출했다고 말한 것은 보고됨이다.",
		shape: { request: z.string(), status: z.string(), calendar: z.enum(["keep", "done", "cancel"]).optional(), why: z.string().optional() },
		big: (a) => ["끝", "취소"].includes(String(a.status)) || (a.calendar !== undefined && a.calendar !== "keep"),
		async preview(ctx, a) {
			const r = await find(ctx, String(a.request));
			const s = String(a.status);
			if (!statusesFor(r).includes(s)) throw new Error(`「${s}」는 쓸 수 없어요 (${statusesFor(r).join(" · ")}).`);
			if (a.calendar === "cancel" && !String(a.why ?? "").trim()) throw new Error("놓아주는 이유(why)를 주세요.");
			const open = openRefs(await storeOf(ctx).refsOf(r.id)).length;
			const cal = a.calendar === "done" ? `달력 할 일 ${open}개를 완료로` : a.calendar === "cancel" ? `달력 할 일 ${open}개를 놓아줌으로 (why:: ${String(a.why)})` : "달력 줄은 그대로";
			return { title: `업무함 상태: ${r.title}`, lines: [`${r.status} → ${s}`, cal, isEnded(s) && !r.weekly ? "등록부에서 「끝남」으로 옮겨요." : "등록부 상태 칸을 바꿔요."] };
		},
		async run(ctx, a) {
			const r = await find(ctx, String(a.request));
			const res = await changeRequestStatus(ctx.host, storeOf(ctx), r.id, String(a.status), { calendar: (a.calendar as "keep" | "done" | "cancel" | undefined) ?? "keep", why: a.why === undefined ? undefined : String(a.why), by: "루미" });
			if (!res.ok) throw new Error(res.message);
			return res.calendarFailed.length ? `${res.message} 달력 줄을 못 바꾼 곳: ${res.calendarFailed.join(" / ")}` : res.message;
		},
	},
	{
		name: "work_request_open",
		description: "업무함(회사 · 개인) 건 화면을 연다(요약·마감·상태·받은 파일·관련 자료·제출본·달력 할 일). request는 id 또는 제목.",
		shape: { request: z.string() },
		async run(ctx, a) {
			const r = await find(ctx, String(a.request));
			const p = ctx.plugin as WorkPlugin | undefined;
			if (!p?.openWorkRequest) return `${r.id} 「${r.title}」 — 화면은 Project Folders 「업무함」에서 열 수 있어요.`;
			const ok = await p.openWorkRequest(r.id);
			return ok ? `「${r.title}」 건 화면을 열었어요.` : `「${r.title}」 건 화면을 열지 못했어요.`;
		},
	},
];

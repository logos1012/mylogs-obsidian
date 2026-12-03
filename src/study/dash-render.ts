/**
 * Study 대시보드 화면 (DOM만, Obsidian에 의존하지 않는다): 노트북 하나의 전체를 한눈에.
 *   히어로(배경 · 제목 · 숫자 · 이어서 공부하기) / 공부 진행 / 지식 체계 / 소스 / 내 생각 / 최근 질문 / 연결
 */

import { STATUS_CHECK, STATUS_DONE } from "./model.ts";
import type { DashSource } from "./dash.ts";
import { type Handlers, type UiState, badge, btn, div, iconBtn, node, span } from "./render.ts";

export const TRACK_COLORS = ["#7c6cf0", "#3fb27f", "#f5a524", "#4aa3df", "#d9658b", "#9aa3b2", "#c8a24a"];
export const trackColor = (s: UiState, track: string) => TRACK_COLORS[Math.max(0, (s.dash?.tracks.findIndex((t) => t.name === track) ?? 0)) % TRACK_COLORS.length];

const hours = (mins: number) => (mins >= 90 ? `약 ${Math.round(mins / 60)}시간` : mins ? `${mins}분` : "");
const dateDot = (d: string) => d.replace(/-/g, ". ");

export function statusOf(x: DashSource): { label: string; cls: string } {
	if (x.status === STATUS_DONE) return { label: "정리됨", cls: "is-done" };
	if (x.status === STATUS_CHECK) return { label: "확인 필요", cls: "is-check" };
	return { label: "정리 전", cls: "" };
}

function card(parent: HTMLElement, title: string, cls = "", sub = ""): { box: HTMLElement; head: HTMLElement; body: HTMLElement } {
	const box = div(parent, `mst-dcard ${cls}`.trim());
	const head = div(box, "mst-dch");
	div(head, "mst-dct", title);
	if (sub) div(head, "mst-dcs", sub);
	div(head, "mst-grow");
	const body = div(box, "mst-dcb");
	return { box, head, body };
}

export function renderDash(el: HTMLElement, s: UiState, h: Handlers): void {
	const keepTop = el.scrollTop;
	el.replaceChildren();
	const d = s.dash;
	const nb = s.nb;
	if (!nb) return;
	const page = div(el, "mst-dpage");

	// ---- hero -------------------------------------------------------------------------------
	const hero = div(page, "mst-dhero");
	if (s.coverUrl) hero.style.setProperty("--cover", `url("${s.coverUrl}")`);
	else hero.classList.add("no-cover");
	const hl = div(hero, "mst-dhero-l");
	div(hl, "mst-eyebrow", "STUDY NOTEBOOK");
	const t = div(hl, "mst-dtitle");
	span(t, "mst-dtitle-e", nb.info.emoji);
	span(t, "", nb.info.title);
	const totals = d?.totals;
	const bits = [
		`소스 ${totals?.sources ?? 0}개`,
		totals?.mins ? `${hours(totals.mins)} 분량` : "",
		nb.info.created ? `${dateDot(nb.info.created)} 시작` : "",
	].filter(Boolean);
	div(hl, "mst-dsub", bits.join(" · "));
	const stats = div(hl, "mst-dstats");
	const stat = (n: string | number, label: string, tone = "") => {
		const c = div(stats, `mst-dstat ${tone}`.trim());
		div(c, "mst-dstat-n", String(n));
		div(c, "mst-dstat-l", label);
	};
	stat(`${totals?.done ?? 0}/${totals?.sources ?? 0}`, "정리한 소스", "is-acc");
	stat(totals?.hls ?? 0, "형광펜");
	stat(totals?.asked ?? 0, "질문과 답");
	stat(totals?.thoughts ?? 0, "내 생각");
	const act = div(hl, "mst-dact");
	btn(act, h, "play", "mst-pill is-pri", "이어서 공부하기", "", () => h.continueStudy());
	btn(act, h, "maximize-2", "mst-pill is-glass", "소스 모아 보기", "", () => h.browseSources());
	btn(act, h, "plus", "mst-pill is-glass", "소스 추가", "", () => h.addSources());
	const more = iconBtn(div(hero, "mst-dhero-r"), h, "image", s.coverUrl ? "배경 이미지 바꾸기" : "배경 이미지 넣기", () => h.pickCover(), "is-glass");
	more.classList.add("mst-cover-btn");

	if (!d) {
		div(page, "mst-empty", "불러오는 중…");
		el.scrollTop = keepTop;
		return;
	}

	// ---- 공부 진행 + 지식 체계 -----------------------------------------------------------------
	const row1 = div(page, "mst-drow is-2");
	const prog = card(row1, "공부 진행", "", `정리 ${totals!.done} · 정리 전 ${totals!.sources - totals!.done - totals!.check}${totals!.check ? ` · 확인 필요 ${totals!.check}` : ""}`);
	const total = Math.max(1, totals!.sources);
	const bar = div(prog.body, "mst-pbar");
	const seg = (n: number, cls: string, title: string) => {
		if (!n) return;
		const e = div(bar, `mst-pseg ${cls}`);
		e.style.flexGrow = String(n);
		e.title = `${title} ${n}`;
	};
	seg(totals!.done, "is-done", "정리됨");
	seg(totals!.check, "is-check", "확인 필요");
	seg(total - totals!.done - totals!.check, "is-todo", "정리 전");
	for (const tr of d.tracks) {
		const r = div(prog.body, "mst-trk");
		r.title = `${tr.name || "분류 없음"} 소스 보기`;
		const dot = span(r, "mst-trk-dot");
		dot.style.background = trackColor(s, tr.name);
		span(r, "mst-trk-n", tr.name || "분류 없음");
		const b = div(r, "mst-trk-bar");
		const f = div(b, "mst-trk-fill");
		f.style.width = `${Math.round((tr.done / Math.max(1, tr.total)) * 100)}%`;
		f.style.background = trackColor(s, tr.name);
		span(r, "mst-trk-c", `${tr.done}/${tr.total}`);
		r.addEventListener("click", () => h.browseSources({ track: tr.name }));
	}
	if (!d.tracks.length) div(prog.body, "mst-dim", "소스를 추가하면 여기에 진행이 보여요.");

	const map = card(row1, "지식 체계", "", d.groups.length ? `묶음 ${d.groups.length}개` : "");
	btn(map.head, h, "network", "mst-pill is-xs", "마인드맵", "", () => h.openMindmap());
	iconBtn(map.head, h, "file-text", "지식 체계도 파일 열기", () => h.openMapFile(), "is-sm");
	if (d.groups.length) {
		const g = div(map.body, "mst-groups");
		for (const gr of d.groups) {
			const c = div(g, "mst-group");
			div(c, "mst-group-t", gr.title);
			div(c, "mst-group-n", gr.nodes ? `${gr.nodes}개 항목` : "");
			c.addEventListener("click", () => h.openMapView(gr.first));
		}
	} else {
		const e = div(map.body, "mst-dim");
		e.textContent = "아직 지식 체계도가 없어요. 소스를 「루미에게 정리 맡기기」로 정리하면, 정리한 소스들이 이야기의 큰 묶음으로 여기에 모여요.";
	}

	// ---- 소스 ---------------------------------------------------------------------------------
	const srcC = card(page, "소스", "mst-dwide", `${d.sources.length}개`);
	const tabs = div(srcC.head, "mst-dtabs");
	const state = { f: "all" as "all" | "todo" | "done" | "hl", q: "" };
	const list = div(srcC.body, "mst-slist");
	const draw = () => {
		list.replaceChildren();
		const q = state.q.trim().toLowerCase();
		const pick = d.sources.filter((x) => {
			if (state.f === "todo" && x.status === STATUS_DONE) return false;
			if (state.f === "done" && x.status !== STATUS_DONE) return false;
			if (state.f === "hl" && !x.hls) return false;
			return !q || `${x.name} ${x.sid} ${x.speakers} ${x.track}`.toLowerCase().includes(q);
		});
		if (!pick.length) div(list, "mst-dim", "조건에 맞는 소스가 없어요.");
		const tracks = [...new Set(pick.map((x) => x.track))];
		for (const tr of tracks) {
			const grp = pick.filter((x) => x.track === tr);
			const gh = div(list, "mst-sgh");
			const dot = span(gh, "mst-trk-dot");
			dot.style.background = trackColor(s, tr);
			span(gh, "mst-sgh-n", tr || "분류 없음");
			span(gh, "mst-sgh-c", `${grp.length}`);
			const grid = div(list, "mst-sgrid");
			for (const x of grp) {
				const c = div(grid, "mst-scard");
				c.style.setProperty("--tc", trackColor(s, x.track));
				const top = div(c, "mst-scard-top");
				badge(top, x.kind as never);
				if (x.sid) span(top, "mst-sid", x.sid);
				const st = statusOf(x);
				span(top, `mst-st ${st.cls}`, st.label);
				div(c, "mst-scard-t", x.name);
				if (x.speakers) div(c, "mst-scard-s", x.speakers.replace(/\s*\([^)]*\)/g, ""));
				const ft = div(c, "mst-scard-f");
				if (x.mins) span(ft, "", `${x.mins}분`);
				if (x.hls) span(ft, "mst-scard-hl", `형광펜 ${x.hls}`);
				if (x.sections) span(ft, "", `절 ${x.sections}`);
				c.addEventListener("click", () => h.openSource(x.path));
			}
		}
	};
	const mk = (id: typeof state.f, label: string) => {
		const b = node(tabs, "button", `mst-dtab${state.f === id ? " is-on" : ""}`, label);
		b.type = "button";
		b.addEventListener("click", () => {
			state.f = id;
			tabs.querySelectorAll(".mst-dtab").forEach((x) => x.classList.remove("is-on"));
			b.classList.add("is-on");
			draw();
		});
	};
	mk("all", "전체");
	mk("todo", "정리 전");
	mk("done", "정리됨");
	mk("hl", "형광펜 있음");
	const sin = node(srcC.head, "input", "mst-dsearch");
	sin.type = "text";
	sin.placeholder = "소스 찾기";
	sin.addEventListener("input", () => {
		state.q = sin.value;
		draw();
	});
	draw();

	// ---- 내 생각 + 최근 질문 ---------------------------------------------------------------------
	const row2 = div(page, "mst-drow is-2");
	const th = card(row2, "내 생각", "", d.thoughts.length ? `${d.thoughts.length}개` : "");
	btn(th.head, h, "plus", "mst-pill is-xs", "새 생각", "", () => h.newThought());
	if (d.thoughts.length) {
		for (const x of d.thoughts.slice(0, 8)) {
			const r = div(th.body, "mst-trow2");
			div(r, "mst-trow2-t", x.name);
			if (x.excerpt) div(r, "mst-trow2-s", x.excerpt);
			if (x.created) div(r, "mst-trow2-d", dateDot(x.created));
			r.addEventListener("click", () => h.openFile(x.path));
		}
	} else {
		div(th.body, "mst-dim", "공부하면서 든 생각을 내 말로 적는 곳이에요. 「새 생각」을 누르면 소스 링크가 달린 노트가 만들어지고, 나중에 다른 글과 이어 가며 키울 수 있어요. (AI가 쓰지 않아요)");
	}

	const rc = card(row2, "최근 질문과 형광펜", "", d.recent.length ? `${d.totals.hls}개 중 최근` : "");
	if (d.recent.length) {
		for (const x of d.recent.slice(0, 5)) {
			const r = div(rc.body, "mst-rrow");
			div(r, "mst-rrow-q", x.q ? `Q. ${x.q}` : x.text);
			div(r, "mst-rrow-t", `「${x.text.length > 70 ? `${x.text.slice(0, 70)}…` : x.text}」`);
			if (x.a) div(r, "mst-rrow-a", x.a.replace(/\[\[[^\]]*\|([^\]]*)\]\]/g, "$1").slice(0, 110));
			div(r, "mst-rrow-m", `${x.name} · ${dateDot(x.date)}`);
			r.addEventListener("click", () => h.openSource(x.src, "notes"));
		}
	} else {
		div(rc.body, "mst-dim", "정리본이나 원문에서 글을 드래그해 묻고 형광펜을 남기면, 최근 것이 여기에 모여요.");
	}

	// ---- 연결 ---------------------------------------------------------------------------------
	const lk = card(page, "다른 글과 연결", "mst-dwide", d.links.length ? `${d.links.length}개` : "");
	btn(lk.head, h, "link", "mst-pill is-xs", "글 연결하기", "", () => h.linkNote());
	if (d.links.length) {
		const g = div(lk.body, "mst-lgrid");
		for (const x of d.links) {
			const r = div(g, "mst-lrow");
			div(r, "mst-lrow-t", x.target);
			if (x.reason) div(r, "mst-lrow-s", x.reason);
			iconBtn(r, h, "x", "연결 끊기", (e) => {
				e.stopPropagation();
				h.unlinkNote(x.target);
			}, "is-sm mst-lrow-x");
			r.addEventListener("click", () => h.openFile(x.target));
		}
	} else {
		div(lk.body, "mst-dim", "이 공부를 프로젝트, 데일리 로그, 지식 저장소의 글과 이어 두는 곳이에요. 「글 연결하기」로 볼트의 글을 골라 왜 이어지는지 한 줄을 남기면 허브 노트에 기록돼요.");
	}
	el.scrollTop = keepTop;
}

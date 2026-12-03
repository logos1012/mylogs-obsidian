/**
 * 소스 모아 보기: 소스가 많아도 쓸 수 있게 크게 띄우는 목록. 찾기, 트랙 · 상태로 거르기, 체크해서 질문 범위로 쓰기,
 * 눌러서 열기. DOM만(Obsidian에 의존하지 않는다).
 */

import { STATUS_CHECK, STATUS_DONE, sourcesIn, type TreeSource } from "./model.ts";
import { openModal } from "./dialogs.ts";
import { type UiState, badge, checkbox, div, node, span } from "./render.ts";

export interface BrowserOptions {
	s: UiState;
	filter?: { track?: string; status?: string };
	onOpen(path: string): void;
	onApply(paths: Set<string>): void;
}

const trackOf = (s: UiState, x: TreeSource) => {
	const base = (s.nb?.tree.path ?? "") + "/";
	const rel = x.path.startsWith(base) ? x.path.slice(base.length).split("/") : [];
	return rel.length > 1 ? rel[0] : "";
};

const statusKey = (x: TreeSource) => (x.status === STATUS_DONE ? "done" : x.status === STATUS_CHECK ? "check" : "todo");
const statusLabel: Record<string, string> = { done: "정리됨", todo: "정리 전", check: "확인 필요" };

export function openSourceBrowser(o: BrowserOptions): void {
	const s = o.s;
	if (!s.nb) return;
	const all = sourcesIn(s.nb.tree);
	const info = new Map((s.dash?.sources ?? []).map((x) => [x.path, x]));
	const sel = new Set(s.checked);
	const f: { q: string; track: string | null; status: string } = { q: "", track: o.filter?.track ?? null, status: o.filter?.status ?? "" };
	const tracks = [...new Set(all.map((x) => trackOf(s, x)))];
	let count!: HTMLElement;
	let list!: HTMLElement;
	let chips!: HTMLElement;
	let search!: HTMLInputElement;

	const visible = () =>
		all.filter((x) => {
			if (f.track !== null && trackOf(s, x) !== f.track) return false;
			if (f.status && statusKey(x) !== f.status) return false;
			const q = f.q.trim().toLowerCase();
			if (!q) return true;
			const i = info.get(x.path);
			return `${x.name} ${i?.sid ?? ""} ${i?.speakers ?? ""} ${trackOf(s, x)}`.toLowerCase().includes(q);
		});

	const drawCount = () => {
		count.textContent = `${sel.size}개 선택 · 보이는 ${visible().length}개 / 전체 ${all.length}개`;
	};

	const drawChips = () => {
		chips.replaceChildren();
		const row = (label: string, items: { id: string | null; label: string; n: number }[], key: "track" | "status") => {
			const r = div(chips, "mst-bchips");
			span(r, "mst-bchips-l", label);
			for (const it of items) {
				const on = key === "track" ? f.track === it.id : f.status === it.id;
				const b = node(r, "button", "mst-bchip" + (on ? " is-on" : ""), it.label);
				b.type = "button";
				node(b, "i", "", String(it.n));
				b.addEventListener("click", () => {
					if (key === "track") f.track = it.id === null || f.track === it.id ? null : it.id;
					else f.status = f.status === it.id ? "" : String(it.id);
					drawChips();
					drawList();
				});
			}
		};
		row("트랙", [{ id: null, label: "전체", n: all.length }, ...tracks.filter((t) => t).map((t) => ({ id: t, label: t, n: all.filter((x) => trackOf(s, x) === t).length }))], "track");
		row("상태", ["todo", "done", "check"].filter((k) => all.some((x) => statusKey(x) === k)).map((k) => ({ id: k, label: statusLabel[k], n: all.filter((x) => statusKey(x) === k).length })), "status");
	};

	const drawList = () => {
		list.replaceChildren();
		const vis = visible();
		if (!vis.length) div(list, "mst-dim", "조건에 맞는 소스가 없어요.");
		for (const tr of [...new Set(vis.map((x) => trackOf(s, x)))]) {
			const grp = vis.filter((x) => trackOf(s, x) === tr);
			const gh = div(list, "mst-bgh");
			const n = grp.filter((x) => sel.has(x.path)).length;
			checkbox(gh, n === 0 ? "none" : n === grp.length ? "all" : "some", () => {
				const on = n !== grp.length;
				for (const x of grp) on ? sel.add(x.path) : sel.delete(x.path);
				drawList();
			});
			span(gh, "", `${tr || "분류 없음"} · ${grp.length}`);
			for (const x of grp) {
				const i = info.get(x.path);
				const r = div(list, "mst-brow");
				checkbox(r, sel.has(x.path) ? "all" : "none", () => {
					sel.has(x.path) ? sel.delete(x.path) : sel.add(x.path);
					drawList();
				});
				badge(r, x.kind);
				const t = div(r, "mst-brow-t");
				div(t, "mst-brow-n", x.name);
				const sub = [i?.sid, i?.speakers?.replace(/\s*\([^)]*\)/g, "")].filter(Boolean).join(" · ");
				if (sub) div(t, "mst-brow-s", sub);
				span(r, "mst-brow-m", i?.mins ? `${i.mins}분` : "");
				span(r, "mst-brow-m", i?.hls ? `형광펜 ${i.hls}` : "");
				span(r, "mst-st " + (x.status === STATUS_DONE ? "is-done" : x.status === STATUS_CHECK ? "is-check" : ""), statusLabel[statusKey(x)]);
				r.addEventListener("click", () => {
					h.close();
					o.onOpen(x.path);
				});
			}
		}
		drawCount();
	};

	const h = openModal({
		title: "소스 모아 보기",
		wide: true,
		body: (el) => {
			const box = div(el, "mst-bfilters");
			const sr = div(box, "mst-bsearch");
			search = node(sr, "input");
			search.type = "text";
			search.placeholder = "제목 · 세션 번호 · 발표자로 찾기";
			search.addEventListener("input", () => {
				f.q = search.value;
				drawList();
			});
			chips = div(box, "");
			list = div(el, "mst-blist");
			drawChips();
			drawList();
			setTimeout(() => search.focus(), 30);
		},
		left: (el) => {
			count = span(el, "mst-bfoot-n", "");
			drawCount();
		},
		actions: [
			{ label: "보이는 것 모두 선택", run: () => {
				for (const x of visible()) sel.add(x.path);
				drawList();
				return false;
			} },
			{ label: "선택 해제", run: () => {
				sel.clear();
				drawList();
				return false;
			} },
			{ label: "질문 범위로 적용", primary: true, run: () => void o.onApply(sel) },
		],
	});
}

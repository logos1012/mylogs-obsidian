/**
 * Study 스튜디오 화면 (DOM만): 오른쪽 「스튜디오」 탭과 그 도구들.
 *   마인드맵(지식 체계도를 선으로 잇는 그림) · 플래시카드 · 퀴즈 · 브리핑
 */

import { type MapNode } from "./model.ts";
import { type Card, KIND_LABEL, type QuizItem, type StudioItem, type StudioKind, type Ref, layoutMindmap, mindmapSource } from "./studio.ts";
import { TRACK_COLORS } from "./dash-render.ts";
import { openModal } from "./dialogs.ts";
import { type Handlers, type UiState, btn, div, iconBtn, node, span } from "./render.ts";

const KIND_ICON: Record<StudioKind, string> = { cards: "layers", quiz: "help-circle", brief: "file-text" };
const dateDot = (d: string) => d.replace(/-/g, ". ");

// ---------------------------------------------------------------------------------------------
// the 스튜디오 tab
// ---------------------------------------------------------------------------------------------

export function renderStudio(body: HTMLElement, s: UiState, h: Handlers): void {
	const doc = s.doc;
	const target = s.scope === "this" ? (doc ? `「${doc.note.title || doc.name}」` : "소스를 열어 주세요") : `체크한 소스 ${s.checked.size}개`;
	const tools = div(body, "mst-stools");
	const tile = (icon: string, title: string, desc: string, action: string, on: () => void, busy = false, disabled = false) => {
		const t = div(tools, "mst-stile" + (busy ? " is-busy" : ""));
		h.icon(div(t, "mst-stile-ic"), icon);
		div(t, "mst-stile-t", title);
		div(t, "mst-stile-d", desc);
		const b = btn(t, h, "", "mst-pill is-xs", busy ? "만드는 중…" : action, "", on);
		b.disabled = busy || disabled;
	};
	tile("network", "마인드맵", "지식 체계도를 선으로 잇는 그림. 노드를 누르면 그 자리로 가요.", "열기", () => h.openMindmap());
	tile("clipboard-list", "브리핑", "한두 쪽으로 정리한 핵심 · 흐름 · 용어 · 자주 묻는 질문.", "만들기", () => h.studioMake("brief"), s.studioBusy.has("brief"), !s.canChat);
	tile("layers", "플래시카드", "주장 · 숫자 · 용어를 앞뒤로 외우는 카드. 근거 번호가 달려요.", "만들기", () => h.studioMake("cards"), s.studioBusy.has("cards"), !s.canChat);
	tile("help-circle", "퀴즈", "보기 4개 문제. 풀고 나면 해설과 원문 근거가 나와요.", "만들기", () => h.studioMake("quiz"), s.studioBusy.has("quiz"), !s.canChat);
	div(body, "mst-sdim", s.canChat ? `만들기 대상: ${target}. 원문을 읽고 만들어서 한 편에 몇 분 걸려요. 만드는 동안 다른 일을 해도 돼요.` : "만들기는 데스크톱의 루미, 또는 설정의 Claude API 키로 돼요. 마인드맵과 만든 자료 보기는 어디서나 돼요.");

	const hd = div(body, "mst-shd");
	span(hd, "", "만든 자료");
	span(hd, "mst-shd-c", s.studio.length ? String(s.studio.length) : "");
	if (!s.studio.length) {
		div(body, "mst-sdim", "아직 없어요. 위에서 만들면 여기에 모여요. 파일은 노트북의 03 스튜디오/에 있어요.");
		return;
	}
	for (const x of s.studio) {
		const r = div(body, "mst-sitem");
		const ic = div(r, "mst-sitem-ic is-" + x.kind);
		h.icon(ic, KIND_ICON[x.kind]);
		const m = div(r, "mst-sitem-m");
		div(m, "mst-sitem-t", x.title);
		div(m, "mst-sitem-s", `${KIND_LABEL[x.kind]}${x.kind === "brief" ? "" : ` ${x.count}${x.kind === "cards" ? "장" : "문제"}`} · ${dateDot(x.created)}`);
		iconBtn(r, h, "trash-2", "삭제", (e) => {
			e.stopPropagation();
			h.studioDelete(x);
		}, "is-sm mst-sitem-x");
		r.addEventListener("click", () => h.studioOpen(x));
	}
}

// ---------------------------------------------------------------------------------------------
// 마인드맵
// ---------------------------------------------------------------------------------------------

export function openMindmap(s: UiState, h: Handlers): void {
	const nb = s.nb;
	if (!nb) return;
	const doc = s.doc;
	let scope: "map" | "doc" = nb.map.nodes.length || !doc ? "map" : "doc";
	let zoom = 1;
	const collapsed = new Set<string>();
	let canvas!: HTMLElement;
	let stage!: HTMLElement;
	let sizer!: HTMLElement;
	let info!: HTMLElement;
	const modal = openModal({
		title: "마인드맵",
		wide: true,
		body: (el) => {
			const bar = div(el, "mst-mmbar");
			const seg = div(bar, "mst-dtabs");
			const mk = (id: "map" | "doc", label: string) => {
				const b = node(seg, "button", "mst-dtab" + (scope === id ? " is-on" : ""), label);
				b.type = "button";
				b.addEventListener("click", () => {
					scope = id;
					collapsed.clear();
					seg.querySelectorAll(".mst-dtab").forEach((x) => x.classList.remove("is-on"));
					b.classList.add("is-on");
					draw();
				});
			};
			mk("map", "지식 체계");
			if (doc) mk("doc", "이 소스의 목차");
			div(bar, "mst-grow");
			const z = (d: number) => {
				zoom = Math.max(0.4, Math.min(1.8, Math.round((zoom + d) * 10) / 10));
				apply();
			};
			btn(bar, h, "", "mst-pill is-xs", "모두 펼치기", "", () => {
				collapsed.clear();
				draw();
			});
			btn(bar, h, "", "mst-pill is-xs", "묶음만 보기", "", () => {
				collapsed.clear();
				const src = mindmapSource(nb.map, doc ? { title: doc.note.title, name: doc.name, sections: doc.note.sections } : null, scope, nb.info.title);
				src.nodes.forEach((n, i) => n.children.length && collapsed.add(String(i)));
				draw();
			});
			btn(bar, h, "", "mst-pill is-xs", "화면에 맞춤", "", () => {
				const w = Number(stage.dataset.w ?? 1);
				const hh = Number(stage.dataset.h ?? 1);
				zoom = Math.max(0.4, Math.min(1.4, Math.floor(Math.min(canvas.clientWidth / w, canvas.clientHeight / hh) * 10) / 10));
				apply();
			});
			btn(bar, h, "", "mst-pill is-xs", "−", "축소", () => z(-0.1));
			btn(bar, h, "", "mst-pill is-xs", "+", "확대", () => z(0.1));
			canvas = div(el, "mst-mmcanvas");
			sizer = div(canvas, "mst-mmsizer");
			stage = div(sizer, "mst-mmstage");
			info = div(el, "mst-sdim");
			draw();
		},
		actions: [{ label: "지식 체계도 파일 열기", run: () => void h.openMapFile() }, { label: "닫기" }],
	});
	function apply(): void {
		const w = Number(stage.dataset.w ?? 0);
		const hh = Number(stage.dataset.h ?? 0);
		stage.style.width = w + "px";
		stage.style.height = hh + "px";
		stage.style.transform = "scale(" + zoom + ")";
		sizer.style.width = Math.round(w * zoom) + "px";
		sizer.style.height = Math.round(hh * zoom) + "px";
	}
	function draw(): void {
		const src = mindmapSource(nb!.map, doc ? { title: doc.note.title, name: doc.name, sections: doc.note.sections } : null, scope, nb!.info.title);
		stage.replaceChildren();
		if (!src.nodes.length) {
			info.textContent = "그릴 내용이 아직 없어요. 소스를 「루미에게 정리 맡기기」로 정리하면 지식 체계도가 만들어지고, 그 구조가 여기에 그려져요.";
			return;
		}
		const L = layoutMindmap(src.title, src.nodes, collapsed);
		const pad = 18;
		const W = L.width + pad * 2;
		const H = L.height + 40 + pad * 2;
		stage.dataset.w = String(W);
		stage.dataset.h = String(H);
		const svgNS = "http://www.w3.org/2000/svg";
		const svg = document.createElementNS(svgNS, "svg");
		svg.setAttribute("width", String(W));
		svg.setAttribute("height", String(H));
		svg.classList.add("mst-mmsvg");
		stage.appendChild(svg);
		const color = (b: number) => (b < 0 ? "var(--st-acc)" : TRACK_COLORS[b % TRACK_COLORS.length]);
		for (const [p, c] of L.edges) {
			const x1 = p.x + p.w + pad;
			const y1 = p.y + p.h / 2 + pad;
			const x2 = c.x + pad;
			const y2 = c.y + c.h / 2 + pad;
			const mx = (x1 + x2) / 2;
			const path = document.createElementNS(svgNS, "path");
			path.setAttribute("d", `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
			path.setAttribute("stroke", color(c.branch));
			path.setAttribute("fill", "none");
			path.setAttribute("stroke-width", c.depth === 1 ? "2.4" : "1.6");
			path.setAttribute("opacity", ".75");
			svg.appendChild(path);
		}
		for (const n of L.nodes) {
			const e = div(stage, `mst-mmn d${Math.min(n.depth, 3)}${n.src ? " is-link" : ""}`);
			e.style.left = `${n.x + pad}px`;
			e.style.top = `${n.y + pad}px`;
			e.style.width = `${n.w}px`;
			e.style.height = `${n.h}px`;
			e.style.setProperty("--mc", color(n.branch));
			span(e, "mst-mmn-t", n.title).title = n.title;
			if (n.hasKids && n.depth > 0) {
				const k = span(e, "mst-mmn-k", n.collapsed ? "+" : "−");
				k.title = n.collapsed ? "펼치기" : "접기";
				k.addEventListener("click", (ev) => {
					ev.stopPropagation();
					if (collapsed.has(n.id)) collapsed.delete(n.id);
					else collapsed.add(n.id);
					draw();
				});
			}
			if (n.src || n.anchor) {
				e.addEventListener("click", () => {
					modal.close();
					h.tocOpen({ title: n.title, src: n.src, anchor: n.anchor, children: [] } as MapNode);
				});
			}
		}
		apply();
		info.textContent = scope === "map" ? "묶음의 −를 눌러 접고 펼쳐요. 소스에 연결된 노드(밑줄)를 누르면 그 자리로 가요." : "이 소스의 절 목차예요. 누르면 그 절로 가요.";
	}
}

// ---------------------------------------------------------------------------------------------
// 플래시카드
// ---------------------------------------------------------------------------------------------

function refChips(parent: HTMLElement, refs: Ref[], h: Handlers, close: () => void): void {
	if (!refs.length) return;
	const box = div(parent, "mst-chips");
	for (const r of refs) {
		const c = node(box, "button", "mst-chip", r.label);
		c.type = "button";
		c.addEventListener("click", (e) => {
			e.stopPropagation();
			close();
			h.citeClick(r.note, r.id);
		});
	}
}

export function openCards(item: StudioItem, cards: Card[], h: Handlers): void {
	if (!cards.length) return void openModal({ title: item.title, small: true, body: (el) => void div(el, "mst-sdim", "카드를 읽지 못했어요. 파일 형식을 확인해 주세요."), actions: [{ label: "닫기" }] });
	let order = cards.map((_, i) => i);
	let at = 0;
	let flipped = false;
	let stage!: HTMLElement;
	let count!: HTMLElement;
	const modal = openModal({
		title: `플래시카드 · ${item.title}`,
		body: (el) => {
			stage = div(el, "mst-fc");
			draw();
		},
		left: (el) => {
			count = span(el, "mst-bfoot-n", "");
		},
		actions: [
			{ label: "섞기", run: () => {
				order = order.map((v) => [Math.random(), v] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
				at = 0;
				flipped = false;
				draw();
				return false;
			} },
			{ label: "이전", run: () => {
				at = (at - 1 + order.length) % order.length;
				flipped = false;
				draw();
				return false;
			} },
			{ label: "뒤집기", run: () => {
				flipped = !flipped;
				draw();
				return false;
			} },
			{ label: "다음", primary: true, run: () => {
				at = (at + 1) % order.length;
				flipped = false;
				draw();
				return false;
			} },
		],
	});
	function draw(): void {
		const c = cards[order[at]];
		stage.replaceChildren();
		const face = div(stage, "mst-fc-face" + (flipped ? " is-back" : ""));
		div(face, "mst-fc-side", flipped ? "답" : "질문");
		div(face, "mst-fc-text", flipped ? c.a : c.q);
		if (flipped) refChips(face, c.refs, h, () => modal.close());
		else div(face, "mst-fc-hint", "눌러서 뒤집기");
		face.addEventListener("click", () => {
			flipped = !flipped;
			draw();
		});
		count.textContent = `${at + 1} / ${order.length}`;
	}
}

// ---------------------------------------------------------------------------------------------
// 퀴즈
// ---------------------------------------------------------------------------------------------

export function openQuiz(item: StudioItem, items: QuizItem[], h: Handlers): void {
	if (!items.length) return void openModal({ title: item.title, small: true, body: (el) => void div(el, "mst-sdim", "문제를 읽지 못했어요. 파일 형식을 확인해 주세요."), actions: [{ label: "닫기" }] });
	let at = 0;
	let picked: number | null = null;
	let right = 0;
	let body!: HTMLElement;
	let count!: HTMLElement;
	const modal = openModal({
		title: `퀴즈 · ${item.title}`,
		body: (el) => {
			body = div(el, "mst-qz");
			draw();
		},
		left: (el) => {
			count = span(el, "mst-bfoot-n", "");
		},
		actions: [
			{ label: "처음부터", run: () => {
				at = 0;
				picked = null;
				right = 0;
				draw();
				return false;
			} },
			{ label: "다음 문제", primary: true, run: () => {
				if (picked === null && at < items.length) return false;
				at++;
				picked = null;
				draw();
				return false;
			} },
		],
	});
	function draw(): void {
		body.replaceChildren();
		if (at >= items.length) {
			div(body, "mst-qz-done", `${items.length}문제 중 ${right}개 맞혔어요`);
			div(body, "mst-sdim", right === items.length ? "전부 맞혔어요." : "틀린 문제의 해설과 원문 근거를 다시 보고 싶으면 「처음부터」로 다시 풀어 보세요.");
			count.textContent = "";
			return;
		}
		const q = items[at];
		div(body, "mst-qz-q", `${at + 1}. ${q.q}`);
		q.options.forEach((o, i) => {
			const st = picked === null ? "" : i === q.answer ? " is-right" : i === picked ? " is-wrong" : " is-dim";
			const r = div(body, "mst-qz-o" + st);
			span(r, "mst-qz-n", String.fromCharCode(65 + i));
			span(r, "", o);
			r.addEventListener("click", () => {
				if (picked !== null) return;
				picked = i;
				if (i === q.answer) right++;
				draw();
			});
		});
		if (picked !== null) {
			const w = div(body, "mst-qz-why");
			div(w, "", (picked === q.answer ? "정답이에요. " : `정답은 ${String.fromCharCode(65 + q.answer)}예요. `) + q.why);
			refChips(w, q.refs, h, () => modal.close());
		}
		count.textContent = `${at + 1} / ${items.length} · 맞힌 개수 ${right}`;
	}
}

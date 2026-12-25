/** 「생각 노트」 on the phone: shows the file as it is changed, by whoever changes it. */

import type { State } from "../shared/api.ts";
import { follow, type Node, sayCounts } from "../shared/diff.ts";
import { bodyOf, isEmpty, type Note, NO_TITLE, readNote, type View } from "../shared/outline.ts";
import { el } from "./dom.ts";
import { HomeView } from "./home-view.ts";
import { MapView } from "./map-view.ts";
import { OutlineView } from "./outline-view.ts";
import { PictureView } from "./picture-view.ts";

const DEAD_MS = 20_000;
const app = document.body;
let state: State | null = null;
/** The last text that had something in it: shown when the file is gone or empty for a while. */
let nodes: Node[] = [];
let note: Note = readNote("");
let view: View = "구조";
/** 「이미지」 is looked at. Only this phone knows: the file keeps its own view. */
let drawn = false;
let ids = 0;
/** A kept note that is looked at; the running one goes on underneath. */
let kept: { name: string; text: string } | null = null;
/** The first screen is shown. Where we are stands in the address, so that going back works as everywhere. */
let atHome = true;
const folded = new Set<number>();

const status = el("span", "nl-status", "여는 중", { role: "status" });
const title = el("h1", "nl-title");
const seg = el("div", "nl-seg", "", { role: "tablist" });
const tabs = (["구조", "마인드맵", "이미지"] as const).map((v) => {
	const b = el("button", "", v, { role: "tab" });
	b.addEventListener("click", () => void (v === "이미지" ? toPicture() : turn(v)));
	seg.append(b);
	return b;
});
const icon = (label: string, path: string, go: () => void) => {
	const b = el("button", "nl-ic", "", { "aria-label": label });
	b.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
	b.addEventListener("click", go);
	return b;
};
const undo = icon("되돌리기", "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11", () => void back());
const house = icon("홈", "M4 11.5 12 4l8 7.5M6.5 9.5V20h11V9.5M10 20v-5.5h4V20", () => goTo(""));
const more = icon("더 보기", "M5 12h.01M12 12h.01M19 12h.01", () => openMenu());
const fit = el("button", "nl-fit", "맞추기");
const said = el("div", "nl-toast", "", { role: "status" });
const old = el("div", "nl-old");
const empty = el("div", "nl-empty");
const stage = el("main", "nl-stage");
const outline = new OutlineView(folded);
const map = new MapView(folded, () => (fit.hidden = view !== "마인드맵" || !map.moved));
const picture = new PictureView((how) => void post("/api/picture", kept ? { name: kept.name, how } : { base: state?.rev ?? "", how }).catch(failed).then(() => picture.refresh()));
const home = new HomeView((name) => goTo(name ? `#${encodeURIComponent(name)}` : "#now"), () => void fresh());
fit.hidden = true;
fit.addEventListener("click", () => map.fit(true));

const top = el("header", "nl-top");
const row1 = el("div", "nl-row");
const row2 = el("div", "nl-row");
row1.append(house, title, status);
row2.append(seg, undo, more);
top.append(row1, row2, old);
stage.append(home.el, outline.el, map.el, picture.el, empty, outline.chip, fit, said);
app.replaceChildren(top, stage);

// ───────────────────────── 보여 주기 ─────────────────────────

let quiet = 0;
function toast(text: string, act?: { label: string; go: () => void }): void {
	said.replaceChildren(el("span", "", text));
	if (act) {
		const b = el("button", "", act.label);
		b.addEventListener("click", () => {
			said.classList.remove("is-on");
			act.go();
		});
		said.append(b);
	}
	said.classList.add("is-on");
	clearTimeout(quiet);
	quiet = window.setTimeout(() => said.classList.remove("is-on"), act ? 7000 : 3200);
}

function take(next: State): void {
	if (state && next.at < state.at) return;
	const first = !state;
	const same = state?.rev === next.rev;
	state = next;
	undo.disabled = !next.canUndo;
	if (!same || first) document.dispatchEvent(new Event("nl-text"));
	if (atHome && !same) void home.refresh();
	if (kept) return;
	if (same && !first) return;
	// a block at the top and nothing after it: still being written
	const gone = !bodyOf(next.text ?? "");
	banner(gone && nodes.length ? "파일이 비어 있어요. 마지막 모습을 보여 드려요. 되돌리기를 누르면 돌아와요." : "");
	if (gone && !first) return;
	if (atHome) return draw(next.text ?? "", false);
	draw(next.text ?? "", !first);
}
function banner(text: string, act?: { label: string; go: () => void }[]): void {
	old.replaceChildren();
	old.hidden = !text;
	if (!text) return;
	old.append(el("span", "", text));
	for (const a of act ?? []) {
		const b = el("button", "", a.label);
		b.addEventListener("click", a.go);
		old.append(b);
	}
}
function draw(text: string, glow: boolean): void {
	const next = readNote(text);
	// another note altogether: nothing of the old one is "changed"
	const other = glow && next.title !== note.title && !next.items.some((i) => nodes.some((n) => n.text === i.text));
	const r = follow(other ? [] : nodes, next.items, () => ++ids);
	const renamed = glow && next.title !== note.title;
	const turned = next.view !== view;
	nodes = r.nodes;
	note = next;
	title.textContent = next.title;
	if (renamed) {
		title.classList.remove("is-new");
		void title.offsetWidth;
		title.classList.add("is-new");
	}
	// someone asked for the other view: that is what is shown
	if (turned && glow) drawn = false;
	view = next.view;
	const light = glow && !other;
	show(light);
	const c = light ? sayCounts(r.counts) : "";
	if (c) toast(c);
	else if (turned && glow) toast(view === "마인드맵" ? "마인드맵으로 보여요" : "구조로 보여요");
}
function show(glow: boolean): void {
	home.el.hidden = !atHome;
	row2.hidden = house.hidden = atHome;
	undo.hidden = more.hidden = !!kept;
	title.textContent = atHome ? "생각 노트" : note.title;
	if (atHome) {
		old.hidden = true;
		said.classList.remove("is-on");
		for (const x of [outline.el, map.el, picture.el, empty, outline.chip, fit]) x.hidden = true;
		return;
	}
	tabs.forEach((b) => b.setAttribute("aria-selected", String(b.textContent === (drawn ? "이미지" : view))));
	const blank = !note.items.length && !note.said.length;
	empty.hidden = !blank;
	if (blank) empty.replaceChildren(el("p", "", "말을 시작하면 여기에 정리돼요."), el("small", "", "Duet에게 「생각 노트 시작하자」라고 말해 보세요."));
	const isPic = drawn && !blank;
	const isMap = view === "마인드맵" && !blank && !isPic;
	picture.el.hidden = !isPic;
	outline.el.hidden = isMap || blank || isPic;
	map.el.hidden = !isMap;
	outline.chip.hidden = true;
	if (isPic) void picture.refresh(kept?.name ?? "");
	else if (isMap) map.show(note.title === NO_TITLE ? "생각" : note.title, nodes, glow);
	else outline.show(nodes, note.said, glow);
	fit.hidden = !isMap || !map.moved;
}

// boxes are as large as their words: measure again once the handwriting is in
void document.fonts?.load('20px "nl-pen"', "가a").then(() => show(false), () => undefined);

// ───────────────────────── 잇기 ─────────────────────────

let line: EventSource | null = null;
let heard = 0;
let tries = 0;
let retry = 0;
function say(on: boolean): void {
	status.textContent = on ? "연결됨" : "다시 연결 중";
	status.classList.toggle("is-off", !on);
}
function connect(): void {
	clearTimeout(retry);
	line?.close();
	heard = Date.now();
	const es = new EventSource("/api/events");
	line = es;
	const alive = () => {
		heard = Date.now();
		tries = 0;
		say(true);
	};
	es.addEventListener("state", (e) => {
		alive();
		take(JSON.parse((e as MessageEvent<string>).data) as State);
	});
	es.addEventListener("beat", alive);
	es.addEventListener("picture", () => void (drawn && picture.refresh()));
	es.addEventListener("error", () => {
		if (line !== es) return;
		es.close();
		line = null;
		say(false);
		clearTimeout(retry);
		retry = window.setTimeout(connect, Math.min(8000, 400 * 2 ** tries++));
	});
}
setInterval(() => {
	if (document.visibilityState === "visible" && Date.now() - heard > DEAD_MS) {
		say(false);
		connect();
	}
}, 3000);
// iOS stops a page in the back without closing its line: open a new one when it is looked at again
const wake = () => {
	if (document.visibilityState !== "visible") return;
	tries = 0;
	connect();
	void stayOn();
};
document.addEventListener("visibilitychange", wake);
addEventListener("pageshow", (e) => e.persisted && wake());
addEventListener("online", wake);

let lock: { released: boolean } | null = null;
async function stayOn(): Promise<void> {
	try {
		if (lock && !lock.released) return;
		lock = (await (navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<{ released: boolean }> } }).wakeLock?.request("screen")) ?? null;
	} catch {
		// low battery: the screen goes dark as always
	}
}
addEventListener("pointerdown", () => void stayOn(), { passive: true });

class Conflict extends Error {}
async function post<T extends object = object>(path: string, body: object): Promise<State & T> {
	const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	if (r.status === 409) throw new Conflict();
	if (!r.ok) throw new Error(String(r.status));
	return (await r.json()) as State & T;
}
const failed = (e: unknown) => toast(e instanceof Conflict ? "그 사이 글이 바뀌었어요. 다시 해 주세요." : "맥 미니에 닿지 않아요. 잠시 뒤 다시 해 주세요.");

// ───────────────────────── 하기 ─────────────────────────

function toPicture(): void {
	drawn = true;
	show(false);
}
async function fresh(): Promise<void> {
	try {
		const r = await post<{ kept: string }>("/api/new", { title: "" });
		take(r);
		goTo("#now");
		toast(r.kept ? "앞 노트를 보관하고 새로 시작했어요" : "새로 시작했어요");
	} catch (e) {
		failed(e);
	}
}
async function turn(v: View): Promise<void> {
	const was = drawn;
	drawn = false;
	if (v === view) return was ? show(false) : undefined;
	view = v;
	show(false);
	if (kept) return;
	try {
		take(await post("/api/view", { view: v }));
	} catch (e) {
		failed(e);
	}
}
async function back(): Promise<void> {
	if (!state) return;
	if (kept) leave();
	try {
		take(await post("/api/undo", { base: state.rev }));
		toast("되돌렸어요", { label: "취소", go: () => void post("/api/redo", {}).then(take, failed) });
	} catch (e) {
		failed(e);
	}
}

function sheet(name: string): { box: HTMLElement; close: () => void } {
	const veil = el("div", "nl-veil");
	const box = el("div", "nl-sheet", "", { role: "dialog", "aria-label": name });
	const close = () => veil.remove();
	veil.addEventListener("click", (e) => e.target === veil && close());
	box.append(el("h2", "", name));
	veil.append(box);
	app.append(veil);
	return { box, close };
}
function openMenu(): void {
	const s = sheet("지금 노트");
	const add = (label: string, hint: string, go: () => void) => {
		const b = el("button", "nl-do");
		b.append(el("b", "", label), el("small", "", hint));
		b.addEventListener("click", () => {
			s.close();
			go();
		});
		s.box.append(b);
	};
	add("보관", "지금 모습을 목록에 한 장 남겨요", async () => {
		try {
			await post("/api/keep", {});
			toast("보관했어요");
		} catch {
			toast(isEmpty(state?.text ?? null) ? "보관할 내용이 없어요" : "보관하지 못했어요");
		}
	});
	add("새 노트", "지금 노트는 보관하고 빈 노트로 시작해요", () => void fresh());
	add("md 고치기", "글을 직접 고쳐요", edit);
}

function look(name: string, text: string): void {
	kept = { name, text };
	nodes = [];
	draw(text, false);
	banner("지난 노트예요. 보기만 할 수 있어요.", [
		{
			label: "이어서 쓰기",
			go: () =>
				void post("/api/open", { name }).then((r) => {
					take(r);
					goTo("#now");
					toast("이 노트로 이어서 써요");
				}, failed),
		},
	]);
}
function leave(): void {
	kept = null;
	nodes = [];
	banner("");
	draw(state?.text ?? "", false);
}

const DRAFT = "nl-draft";
function edit(): void {
	if (kept) leave();
	const page = el("div", "nl-edit");
	const bar = el("div", "nl-row");
	const cancel = el("button", "nl-plain", "닫기");
	const save = el("button", "nl-save", "저장");
	const area = el("textarea", "", "", { spellcheck: "false", autocapitalize: "off", "aria-label": "md 고치기" });
	const warn = el("div", "nl-old");
	let base = state?.rev ?? "";
	let was = state?.text ?? "";
	warn.hidden = true;
	area.value = was;
	const draft = localStorage.getItem(DRAFT);
	bar.append(cancel, el("b", "", "md 고치기"), save);
	page.append(bar, warn, area);
	app.append(page);

	const tell = (text: string, acts: { label: string; go: () => void }[]) => {
		warn.hidden = false;
		warn.replaceChildren(el("span", "", text));
		for (const a of acts) {
			const b = el("button", "", a.label);
			b.addEventListener("click", a.go);
			warn.append(b);
		}
	};
	const fresh = () => {
		base = state?.rev ?? "";
		was = state?.text ?? "";
		area.value = was;
		warn.hidden = true;
		localStorage.removeItem(DRAFT);
	};
	const clash = () =>
		tell("그 사이 노트가 바뀌었어요. 덮어쓰지 않았어요.", [
			{
				label: "바뀐 글 불러오기 (내 글은 보관에)",
				go: () => void post("/api/keep", { text: area.value }).then(fresh, failed),
			},
		]);
	const changed = () => {
		if (state?.rev === base) return;
		if (area.value === was) fresh();
		else clash();
	};
	const size = () => {
		const v = window.visualViewport;
		page.style.height = v ? `${v.height}px` : "";
		page.style.top = v ? `${v.offsetTop}px` : "";
	};
	const close = () => {
		document.removeEventListener("nl-text", changed);
		window.visualViewport?.removeEventListener("resize", size);
		window.visualViewport?.removeEventListener("scroll", size);
		page.remove();
	};
	document.addEventListener("nl-text", changed);
	window.visualViewport?.addEventListener("resize", size);
	window.visualViewport?.addEventListener("scroll", size);
	size();
	if (draft && draft !== was) tell("저장하지 않은 글이 남아 있어요.", [
		{ label: "이어서 고치기", go: () => ((area.value = draft), (warn.hidden = true)) },
		{ label: "버리기", go: () => (localStorage.removeItem(DRAFT), (warn.hidden = true)) },
	]);
	area.addEventListener("input", () => localStorage.setItem(DRAFT, area.value));
	cancel.addEventListener("click", close);
	save.addEventListener("click", async () => {
		if (area.value === was) return close();
		if (!area.value.trim()) return toast("빈 글은 저장하지 않아요. 새로 시작하려면 「새 노트」를 누르세요.");
		save.disabled = true;
		try {
			const r = await post("/api/write", { text: area.value, base });
			localStorage.removeItem(DRAFT);
			close();
			take(r);
		} catch (e) {
			if (e instanceof Conflict) clash();
			else failed(e);
		} finally {
			save.disabled = false;
		}
	});
}

// ───────────────────────── 오가기 ─────────────────────────

/** "" the first screen, #now the running note, #<file> a kept one. */
function goTo(where: string): void {
	if (location.hash === where || (!where && !location.hash)) return void arrive();
	// from a note back home: the step that led there is taken back, not added to
	if (!where && (history.state as { inside?: boolean } | null)?.inside) return history.back();
	history.pushState({ inside: atHome || (history.state as { inside?: boolean } | null)?.inside }, "", where || location.pathname);
	void arrive();
}
async function arrive(): Promise<void> {
	const where = location.hash.slice(1);
	drawn = false;
	document.querySelector(".nl-veil")?.remove();
	atHome = !where;
	if (atHome || where === "now") {
		if (kept) leave();
		else show(false);
		if (atHome) void home.refresh();
		else if (state) banner("");
		return;
	}
	let name = "";
	try {
		name = decodeURIComponent(where);
	} catch {
		// no such name, then
	}
	const r = await fetch(`/api/kept?name=${encodeURIComponent(name)}`).catch(() => null);
	const k = r?.ok ? ((await r.json()) as { text: string | null }) : null;
	if (location.hash.slice(1) !== where) return;
	if (k?.text) return look(name, k.text);
	toast(r ? "그 노트를 찾지 못했어요" : "맥 미니에 닿지 않아요. 잠시 뒤 다시 해 주세요.");
	history.replaceState(null, "", location.pathname);
	void arrive();
}
addEventListener("popstate", () => void arrive());

void arrive();
connect();
void stayOn();
if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => undefined);

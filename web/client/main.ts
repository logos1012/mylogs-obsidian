/**
 * 「아침 시작」 on the phone: the plugin's own screen (`src/morning/overlay.ts`) over a host that
 * asks the server on the mini instead of Obsidian.
 */

import "./dom.ts";
import type { MorningHost } from "../../src/morning/overlay.ts";
import { MorningOverlay } from "../../src/morning/overlay.ts";
import type MyLogsPlugin from "../../src/main.ts";
import { addAsk, type Ask, type AskDay, askSystem, sentToWiki } from "../../src/morning/ask.ts";
import type { Hit } from "../../src/morning/ask-run.ts";
import type { Morning } from "../../src/morning/brief.ts";
import { dateOf, type MorningDay, type MorningSettings, type StepId } from "../../src/morning/model.ts";
import { NO_NEWS } from "../../src/morning/news.ts";
import { T } from "../../src/morning/strings.ts";
import { parseVisionBoard } from "../../src/vision/model.ts";
import { parseS3Link } from "../../src/studio/private-images.ts";
import type { Boot, FileText, Prefs } from "../shared/api.ts";
import { aiWord } from "./english-ai.ts";
import { call, NO_REACH, reach } from "./net.ts";
import { Notice } from "./obsidian.ts";
import { sayBox } from "./say.ts";
import { changedPrefs, DaySync } from "./sync.ts";
import { WebVault } from "./vault.ts";

// words that speak of keys, windows or settings of a computer
const words = T as unknown as Record<string, unknown>;
Object.assign(words, {
	doFloatNone: "종이책이나 다른 앱에서 읽고 돌아와 끝 쪽을 적고 「요약 · 내 생각 적기」를 눌러요. 적는 대로 휴대폰과 맥 미니에 저장돼요.",
	doEngShow: "정답 보기",
	doEngNo: "몰랐음",
	doEngYes: "알았음",
	doSentSay: (n: number) => `문장 ${n}개. 번호를 누르면 그 문장만 들려요. 먼저 듣고, 글은 눌러서 봐요. 말풍선은 뜻과 풀이, 연필은 글 고치기, +는 「내 말」 카드예요.`,
	askVoice: "말로 하려면 입력칸을 누르고 자판의 마이크를 누르세요.",
	padSaved: "맥 미니에 저장했고, Daily Pad에도 「아침 시작 (웹)」으로 남겼어요.",
	padOff: "맥 미니에 저장했어요.",
});
const ELSEWHERE = "글쓰기와 주제 글은 Obsidian에서 해요.";

const local = (() => {
	try {
		localStorage.setItem("mw-try", "1");
		localStorage.removeItem("mw-try");
		return localStorage;
	} catch {
		return null;
	}
})();
const json = (v: string | null): unknown => {
	try {
		return JSON.parse(v ?? "null");
	} catch {
		return null;
	}
};
const PART1: StepId[] = ["vision", "goals", "week", "today", "maeil", "ainews", "must"];
/** What is shown when the mini gives nothing: each slide says that it could not be read. */
const nothing = (date: string): Morning => ({
	date,
	vision: parseVisionBoard(null),
	goals: [],
	schedule: { today: { events: [], tasks: [] }, inbox: [], undated: 0, week: [], unassigned: [], overdue: [], soon: [] },
	maeil: { state: "late", date: "", path: "", news: NO_NEWS },
	ainews: { state: "late", date: "", path: "", news: NO_NEWS },
	failed: [...PART1],
});

interface WebPlugin {
	app: unknown;
	settings: { morning: MorningSettings; morningDays: Record<string, MorningDay>; visionBoardPath: string; shelfPath: string; flywheelPath: string; studio: { s3Bucket: string } };
	privateImages: { load(link: string): Promise<Blob>; forget(): Promise<void> };
	saveSettingsQuiet(): Promise<void>;
}
const prefsNow = (m: MorningSettings): Required<Prefs> => ({ readTitle: m.readTitle, readBook: m.readBook, askWiki: m.askWiki, heard: [...m.heard] });

class WebHost implements MorningHost {
	readonly plugin: MyLogsPlugin;
	readonly vault: WebVault;
	readonly sync: DaySync;
	private readonly web: WebPlugin;
	private asked: AskDay;
	private prefs: Required<Prefs>;
	private keeping: Promise<unknown> = Promise.resolve();

	constructor(
		readonly date: string,
		private readonly boot: Boot,
		private readonly gone: () => void,
	) {
		const s = boot.settings;
		this.vault = new WebVault(boot.files, () => date);
		this.sync = new DaySync(boot.today, local);
		this.asked = boot.asks;
		this.prefs = prefsNow(s.morning);
		const vault = this.vault;
		this.web = {
			app: {
				vault: Object.assign(vault, { getResourcePath: (f: { link: string }) => `/vision/${encodeURIComponent(f.link)}` }),
				metadataCache: { getFirstLinkpathDest: (link: string) => ({ link }), getFileCache: () => null },
				keymap: { pushScope: () => undefined, popScope: () => undefined },
				loadLocalStorage: (k: string) => json(local?.getItem(k) ?? null),
				saveLocalStorage: (k: string, v: unknown) => local?.setItem(k, JSON.stringify(v)),
			},
			settings: { morning: s.morning, morningDays: boot.days, visionBoardPath: s.visionBoardPath, shelfPath: s.shelfPath, flywheelPath: s.flywheelPath, studio: { s3Bucket: s.bucket } },
			privateImages: { load: (link) => picture(link), forget: async () => undefined },
			saveSettingsQuiet: () => this.savePrefs(),
		};
		this.plugin = this.web as unknown as MyLogsPlugin;
		// chosen on this phone while the mini could not be reached
		const kept = json(local?.getItem("mw-prefs") ?? null) as Prefs | null;
		if (kept) {
			Object.assign(s.morning, kept);
			void this.savePrefs();
		}
	}

	async load(date: string): Promise<Morning> {
		const r = await call<Morning>(`/api/morning?date=${date}`, undefined, { ms: 60_000 });
		if (r.status === 200) {
			try {
				local?.setItem("mw-morning", JSON.stringify(r.body));
			} catch {
				/* no room */
			}
			return r.body;
		}
		const kept = json(local?.getItem("mw-morning") ?? null) as Morning | null;
		return kept?.date === date ? kept : nothing(date);
	}
	day(date: string): MorningDay {
		return date === this.date ? this.sync.day : (this.web.settings.morningDays[date] ?? { log: {} });
	}
	change(date: string, fn: (d: MorningDay) => MorningDay): MorningDay {
		const was = this.day(date);
		const now = fn(was);
		if (now === was) return was;
		if (date === this.date) this.sync.set(now);
		else new Notice("다른 날의 기록은 Obsidian에서 고쳐요.");
		return now;
	}
	async openStep(): Promise<void> {
		new Notice("이 화면은 Obsidian에서 열어요.");
	}
	async record(date: string): Promise<string> {
		const all = await this.sync.flush();
		if (!all) return `아직 맥 미니에 저장하지 못했어요. 이 휴대폰에는 남아 있고, 닿으면 저장해요. ${ELSEWHERE}`;
		const r = await call<{ state: string }>("/api/record", { date });
		return `${r.status !== 200 ? T.padFailed("") : r.body.state === "off" ? T.padOff : T.padSaved} ${ELSEWHERE}`;
	}

	canAsk(): boolean {
		return this.boot.canAsk;
	}
	async ask(system: string, prompt: string, on: (text: string) => void, signal: AbortSignal): Promise<void> {
		let r: Response;
		try {
			r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ web: system === askSystem(true), prompt }), signal });
		} catch {
			if (signal.aborted) return;
			throw new Error(NO_REACH);
		}
		if (!r.ok || !r.body) throw new Error(aiWord(r.status, await r.json().catch(() => null)));
		const reader = r.body.getReader();
		const dec = new TextDecoder();
		let rest = "";
		let end = false;
		for (;;) {
			let part;
			try {
				part = await reader.read();
			} catch {
				if (signal.aborted) return;
				throw new Error("답이 오다가 끊겼어요.");
			}
			rest += dec.decode(part.value, { stream: !part.done });
			const lines = rest.split("\n");
			rest = lines.pop()!;
			for (const l of lines) {
				const v = JSON.parse(l) as { text?: string; end?: boolean; error?: string };
				if (v.error) throw new Error(aiWord(v.error === "busy" ? 429 : 500, null));
				if (v.end) end = true;
				if (v.text !== undefined) on(v.text);
			}
			if (part.done) break;
		}
		if (!end && !signal.aborted) throw new Error("답이 오다가 끊겼어요.");
	}
	asks(): AskDay {
		return this.asked;
	}
	keepAsk(date: string, x: Ask): void {
		this.asked = addAsk(this.asked, date, x);
		// one after another: the note of the day is written from the whole list
		this.keeping = this.keeping.then(async () => {
			const r = await call("/api/asks", { date, ask: x });
			if (r.status !== 200) new Notice("이 문답은 아직 저장하지 못했어요. 필요하면 복사해 두세요.", 8000);
		});
	}
	webOn(): boolean {
		return this.web.settings.morning.askWeb;
	}
	async search(query: string): Promise<Hit[]> {
		const r = await call<{ hits: Hit[] }>("/api/search", { query }, { ms: 60_000 });
		if (r.status !== 200) throw new Error("search");
		return r.body.hits;
	}
	async readPage(url: string): Promise<string> {
		const r = await call<{ text: string }>("/api/page", { url }, { ms: 60_000 });
		if (r.status !== 200) throw new Error("page");
		return r.body.text;
	}
	async openAskNote(): Promise<void> {
		new Notice("문답 노트는 Obsidian의 「매일경제 A1/질문」에 있어요.", 8000);
	}
	wikis(): string[] {
		return this.boot.wikis;
	}
	lastWiki(): string {
		return this.web.settings.morning.askWiki;
	}
	async toWiki(date: string, x: Ask, wiki: string): Promise<string> {
		await this.keeping;
		const r = await call<{ path: string }>("/api/wiki", { date, key: x.key, q: x.q, at: x.at, wiki });
		if (r.status !== 200) throw new Error(T.toWikiFailed);
		this.asked = sentToWiki(this.asked, x, r.body.path);
		this.web.settings.morning.askWiki = this.prefs.askWiki = wiki;
		return r.body.path;
	}
	closed(): void {
		void this.sync.flush();
		this.gone();
	}

	private async savePrefs(): Promise<void> {
		const now = prefsNow(this.web.settings.morning);
		const x = changedPrefs(this.prefs, now);
		if (!Object.keys(x).length) return void local?.removeItem("mw-prefs");
		local?.setItem("mw-prefs", JSON.stringify(x));
		const r = await call("/api/prefs", x);
		if (r.status !== 200) return;
		this.prefs = now;
		local?.removeItem("mw-prefs");
	}
	/** Back in the hand: what changed on the mini, and what did not get through. */
	async again(): Promise<void> {
		void this.sync.flush();
		void this.savePrefs();
		const r = await call<{ files: FileText[] }>(`/api/files?date=${this.date}`);
		if (r.status === 200) this.vault.take(r.body.files);
	}
}

async function picture(link: string): Promise<Blob> {
	const at = parseS3Link(link);
	if (!at) throw new Error("no key");
	const r = await fetch(`/media/${at.key.split("/").map(encodeURIComponent).join("/")}`, { credentials: "same-origin" });
	if (!r.ok) throw new Error(`media ${r.status}`);
	return r.blob();
}

// ───────── the page around the screen ─────────

let host: WebHost | null = null;
let overlay: MorningOverlay | null = null;
let hiddenAt = 0;
let opening = false;

function page(title: string, lines: string[], button: string, on: () => void): void {
	document.getElementById("mw-page")?.remove();
	const el = document.body.createDiv({ cls: "mw-page", attr: { id: "mw-page" } });
	el.createEl("h1", { text: title });
	for (const l of lines) el.createEl("p", { text: l });
	if (button) el.createEl("button", { text: button, attr: { type: "button" } }).addEventListener("click", on);
}

async function open(): Promise<void> {
	if (opening || overlay) return;
	opening = true;
	const date = dateOf(new Date());
	page("아침 시작", ["불러오는 중이에요."], "", () => undefined);
	const r = await call<Boot>(`/api/boot?date=${date}`, undefined, { ms: 45_000 });
	opening = false;
	if (r.status !== 200) {
		if (!r.status) return page(NO_REACH, ["휴대폰의 Tailscale이 켜져 있는지, 맥 미니가 켜져 있고 인터넷에 이어져 있는지 봐 주세요.", "이 휴대폰에 적어 둔 것은 그대로 남아 있어요."], "다시 해 보기", () => void open());
		return page("열지 못했어요", [r.status === 403 ? "이 Tailscale 계정으로는 열 수 없어요." : r.status === 502 || r.status === 503 ? "맥 미니에는 닿았는데 「아침 시작」 서버가 꺼져 있어요. 이 휴대폰에 적어 둔 것은 그대로 남아 있어요." : `맥 미니가 답하지 못했어요 (${r.status}).`], "다시 해 보기", () => void open());
	}
	host?.sync.stop();
	host = new WebHost(date, r.body, () => {
		overlay = null;
		page("아침 시작을 닫았어요", ["닫아도 멈춘 곳에서 이어져요.", ELSEWHERE], "다시 열기", () => void open());
	});
	document.getElementById("mw-page")?.remove();
	overlay = new MorningOverlay(host, date);
}

interface Sound {
	ctx: AudioContext | null;
	on: boolean;
	wake(): void;
}
/** Sound may start only with a finished tap here, and stops when a call or the lock screen comes between. */
function wake(): void {
	const m = (overlay as unknown as { music?: Sound } | null)?.music;
	if (!m?.on || !m.ctx) return;
	m.wake();
	if ((m.ctx.state as string) === "interrupted") void m.ctx.resume().catch(() => undefined);
}
for (const e of ["touchend", "click"]) document.addEventListener(e, wake, { capture: true, passive: true });
const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
// so the music and the lessons are heard also with the ring switch on silent
if (session) session.type = "playback";

/** Left and right through 1부. In 2부 there is typing: only the buttons there. */
function swipes(): void {
	let from: { x: number; y: number; t: number } | null = null;
	document.addEventListener("touchstart", (e) => {
		const at = e.target as HTMLElement;
		from = null;
		if (e.touches.length !== 1 || !at.closest?.(".mlmo:not(.is-do) .mlmo-stage") || at.closest("input, textarea, select, .mlmo-ask")) return;
		for (let x: HTMLElement | null = at; x && !x.classList.contains("mlmo-stage"); x = x.parentElement) if (x.scrollWidth > x.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(x).overflowX)) return;
		const { clientX: x, clientY: y } = e.touches[0];
		// the edge is Safari's own way back
		if (x > 24 && x < innerWidth - 24) from = { x, y, t: Date.now() };
	}, { passive: true });
	document.addEventListener("touchend", (e) => {
		const f = from;
		from = null;
		if (!f || getSelection()?.toString()) return;
		const dx = e.changedTouches[0].clientX - f.x;
		const dy = e.changedTouches[0].clientY - f.y;
		if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.8 || Date.now() - f.t > 700) return;
		document.querySelector<HTMLButtonElement>(dx < 0 ? ".mlmo-foot .mlmo-next" : ".mlmo-foot .mlmo-prev:not(:disabled)")?.click();
	}, { passive: true });
}

/**
 * 「책 찾기」 and the books under it are drawn anew when the title box is left, which a tap on them
 * does first: the button would be gone before the tap ends. The box keeps the focus; the search reads it itself.
 */
document.addEventListener("mousedown", (e) => {
	if ((e.target as HTMLElement).closest?.(".mlmo-read-info button")) e.preventDefault();
}, { capture: true });

/** The title and the pages are taken when their box is left. A phone may stop the app before that, so the pages are taken while they are typed. */
const PAGES = ".mlmo-read-from, .mlmo-read-to";
let typing = 0;
document.addEventListener("input", (e) => {
	const el = e.target as Element;
	if (!el.matches(PAGES)) return;
	clearTimeout(typing);
	typing = window.setTimeout(() => el.dispatchEvent(new Event("change")), 600);
});

/** The parts of 영어 stand in one row that slides: the one on show is slid into sight. */
new MutationObserver(() => {
	const on = document.querySelector<HTMLElement>(".mlmo-eng > .mlmo-eng-tabs .is-on");
	const row = on?.parentElement;
	if (!on || !row || row.dataset.at === on.textContent) return;
	row.dataset.at = on.textContent ?? "";
	row.scrollLeft = on.offsetLeft - row.offsetLeft - 12;
}).observe(document.body, { childList: true, subtree: true });

/** The screen is as tall as what the keyboard leaves, and the box being typed in stays in sight. */
function fitKeyboard(): void {
	const v = window.visualViewport;
	if (!v) return;
	const fit = () => {
		const root = document.documentElement;
		root.style.setProperty("--mw-h", `${Math.round(v.height)}px`);
		root.style.setProperty("--mw-top", `${Math.round(v.offsetTop)}px`);
		const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? "");
		const keys = typing && v.height < window.screen.height * 0.72 && matchMedia("(pointer: coarse)").matches;
		const was = root.classList.contains("mw-keys");
		root.classList.toggle("mw-keys", keys);
		if (keys && !was) window.setTimeout(() => document.activeElement?.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
	};
	v.addEventListener("resize", fit);
	v.addEventListener("scroll", fit);
	document.addEventListener("focusout", () => window.setTimeout(fit, 80));
	document.addEventListener("focusin", () => window.setTimeout(fit, 80));
	fit();
}

reach.on = (ok) => {
	let el = document.getElementById("mw-off");
	if (ok) return void el?.remove();
	if (el || !overlay) return;
	el = document.body.createDiv({ attr: { id: "mw-off", role: "status" }, text: `${NO_REACH}. 적은 것은 휴대폰에 남아 있어요.` });
};

const leave = () => {
	hiddenAt = Date.now();
	// a box being typed in keeps itself when it is left
	const at = document.activeElement;
	if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) at.dispatchEvent(new Event("change"));
	void host?.sync.flush(true);
};
document.addEventListener("visibilitychange", () => {
	if (document.visibilityState === "hidden") return leave();
	if (!host || !overlay) return;
	// left open since another day: that day keeps what it has, and today begins
	if (host.date !== dateOf(new Date()) && Date.now() - hiddenAt > 30 * 60_000) {
		overlay.close();
		return void open();
	}
	void host.again();
	void overlay.refresh();
});
window.addEventListener("pagehide", leave);
window.addEventListener("online", () => void host?.again());
swipes();
sayBox();
fitKeyboard();
if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
void open();

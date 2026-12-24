/**
 * The small window that stays above other apps while a book is read elsewhere (밀리의 서재 has no
 * page that could be shown here). Desktop only: it is a window of its own made through Electron, a
 * panel on the Mac so it also stays above an app in full screen. Its page is `./float-page.ts`.
 *
 * It keeps nothing: what is typed there comes here as messages and goes into the day's record by the
 * caller, so the big screen and the window never hold two texts.
 */

import { Platform } from "obsidian";
import { FLOAT_BAR, FLOAT_CHANNEL, FLOAT_SIZE, floatHtml, floatMsg, type FloatMsg, type FloatState, type FloatWords } from "./float-page.ts";

interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}
/** The little of Electron's BrowserWindow that is used. */
interface Win {
	loadURL(url: string): Promise<void>;
	show(): void;
	focus(): void;
	destroy(): void;
	isDestroyed(): boolean;
	getBounds(): Rect;
	setBounds(r: Partial<Rect>): void;
	setMinimumSize(w: number, h: number): void;
	setAlwaysOnTop(on: boolean, level?: string): void;
	setVisibleOnAllWorkspaces(on: boolean, o?: Record<string, boolean>): void;
	on(ev: string, fn: (...a: unknown[]) => void): void;
	webContents: { on(ev: string, fn: (...a: unknown[]) => void): void; setWindowOpenHandler(fn: () => { action: "deny" }): void; executeJavaScript(code: string): Promise<unknown> };
}
interface Remote {
	BrowserWindow: new (o: Record<string, unknown>) => Win;
	screen: { getPrimaryDisplay(): { workArea: Rect } };
	getCurrentWindow(): { show(): void; focus(): void };
}

function remote(): Remote | null {
	if (!Platform.isDesktopApp) return null;
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const req = (window as unknown as { require?: (m: string) => { remote?: Remote } }).require;
		return req?.("electron").remote ?? null;
	} catch {
		return null;
	}
}

export const floatAvailable = () => !!remote();

// "-2": the window grew (원문); a place kept for the smaller one would keep it small
const PLACE = "mylogs-morning-float-2";

export interface FloatOn {
	text(m: Extract<FloatMsg, { t: "text" }>): void;
	/** 「다 읽었어요」 */
	done(): void;
	/** The window is gone, however it went. */
	closed(): void;
}

export class FloatWindow {
	private win: Win | null = null;
	private folded = false;
	private full: Rect | null = null;

	constructor(
		private readonly place: { load(): unknown; save(v: unknown): void },
		private readonly on: FloatOn,
	) {}

	get open(): boolean {
		return !!this.win && !this.win.isDestroyed();
	}

	/** False when no window could be made. */
	async show(state: FloatState, words: FloatWords): Promise<boolean> {
		if (this.open) {
			this.win!.show();
			return true;
		}
		const r = remote();
		if (!r) return false;
		try {
			const area = r.screen.getPrimaryDisplay().workArea;
			const saved = this.saved(area);
			// tall, for the three boxes, but never taller than the screen
			const size = { width: Math.min(FLOAT_SIZE.width, area.width - 48), height: Math.min(FLOAT_SIZE.height, area.height - 48) };
			const at = saved ?? { ...size, x: area.x + area.width - size.width - 24, y: area.y + 24 };
			const win = new r.BrowserWindow({
				...at,
				minWidth: FLOAT_BAR.width,
				minHeight: FLOAT_BAR.height,
				show: false,
				frame: false,
				transparent: false,
				resizable: true,
				fullscreenable: false,
				maximizable: false,
				skipTaskbar: true,
				alwaysOnTop: true,
				backgroundColor: "#1d1410",
				title: words.name,
				// a panel stays above an app in full screen and takes keys without pulling Obsidian forward
				...(Platform.isMacOS ? { type: "panel" } : {}),
				webPreferences: { nodeIntegration: true, contextIsolation: false, spellcheck: false },
			});
			this.win = win;
			this.folded = false;
			win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
			win.webContents.on("will-navigate", (e) => (e as { preventDefault(): void }).preventDefault());
			win.webContents.on("ipc-message", (_e, channel, raw) => {
				if (channel !== FLOAT_CHANNEL || this.win !== win) return;
				const m = floatMsg(raw);
				if (m) this.got(m);
			});
			win.on("closed", () => {
				if (this.win !== win) return;
				this.win = null;
				this.on.closed();
			});
			await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(floatHtml(state, words))}`);
			try {
				win.setAlwaysOnTop(true, "screen-saver");
				win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
			} catch (e) {
				console.error("[MyLogs] 아침 시작 메모 창", e);
			}
			win.show();
			return true;
		} catch (e) {
			console.error("[MyLogs] 아침 시작 메모 창", e);
			this.close();
			return false;
		}
	}

	private saved(area: Rect): Rect | null {
		try {
			const raw = this.place.load();
			const v = (typeof raw === "string" ? JSON.parse(raw) : raw) as Partial<Rect> | null;
			if (!v || ![v.x, v.y, v.width, v.height].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
			const b = v as Rect;
			// a place on a screen that is no longer there is forgotten
			const inside = b.x + 60 < area.x + area.width && b.x + b.width > area.x + 60 && b.y >= area.y - 10 && b.y + 40 < area.y + area.height;
			return inside ? { x: b.x, y: b.y, width: Math.max(FLOAT_BAR.width, b.width), height: Math.max(200, b.height) } : null;
		} catch {
			return null;
		}
	}

	private keepPlace(): void {
		if (!this.open) return;
		try {
			const b = this.win!.getBounds();
			this.place.save(JSON.stringify(this.folded && this.full ? { ...this.full, x: b.x + b.width - this.full.width, y: b.y } : b));
		} catch {
			// the place is only a convenience
		}
	}

	private got(m: FloatMsg): void {
		if (m.t === "text") this.on.text(m);
		else if (m.t === "fold") this.fold(m.on);
		else if (m.t === "close") this.close();
		else if (m.t === "done") {
			this.close();
			this.on.done();
			try {
				const main = remote()?.getCurrentWindow();
				main?.show();
				main?.focus();
			} catch {
				// Obsidian stays where it is
			}
		}
	}

	/** To a bar with the clock only, and back; the right edge stays where it is. */
	private fold(on: boolean): void {
		if (!this.open || on === this.folded) return;
		const win = this.win!;
		const b = win.getBounds();
		if (on) {
			this.full = b;
			win.setBounds({ x: b.x + b.width - FLOAT_BAR.width, y: b.y, ...FLOAT_BAR });
		} else {
			const f = this.full ?? { ...b, ...FLOAT_SIZE };
			win.setBounds({ x: b.x + b.width - f.width, y: b.y, width: f.width, height: f.height });
		}
		this.folded = on;
	}

	/** What the big screen changed (pages typed there before the window took over). */
	set(v: Partial<Pick<FloatState, "from" | "to" | "quote" | "sum" | "think">>): void {
		if (!this.open) return;
		void this.win!.webContents.executeJavaScript(`window.__set&&window.__set(${JSON.stringify(v).replace(/</g, "\\u003c")})`).catch(() => undefined);
	}

	close(): void {
		const win = this.win;
		if (!win) return;
		this.keepPlace();
		this.win = null;
		try {
			if (!win.isDestroyed()) win.destroy();
		} catch (e) {
			console.error("[MyLogs] 아침 시작 메모 창", e);
		}
		this.on.closed();
	}
}

export const FLOAT_PLACE = PLACE;

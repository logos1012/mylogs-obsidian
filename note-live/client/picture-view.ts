/** 이미지: the note as one drawn sheet. Nothing is drawn until a button is pressed. */

import type { How, Picture, Pictures } from "../shared/api.ts";
import { el } from "./dom.ts";

const WHY: Record<string, string> = {
	login: "맥 미니의 힉스필드 로그인이 풀렸어요. 맥 미니에서 다시 로그인해 주세요.",
	credits: "힉스필드 크레딧이 모자라요.",
	"claude-login": "맥 미니의 Claude 로그인이 풀렸어요.",
	words: "글자가 노트와 똑같지 않아서 보여 드리지 않았어요. 다시 눌러 주세요.",
};

const when = (at: number) => new Date(at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

export class PictureView {
	readonly el = el("div", "nl-pic");
	private readonly sheets = el("div", "nl-pic-sheets");
	private readonly told = el("p", "nl-pic-told", "", { role: "status" });
	private readonly buttons: Record<How, HTMLButtonElement> = { higgsfield: el("button", "nl-pic-draw"), code: el("button", "nl-pic-draw") };
	/** The kept note that is looked at; "" = the running one. */
	private of = "";
	private timer = 0;
	private shown = "";
	private newest = "";

	constructor(go: (how: How) => void) {
		const row = el("div", "nl-pic-do");
		for (const how of ["higgsfield", "code"] as const) {
			this.buttons[how].addEventListener("click", () => {
				this.buttons.higgsfield.disabled = this.buttons.code.disabled = true;
				go(how);
			});
			row.append(this.buttons[how]);
		}
		this.el.append(this.told, row, this.sheets);
	}
	async refresh(name = this.of): Promise<void> {
		if (name !== this.of) {
			this.of = name;
			this.newest = "";
			this.shown = "?";
			this.sheets.replaceChildren();
			this.el.scrollTop = 0;
		}
		try {
			const r = await fetch(`/api/picture${name ? `?name=${encodeURIComponent(name)}` : ""}`);
			if (r.ok && name === this.of) this.show((await r.json()) as Pictures);
		} catch {
			// the line says that the mini is not reached
		}
	}
	private sheet(p: Picture): HTMLElement {
		const f = el("figure");
		const img = el("img", p.same ? "" : "is-old", "", { alt: "노트를 그린 그림", src: `/picture/${p.name}`, loading: "lazy" });
		f.append(el("figcaption", "", `${when(p.at)} · ${p.how === "code" ? "코드로 그림" : "힉스필드로 그림"}${p.same || !p.mine ? "" : " · 지금 노트와 달라요"}`), img);
		img.addEventListener("click", () => f.classList.toggle("is-big"));
		return f;
	}
	private fill(all: Picture[]): void {
		this.sheets.replaceChildren(...all.filter((x) => x.mine).map((x) => this.sheet(x)));
		const others = all.filter((x) => !x.mine);
		if (!others.length) return;
		const rest = el("details", "nl-pic-rest");
		rest.append(el("summary", "", `다른 노트의 그림 ${others.length}장`), ...others.map((x) => this.sheet(x)));
		this.sheets.append(rest);
	}
	private show(p: Pictures): void {
		clearTimeout(this.timer);
		// in case the word that it is ready does not arrive
		if (p.busy) this.timer = window.setTimeout(() => void this.refresh(), 5000);
		const key = p.pictures.map((x) => x.name + x.same + x.mine).join();
		const newest = p.pictures.find((x) => x.mine)?.name ?? "";
		// a new sheet is on top: go there
		if (this.newest && newest !== this.newest) this.el.scrollTop = 0;
		this.newest = newest;
		if (key !== this.shown) this.fill(p.pictures);
		this.shown = key;
		this.told.textContent = p.busy ? (p.busy === "code" ? "Claude가 그리고 있어요. 1~2분 걸려요." : "그리고 있어요. 1분쯤 걸려요.") : p.error ? (WHY[p.error] ?? "그리지 못했어요. 잠시 뒤 다시 눌러 주세요.") : p.pictures.some((x) => x.mine) ? "" : "이 노트를 손그림 한 장으로 정리해요.";
		this.told.hidden = !this.told.textContent;
		const has = (how: How) => p.pictures.some((x) => x.mine && x.how === how);
		this.buttons.higgsfield.textContent = p.busy === "higgsfield" ? "그리는 중…" : has("higgsfield") ? "다시 그리기" : "그림으로 만들기";
		this.buttons.code.textContent = p.busy === "code" ? "그리는 중…" : "코드로 그리기";
		this.buttons.higgsfield.disabled = !!p.busy || !p.ready;
		this.buttons.code.disabled = !!p.busy || !p.code;
	}
}

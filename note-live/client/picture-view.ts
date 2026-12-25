/** 이미지: the note as one drawn sheet. Nothing is drawn until the button is pressed. */

import type { Pictures } from "../shared/api.ts";
import { el } from "./dom.ts";

const WHY: Record<string, string> = {
	login: "맥 미니의 힉스필드 로그인이 풀렸어요. 맥 미니에서 다시 로그인해 주세요.",
	credits: "힉스필드 크레딧이 모자라요.",
};

export class PictureView {
	readonly el = el("div", "nl-pic");
	private readonly img = el("img", "", "", { alt: "노트를 그린 그림" });
	private readonly told = el("p", "nl-pic-told", "", { role: "status" });
	private readonly draw = el("button", "nl-pic-draw");
	private readonly hint = el("small", "nl-pic-hint");
	private readonly go: () => void;
	private timer = 0;

	constructor(go: () => void) {
		this.go = go;
		this.draw.addEventListener("click", () => {
			this.draw.disabled = true;
			this.go();
		});
		this.img.addEventListener("click", () => this.el.classList.toggle("is-big"));
		this.el.append(this.told, this.img, this.draw, this.hint);
	}
	async refresh(): Promise<void> {
		try {
			const r = await fetch("/api/picture");
			if (r.ok) this.show((await r.json()) as Pictures);
		} catch {
			// the line says that the mini is not reached
		}
	}
	private show(p: Pictures): void {
		clearTimeout(this.timer);
		// in case the word that it is ready does not arrive
		if (p.busy) this.timer = window.setTimeout(() => void this.refresh(), 5000);
		const src = p.picture ? `/picture/${p.picture.name}` : "";
		this.img.hidden = !src;
		if (src && this.img.getAttribute("src") !== src) this.img.src = src;
		this.img.classList.toggle("is-old", !!p.picture && !p.picture.same);
		this.told.textContent = p.busy
			? "그리고 있어요. 1분쯤 걸려요."
			: p.error
				? (WHY[p.error] ?? "그리지 못했어요. 잠시 뒤 다시 눌러 주세요.")
				: !p.picture
					? "지금 노트를 손그림 한 장으로 정리해요."
					: p.picture.same
						? ""
						: "이 그림을 그린 뒤에 노트가 바뀌었어요.";
		this.told.hidden = !this.told.textContent;
		this.draw.textContent = p.busy ? "그리는 중…" : p.picture ? "다시 그리기" : "그림으로 만들기";
		this.draw.disabled = p.busy || !p.ready;
		this.hint.textContent = p.ready
			? `누르면 노트의 글이 힉스필드로 나가요 · ${p.cost}크레딧${p.picture ? "\n그림의 숫자는 틀릴 수 있으니 「구조」에서 확인하세요" : ""}`
			: "맥 미니에서 힉스필드에 한 번 로그인하면 이 버튼이 켜져요";
	}
}

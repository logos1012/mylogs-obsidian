/**
 * 「영어로 뭐라고 하지?」 on the first page: one line, sent to the mini (`/api/say`). For when the
 * shortcut of the iPhone does not do it. The page is drawn anew often, so the box is put back each
 * time, with what was being typed.
 */

import { call, NO_REACH } from "./net.ts";

let draft = "";
let word = "";
let sending = false;

function box(): HTMLElement {
	const form = document.createElement("form");
	form.className = "mw-say";
	const input = form.createEl("input", { attr: { type: "text", maxlength: 500, "aria-label": "영어로 뭐라고 하지?", placeholder: "영어로 뭐라고 하지?", enterkeyhint: "send", autocomplete: "off" } });
	input.value = draft;
	form.createEl("button", { cls: "mlmo-btn", text: "보내기", attr: { type: "submit" } });
	form.createEl("p", { cls: "mw-say-word", text: word, attr: { role: "status" } });
	input.addEventListener("input", () => (draft = input.value));
	// keys typed here are the box's own, not the screen's
	input.addEventListener("keydown", (e) => e.key !== "Escape" && e.stopPropagation());
	form.addEventListener("submit", (e) => {
		e.preventDefault();
		void send();
	});
	return form;
}

function show(): void {
	for (const form of document.querySelectorAll(".mw-say")) {
		form.querySelector("input")!.value = draft;
		form.querySelector(".mw-say-word")!.textContent = word;
	}
}

async function send(): Promise<void> {
	const text = draft.trim();
	if (!text || sending) return;
	sending = true;
	word = "보내는 중이에요.";
	show();
	const r = await call<{ say?: string } | null>("/api/say", { text });
	sending = false;
	// typed on while it went: that stays
	if (r.status === 200 && draft.trim() === text) draft = "";
	word = r.status === 200 && r.body?.say ? r.body.say : r.status === 0 ? `${NO_REACH}. 적은 글은 그대로 있어요.` : (r.body?.say ?? "보내지 못했어요. 다시 눌러 주세요.");
	show();
}

export function sayBox(): void {
	new MutationObserver(() => {
		const slide = document.querySelector(".mlmo-starts")?.parentElement;
		if (slide && !slide.querySelector(".mw-say")) slide.appendChild(box());
	}).observe(document.body, { childList: true, subtree: true });
}

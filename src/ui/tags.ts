/**
 * Tags on list rows (2026-11-30): `#회사` is not printed — the blue bar on the row (`is-work`) and the
 * 개인 / 회사 switch already say it. `#마감` is a small red 「마감」 badge. Other tags stay as `#tag`.
 * The hover card / popover still lists every tag; the file is unchanged.
 */

export const HIDDEN_TAGS = new Set(["회사"]);

export function renderTagChips(parent: HTMLElement, tags: string[], cls: string): void {
	for (const t of tags) {
		if (HIDDEN_TAGS.has(t)) continue;
		if (t === "마감") parent.createSpan({ cls: `${cls} mylogs-due`, text: "마감" });
		else parent.createSpan({ cls, text: `#${t}` });
	}
}

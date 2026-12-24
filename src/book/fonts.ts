/** Is KoPub installed on this machine, and under which name. Shared by 책 쓰기 and 아침 시작. */

import { type FoundFonts, pickKoPub } from "./style.ts";

/** The `MyLogs KoPub …` faces of `fontFaces` can be drawn. */
export async function koPubLoads(doc: Document): Promise<boolean> {
	const ok = await Promise.all(["Batang", "Dotum"].map((k) => doc.fonts.load(`400 10px "MyLogs KoPub ${k}"`, "가").then((f) => f.length > 0 && f.every((x) => x.status === "loaded")).catch(() => false)));
	return ok.every(Boolean);
}

/** Ask the system for the real names (Chromium only). */
export async function findKoPub(doc: Document): Promise<FoundFonts | null> {
	const query = (doc.defaultView as unknown as { queryLocalFonts?: () => Promise<Parameters<typeof pickKoPub>[0]> } | null)?.queryLocalFonts;
	return query ? pickKoPub(await query.call(doc.defaultView).catch(() => [])) : null;
}

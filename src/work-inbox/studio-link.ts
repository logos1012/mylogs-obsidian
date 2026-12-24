/**
 * The part of a 업무함 note that the local app 「Wake Up Jake 스튜디오」 writes: frontmatter `studio_ep` ·
 * `studio_stage` and the lines between `<!-- studio:start -->` and `<!-- studio:end -->` in 「요청 요약」.
 *
 * Read only. The app stops writing when the form of these lines changes, so nothing here saves them.
 */

export interface StudioStep {
	/** 끝남 · 지금 · 아직 · "" (a mark this version does not know: shown as written). */
	state: "done" | "now" | "todo" | "";
	text: string;
}
export interface StudioWork {
	/** `wakeupjake://ep/…` */
	url: string;
	/** What is being made now (`studio_stage`), else the step marked ▶. */
	stage: string;
	steps: StudioStep[];
	/** As written: `2026-12-24 16:37`. */
	updated: string;
}

/** The app itself, no video chosen (the Flywheel card). */
export const STUDIO_APP_URL = "wakeupjake://";

const BLOCK = /^[ \t]*<!-- studio:start -->[ \t]*\r?\n([\s\S]*?)^[ \t]*<!-- studio:end -->[ \t]*(?:\r?\n|$)/m;
/** Only this app's own address is ever opened from a note. */
const URL_RE = /\]\((wakeupjake:\/\/ep\/[^\s()<>"]+)\)/;
const MARK: Record<string, StudioStep["state"]> = { "✓": "done", "▶": "now", "·": "todo" };

/** null for a 업무 without `studio_ep`. */
export function readStudio(ep: string, stage: string, summary: string): StudioWork | null {
	if (!ep) return null;
	const body = BLOCK.exec(summary)?.[1] ?? "";
	const line = /^진행:[ \t]*(.+?)[ \t]*$/m.exec(body)?.[1] ?? "";
	const steps = line.split(/\s+\/\s+/).filter(Boolean).map((raw): StudioStep => {
		const m = /^([✓▶·])\uFE0F?\s*(.+)$/u.exec(raw.trim());
		return m ? { state: MARK[m[1]], text: m[2] } : { state: "", text: raw.trim() };
	});
	return {
		url: URL_RE.exec(body)?.[1] ?? `wakeupjake://ep/${encodeURIComponent(ep)}`,
		stage: stage || steps.find((s) => s.state === "now")?.text || "",
		steps,
		updated: /^마지막 갱신:[ \t]*(.+?)[ \t]*$/m.exec(body)?.[1] ?? "",
	};
}

/** 「요청 요약」 without the app's lines, for the screen only. */
export const withoutStudio = (summary: string): string => summary.replace(BLOCK, "").replace(/^\s*\n/, "");

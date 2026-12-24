/** 프로젝트 대표 이미지: 프롬프트와 파일 이름 (순수 함수). 그리기와 저장은 `./cover.ts`. */

export const COVER_MODEL = "gpt_image_2_5";
export const COVER_PATH = "99 작업실/cover.png";
/** 한 장 비용 (medium · 1k, 2026-12-24 `higgsfield generate cost`로 확인). */
export const COVER_CREDITS = "약 0.5크레딧";

/** Flywheel 카드 이미지와 같은 세트로 보이게 하는 화풍. */
export const COVER_STYLE = "Warm editorial gouache illustration with soft paper grain and gentle golden-hour light. Muted palette of terracotta, sage green, deep navy, cream and amber. Calm, uncluttered still life or landscape with one clear symbolic subject and generous empty space";

const DEFAULT_PROMPT = `A single symbolic illustration representing: {{설명}}.
Style: {{공통 화풍}}. If a reference image is given, match only its style and palette, not its objects.
No text, no letters, no logos. 16:9.`;

/** The template note's first code block, when it still has a place for the description. */
export function templatePrompt(note: string | null): string {
	const m = note ? /```[^\n]*\n([\s\S]*?)```/.exec(note) : null;
	return m && m[1].includes("{{설명}}") ? m[1].trim() : DEFAULT_PROMPT;
}

export function coverPrompt(note: string | null, description: string): string {
	return templatePrompt(note).replaceAll("{{공통 화풍}}", COVER_STYLE).replaceAll("{{설명}}", () => description.trim().replace(/\s+/g, " ").replace(/\.+$/, ""));
}

export function coverArgs(ref: string): string[] {
	return ["generate", "create", COVER_MODEL, "--aspect_ratio", "16:9", "--quality", "medium", "--resolution", "1k", "--wait", "--json", ...(ref ? ["--image", ref] : [])];
}

/** `99 작업실/90 이전 버전/cover 2026-12-24 1530.png`: the image it replaces is kept. */
export function oldCoverPath(cover: string, stamp: string): string {
	const name = cover.split("/").pop()!, dot = name.lastIndexOf(".");
	return `99 작업실/90 이전 버전/${name.slice(0, dot)} ${stamp}${name.slice(dot)}`;
}

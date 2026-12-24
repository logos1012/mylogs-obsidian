/** 프로젝트 대표 이미지: 프롬프트와 파일 이름 (순수 함수). 그리기와 저장은 `./cover.ts`. */

export const COVER_MODEL = "gpt_image_2_5";
export const COVER_PATH = "99 작업실/cover.png";
/** 한 장 비용 (medium · 1k, 2026-12-24 `higgsfield generate cost`로 확인). */
export const COVER_CREDITS = "약 0.5크레딧";

/** Flywheel 카드 이미지와 같은 세트로 보이게 하는 화풍. */
export const COVER_STYLE = "Warm editorial gouache illustration with soft paper grain and gentle golden-hour light. Muted palette of terracotta, sage green, deep navy, cream and amber. Calm, uncluttered still life or landscape with one clear symbolic subject and generous empty space";

/** 회사 프로젝트: 회색과 차가운 톤 (사용자 요청 2026-12-24). 참고 그림 없이 글로만 정한다. */
export const COMPANY_STYLE = "Clean modern corporate editorial illustration, flat geometric shapes with fine matte grain and soft diffused overcast daylight. Restrained cool palette of light gray, slate gray, steel blue and charcoal with one small ice-blue accent, no warm colors. Precise, orderly, professional mood with one clear symbolic subject and generous empty space";

const isCompany = (scope: string): boolean => scope === "회사";

/** What the box starts with. A 회사 summary can hold names and contacts, so only the title goes in. */
export function coverStart(p: { title: string; scope: string }, summary: string): string {
	return isCompany(p.scope) || privateText(summary) ? p.title : [p.title, summary].filter(Boolean).join(". ");
}

/** An e-mail address or a phone number: never sent to the image service. */
export function privateText(text: string): boolean {
	return /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text) || /(?<!\d)0\d{1,2}[-. )]?\d{3,4}[-. ]?\d{4}(?!\d)/.test(text);
}

const DEFAULT_PROMPT = `A single symbolic illustration representing: {{설명}}.
Style: {{공통 화풍}}. If a reference image is given, match only its style and palette, not its objects.
No text, no letters, no logos. 16:9.`;

/** The template note's first code block, when it still has a place for the description. */
export function templatePrompt(note: string | null): string {
	const m = note ? /```[^\n]*\n([\s\S]*?)```/.exec(note) : null;
	return m && m[1].includes("{{설명}}") ? m[1].trim() : DEFAULT_PROMPT;
}

export function coverPrompt(note: string | null, description: string, scope = "개인"): string {
	return templatePrompt(note).replaceAll("{{공통 화풍}}", isCompany(scope) ? COMPANY_STYLE : COVER_STYLE).replaceAll("{{설명}}", () => description.trim().replace(/\s+/g, " ").replace(/\.+$/, ""));
}

export function coverArgs(ref: string): string[] {
	return ["generate", "create", COVER_MODEL, "--aspect_ratio", "16:9", "--quality", "medium", "--resolution", "1k", "--wait", "--json", ...(ref ? ["--image", ref] : [])];
}

/** `99 작업실/90 이전 버전/cover 2026-12-24 1530.png`: the image it replaces is kept. */
export function oldCoverPath(cover: string, stamp: string): string {
	const name = cover.split("/").pop()!, dot = name.lastIndexOf(".");
	return `99 작업실/90 이전 버전/${name.slice(0, dot)} ${stamp}${name.slice(dot)}`;
}

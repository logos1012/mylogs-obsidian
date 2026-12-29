/**
 * 조사 (Study): 루미가 소스에 없는 자료를 찾아야 할 때 Aside 브라우저 에이전트(`aside` CLI)에게 맡긴다.
 * 루미에게 셸을 열어 주지 않는다. 고정된 인자로 이 한 가지 명령만 도구로 감싸 부른다
 * (읽기만 하는 조사: 로그인 · 결제 · 제출 금지는 프롬프트로 알리고, 권한은 `guard`).
 *
 * Node 전용(자식 프로세스는 주입받는다). 이 파일은 Obsidian에 의존하지 않아 테스트할 수 있다.
 */

export interface RunResult {
	code: number;
	stdout: string;
	stderr: string;
}

/** Runs `exe args` and resolves when it ends (injected: `node:child_process` in the plugin, a fake in tests). */
export type Runner = (exe: string, args: string[], o: { timeoutMs: number; signal?: AbortSignal }) => Promise<RunResult>;

export interface ResearchOptions {
	exe: string;
	/** Timeout in minutes (1~20). */
	minutes?: number;
	/** `u1` — the account the browser is signed in with; found from the error when empty. */
	account?: string;
	signal?: AbortSignal;
}

export interface ResearchAnswer {
	answer: string;
	account: string;
	session: string;
}

export const MAX_MINUTES = 20;

/** The brief given to the browser agent: facts only, with source, base date and unit; no guessing, no side effects. */
export function buildResearchPrompt(question: string): string {
	return [
		"공개 웹에서 아래 질문의 답이 되는 자료를 찾아 정리해 줘. 읽기만 하는 조사야.",
		"",
		`질문: ${question.trim()}`,
		"",
		"규칙:",
		"- 공식 1차 자료를 먼저 본다(회사 IR · 실적 발표 · 연간 보고서 · 공시 · 정부와 기관의 통계). 뉴스와 블로그는 1차 자료를 못 찾을 때만, 그렇다고 밝히고 쓴다.",
		"- 숫자마다 단위(통화 · 단위), 해당 기간(회계연도 · 분기), 출처 URL, 그 자료의 발행일(기준일)을 함께 적는다. 값은 자료에 적힌 그대로 옮기고 계산하거나 반올림하지 않는다. 계산한 값은 따로 '계산'이라고 표시한다.",
		"- 못 찾은 것은 '못 찾음', 짐작한 것은 '추정'이라고 적는다. 지어내지 않는다. 회사가 직접 낸 수치는 '회사 발표'라고 표시한다.",
		"- 정의가 다른 숫자(예: 전체 설비투자와 AI 인프라 투자)는 섞지 말고 무엇을 센 숫자인지 한 줄씩 밝힌다.",
		"- 로그인, 가입, 구매, 결제, 문의, 파일 제출 같은 일은 하지 않는다. 열람만 한다.",
		"",
		"답의 형식(마크다운, 한국어):",
		"1. 한 줄 결론",
		"2. 표: | 항목 | 값 | 단위 | 기간 | 출처 URL | 기준일 | 비고 |",
		"3. 자료별 한두 줄 설명(무엇을 센 숫자인지, 한계)",
		"4. 못 찾음 · 추정 목록",
	].join("\n");
}

/** `aside --json` prints `{ session, outcome, answer, error }`; anything else is taken as the answer text. */
export function parseAsideJson(stdout: string): { answer: string; session: string; failed: string | null } {
	const t = stdout.trim();
	try {
		const j = JSON.parse(t) as { session?: { id?: string }; outcome?: string; answer?: string; error?: unknown };
		const err = j.error ? (typeof j.error === "string" ? j.error : JSON.stringify(j.error)) : null;
		const bad = j.outcome && j.outcome !== "completed" ? j.outcome : null;
		return { answer: (j.answer ?? "").trim(), session: j.session?.id ?? "", failed: err ?? (bad ? `끝나지 못했어요(${bad})` : null) };
	} catch {
		return { answer: t, session: "", failed: null };
	}
}

/** The CLI names the account to use when its default is not the signed-in one: `rerun with --account u1`. */
export function accountFromError(stderr: string): string | null {
	return /--account\s+(u\d+(?::\S+)?)/.exec(stderr)?.[1]?.replace(/[.,]$/, "") ?? null;
}

const clip = (s: string, n = 400) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** The CLI could not use the account: signed out, or the default is not the signed-in one. */
export class AsideAccountError extends Error {
	readonly suggested: string;
	constructor(suggested: string) {
		super(`Aside 계정이 로그인되어 있지 않아요. 설정의 「Aside 계정」에 로그인한 계정을 적어 주세요${suggested ? ` (Aside가 알려 준 값: ${suggested})` : " (예: u1)"}.`);
		this.suggested = suggested;
	}
}

const SIGNED_OUT = /not (signed|logged) in|signed out|(sign|log) ?in (first|required)|please (sign|log) ?in|aside login/i;

export interface AsideOptions extends ResearchOptions {
	/** Try the account the error names. Off: stop and let the user choose. */
	guess?: boolean;
}

/** One `aside` run with a brief of the caller's own. */
export async function runAside(prompt: string, run: Runner, o: AsideOptions): Promise<ResearchAnswer> {
	const minutes = Math.min(MAX_MINUTES, Math.max(1, Math.round(o.minutes ?? 8)));
	const attempt = async (account: string) => {
		const args = [...(account ? ["--account", account] : []), "--json", "--permission", "guard", "--timeout", `${minutes}m`, prompt];
		return run(o.exe, args, { timeoutMs: (minutes + 1) * 60_000, signal: o.signal });
	};
	let account = o.account ?? "";
	let r = await attempt(account);
	if (r.code !== 0 && !o.signal?.aborted) {
		const said = `${r.stderr}\n${r.stdout}`;
		const found = accountFromError(said);
		// stderr also carries the agent's tool log: only its end says why it stopped
		const last = `${r.stderr.slice(-600)}\n${r.stdout.slice(-600)}`;
		if (o.guess && !account && found) {
			account = found;
			r = await attempt(account);
		} else if (!o.guess && (found || SIGNED_OUT.test(last))) throw new AsideAccountError(found && found !== account ? found : "");
	}
	if (r.code !== 0) {
		const said = (r.stderr || r.stdout).trim();
		if (/timed? ?out/i.test(said.slice(-300))) throw new Error(`Aside가 ${minutes}분 안에 끝내지 못했어요. 무엇을 찾을지 더 좁혀서 다시 해 주세요.`);
		const why = (said.length > 400 ? `…${said.slice(-400)}` : said) || `종료 코드 ${r.code}`;
		throw new Error(`Aside 조사가 실패했어요: ${why}`);
	}
	const p = parseAsideJson(r.stdout);
	if (p.failed) throw new Error(`Aside 조사가 실패했어요: ${clip(p.failed)}`);
	if (!p.answer) throw new Error("Aside가 빈 답을 돌려줬어요. 질문을 더 구체적으로 적어 다시 시도해 주세요.");
	return { answer: p.answer, account, session: p.session };
}

export async function runResearch(question: string, run: Runner, o: ResearchOptions): Promise<ResearchAnswer> {
	if (!question.trim()) throw new Error("무엇을 조사할지 질문을 적어 주세요.");
	return runAside(buildResearchPrompt(question), run, { ...o, guess: true });
}

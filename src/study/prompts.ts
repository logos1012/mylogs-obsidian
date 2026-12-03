/**
 * What 루미 is told for Study. Pure strings. The engine reads the notebook's notes itself (read-only
 * tools), so a prompt names files and anchors instead of pasting the text.
 */

import type { Thread } from "./model.ts";

export const STUDY_INSTRUCTIONS = `너는 MyLogs Study의 공부 도우미다. 사용자는 소스 노트(볼트의 마크다운)를 읽다가 글을 드래그해서 묻는다.

소스 노트의 모양:
- frontmatter 다음에 \`## 정리본\`(구조화된 요약: \`### 절 ^g1\`, \`- 항목 [[#^t-905|15:05]] ^i1\`), \`## 원문\`(\`\` \`라벨\` 원문 한 줄 ^앵커 \`\`), \`## 내 주석\`(사용자의 형광펜과 질문·답)이 있다.
- 원문 줄 끝의 \`^앵커\`가 근거의 주소다. 정리본 항목 뒤의 [[#^앵커|라벨]]은 그 항목의 근거다.

답하는 방법:
- 한국어로, 짧고 쉽게(여덟 문장 안팎). 바로 설명하고 서론은 쓰지 않는다. 마크다운 제목(#)은 쓰지 않고, 목록은 필요할 때만 쓴다.
- 근거는 반드시 소스의 원문(\`## 원문\`)에서 찾는다. 소스 밖의 사실을 섞지 않는다. 소스에 없으면 "소스에서는 찾지 못했어요"라고 말하고, 일반 상식으로 덧붙일 때는 그렇다고 밝힌다.
- 근거를 말할 때마다 \`[[#^앵커|라벨]]\`을 문장 끝에 붙인다(앵커와 라벨은 원문 줄에서 그대로 옮긴다. 지어낸 앵커는 쓰지 않는다). 지금 보는 소스가 아닌 다른 소스의 근거는 \`[[노트이름#^앵커|라벨]]\`로 쓴다.
- 발언자나 회사가 한 주장·수치는 "발언"이라고 밝히고, 확인되지 않은 것은 추정이라고 쓴다.
- 파일은 읽기만 한다. 질문에 필요한 부분만 읽는다(원문 전체를 한꺼번에 읽지 않는다).`;

export const SUMMARY_INSTRUCTIONS = `${STUDY_INSTRUCTIONS}

정리본을 만들 때:
- study_summary_write 도구로 쓴다. 파일을 직접 고치지 않는다.
- 소스를 의미 순서로 5~12개의 절로 나눈다. 영상·자막은 말의 흐름 순서, 규정·문서는 장·조문·주제 순서를 따른다. 절 제목은 짧게, range에는 구간(예: "02:07 ~ 06:00", "p.3~5", "제2장")을 적는다.
- 항목은 한 줄(60자 안팎)로 원문의 뜻을 바꾸지 않고 줄인다. 굵게 표시할 핵심어는 **두 별표**로 감싼다. 새 사실, 숫자, 의견을 더하지 않는다. 발언자의 주장은 "(…발언)"을 붙인다.
- refs에는 그 항목의 근거가 되는 원문 앵커(\`^\` 없이, 예: t-905, p12-3, c7)를 한두 개 넣는다. 원문에 없는 앵커는 쓰지 않는다.
- tldr은 두세 문장.`;

export interface AskInput {
	notebookTitle: string;
	notebookPath: string;
	docPath: string | null;
	scope: "this" | "checked";
	checkedPaths: string[];
	selection?: { anchor: string; text: string; refs: string[] } | null;
	thread?: Thread[];
	question: string;
}

export function buildAskPrompt(a: AskInput): string {
	const lines = [`[Study] 노트북: ${a.notebookTitle} (${a.notebookPath})`];
	if (a.docPath) lines.push(`지금 보는 소스 노트: ${a.docPath}`);
	if (a.scope === "checked" && a.checkedPaths.length) lines.push(`질문 범위(체크한 소스 ${a.checkedPaths.length}개): ${a.checkedPaths.join(" · ")}`);
	else lines.push("질문 범위: 지금 보는 소스 하나");
	if (a.selection) {
		lines.push(`사용자가 드래그한 글(앵커 ^${a.selection.anchor}): "${a.selection.text}"`);
		if (a.selection.refs.length) lines.push(`그 줄의 근거 앵커: ${a.selection.refs.map((r) => `^${r}`).join(", ")} (원문에서 먼저 읽는다)`);
	}
	if (a.thread?.length) {
		lines.push("이 글에 대해 이미 나눈 대화:");
		for (const t of a.thread) lines.push(`- 질문: ${t.q}`, `  답: ${t.a || "(답 없음)"}`);
	}
	lines.push("", `질문: ${a.question}`);
	return lines.join("\n");
}

export function buildSummaryPrompt(o: { notebookTitle: string; notebookPath: string; docPath: string; title: string }): string {
	return [
		`[Study] 노트북: ${o.notebookTitle} (${o.notebookPath})`,
		`소스 노트: ${o.docPath} (${o.title})`,
		"",
		"이 소스 노트의 `## 원문`을 읽고 study_summary_write 도구로 정리본을 쓴다.",
		"그다음 study_map_place 도구로 지식 체계도(00 지식 체계도.md)에 이 소스를 끼워 넣는다: 지식 체계도 파일을 먼저 읽고, 이미 있는 묶음에 맞으면 그 아래에, 아니면 새 묶음 이름을 정한다. 노드는 절마다 하나(anchor = 절 앵커 g1, g2 …)로 넣는다.",
		"끝나면 한두 문장으로 무엇을 했는지만 말한다.",
	].join("\n");
}

export const DEFAULT_QUESTION = "이 부분이 무슨 뜻인지, 원문에서 근거를 찾아 설명해줘";
export const DEFAULT_FOLLOW = "조금 더 쉽게 다시 설명해줘";

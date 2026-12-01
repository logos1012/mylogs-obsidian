/** 회사 업무함 가상 데이터 — 가상 인물 김하루의 것만 (루트 AGENTS 「5」 15). */

export const WI_ROOT = "05 Project Folders/회사 업무함";
export const ONE_DIR = `${WI_ROOT}/2026/2026-12-01 독서 동아리 예산 조사`;
export const ONE_PATH = `${ONE_DIR}/독서 동아리 예산 조사.md`;
export const WEEK_DIR = `${WI_ROOT}/매주/주간 독서 모임 출석표`;
export const WEEK_PATH = `${WEEK_DIR}/주간 독서 모임 출석표.md`;
export const REG_PATH = `${WI_ROOT}/회사 업무함 Index.md`;

export const ONE_NOTE = `---
type: work-request
id: R-20261201-1
title: "독서 동아리 예산 조사"
requester: 박서연 (총무팀)
source: 그룹웨어 메일
received: 2026-12-01
due: 2026-12-04
status: 접수
series: 동아리 예산 조사
project:
updated: 2026-12-01
---

# 독서 동아리 예산 조사

## 요청 요약
- 12월 동아리 예산 집행 계획 조사. 마감 2026-12-04.

## 작성할 것
- C열: 12월 예상 집행액
- D열: 이월 예상액

## 작성 요령
- 지난 분기 취합본과 비교하며 채운다.

## 할 일
- [[03 Desk Calendar/2026/2026-12#2026-12-04]]

## 지난 건
- 없음

## 메모
- 팀명은 「독서지원팀」.

## 원문
박서연입니다. 동아리 예산 조사를 부탁드립니다.
`;

export const OLD_NOTE = ONE_NOTE.replace("R-20261201-1", "R-20260901-2").replace(/독서 동아리 예산 조사"/, "독서 동아리 예산 조사(3분기)\"").replace("received: 2026-12-01", "received: 2026-09-01").replace("due: 2026-12-04", "due: 2026-09-05").replace("status: 접수", "status: 끝");

export const WEEK_NOTE = `---
type: work-request
id: R-20261103-1
title: 주간 독서 모임 출석표
requester: 이도윤 (교육팀)
source: 그룹웨어 메일
received:
due:
status: 진행
series:
repeat: 매주
project:
updated: 2026-11-24
---

# 주간 독서 모임 출석표

## 요청 요약
- 매주 월요일 출석표 취합.

## 작성 요령
- 결석 사유는 한 줄로.

## 기록

### 2026-11-24
- 요청자: 이도윤 (교육팀)
- 마감: 2026-11-26
- 작성할 것
  - 출석 인원
- 할 일: [[03 Desk Calendar/2026/2026-11#2026-11-26]]

### 2026-11-17
- 요청자: 이도윤 (교육팀)
- 마감: 2026-11-19
`;

export const REGISTRY = `---
type: index
folder: ${WI_ROOT}
updated: 2026-12-01
---

# 회사 업무함 Index

## 기본 정보
- 팀명: 독서지원팀

## 진행 중

| id | 제목 | 요청자 | 접수 | 마감 | 상태 | series | 경로 |
|---|---|---|---|---|---|---|---|
| R-20261201-1 | 독서 동아리 예산 조사 | 박서연 (총무팀) | 2026-12-01 | 2026-12-04 | 접수 | 동아리 예산 조사 | ${ONE_DIR} |

## 매주

| id | 이름 | 요청자 | 최근 접수 | 최근 마감 | 상태 | 경로 |
|---|---|---|---|---|---|---|
| R-20261103-1 | 주간 독서 모임 출석표 | 이도윤 (교육팀) | 2026-11-24 | 2026-11-26 | 진행 | ${WEEK_DIR} |

## 끝남

| id | 제목 | 요청자 | 접수 | 마감 | 상태 | series | 경로 |
|---|---|---|---|---|---|---|---|

## 변경 기록
- 2026-12-01: 업무함 시작 (Aside)
`;

export const DESK_LINE = "- [ ] 동아리 예산 조사 제출 — 총무팀 박서연, 예산 xlsx (request:: R-20261201-1) #회사";

/** The 12월 Desk file (real skeleton) with the 12/04 line and an unrelated line. */
export function deskDec(skeleton: string): string {
	return skeleton.replace(/(### 2026-12-04\r?\n)/, `$1${DESK_LINE}\n- [ ] 14:00 독서 모임 준비\n`);
}

/** 개인 업무함 (같은 날 받은 건이라 순번을 이어 씀: R-20261201-2). */
export const P_ROOT = "05 Project Folders/개인 업무함";
export const P_DIR = `${P_ROOT}/2026/2026-12-01 방과후 수업 신청서`;
export const P_PATH = `${P_DIR}/방과후 수업 신청서.md`;
export const P_REG_PATH = `${P_ROOT}/개인 업무함 Index.md`;
export const P_NOTE = ONE_NOTE.replace("R-20261201-1", "R-20261201-2")
	.replace('title: "독서 동아리 예산 조사"', "title: 방과후 수업 신청서")
	.replace("# 독서 동아리 예산 조사", "# 방과후 수업 신청서")
	.replace("requester: 박서연 (총무팀)", "requester: 해오름초등학교")
	.replace("source: 그룹웨어 메일", "source: 앱")
	.replace("due: 2026-12-04", "due: 2026-12-05")
	.replace("series: 동아리 예산 조사", "series:");
export const P_LINE = "- [ ] 방과후 수업 신청서 제출 — 해오름초등학교, 한글 양식 (request:: R-20261201-2)";
export const P_REGISTRY = `---
type: index
folder: ${P_ROOT}
updated: 2026-12-01
---

# 개인 업무함 Index

## 기본 정보
- 이름: 김하루

## 진행 중

| id | 제목 | 요청자 | 접수 | 마감 | 상태 | series | 경로 |
|---|---|---|---|---|---|---|---|
| R-20261201-2 | 방과후 수업 신청서 | 해오름초등학교 | 2026-12-01 | 2026-12-05 | 접수 |  | ${P_DIR} |

## 매주

| id | 이름 | 요청자 | 최근 접수 | 최근 마감 | 상태 | 경로 |
|---|---|---|---|---|---|---|

## 끝남

| id | 제목 | 요청자 | 접수 | 마감 | 상태 | series | 경로 |
|---|---|---|---|---|---|---|---|

## 변경 기록
- 2026-12-01: 개인 업무함 시작 (Aside)
`;

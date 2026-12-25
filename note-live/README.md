# 생각 노트 (시험)

말로 생각을 풀면 Claude Duet이 md 파일 하나를 고치고, 휴대폰에 열어 둔 화면이 1초쯤 뒤에 그대로 바뀐다. 보기는 파일의 `view: 구조` 또는 `view: 마인드맵`이 정한다. 이 앱에는 AI가 없다. 생각을 묶는 일은 Duet이 하고, 화면은 파일을 비추기만 한다.

플러그인과 「아침 시작」 웹은 이 폴더를 모른다. `note-live/`를 지워도 나머지는 그대로다. 이 앱은 `web/server/auth.ts`와 `web/server/disk.ts`를 가져다 쓴다.

## 자리

- 홈: 앱을 열면 지금 노트와 `보관/`의 노트가 그림 카드로 나온다(`/api/home`, 읽기만). 카드 그림은 그 노트로 그린 가장 최근 그림이고, 없으면 앱이 작은 마인드맵을 그린다. 주소의 `#now`와 `#파일 이름`이 노트 하나를 가리킨다. 지난 노트는 보기만 하고, 「이어서 쓰기」를 누르면 지금 노트가 된다.
- 「이미지」 탭: 버튼을 누를 때만 노트의 제목과 목록을 힉스필드로 보내 손그림 한 장을 받는다(0.75크레딧). 「말한 그대로」는 보내지 않고, `config.json`의 `hide`에 적은 말은 바꿔서 보낸다. 그림은 `data/pictures/`에 모두 남고 앱이 지우지 않는다. 준비: `ctl.sh picture`, 맥 미니 화면에서 `ctl.sh login`.
- 「코드로 그리기」: 맥 미니의 Claude(`claude -p`, 도구 없음)가 노트의 제목과 목록을 읽고 SVG로 그린다. 모든 글자가 노트와 똑같을 때만 보여 준다(`server/sketch.ts`). 크레딧은 들지 않고 Claude 사용량을 쓴다.
- 노트: 볼트의 `11 Toolbox/생각 노트/` (`지금 노트.md`, `보관/`, `Duet 지침.md`)
- 앱: 맥 미니의 `~/note-live/`. 되돌리기 기록(최근 50개)은 `~/note-live/data/`에 있고 볼트에는 넣지 않는다.
- 127.0.0.1:17320에서만 듣고, `tailscale serve`가 HTTPS 8444로 잇는다.

## 올리기, 켜고 끄기, 지우기

```sh
note-live/ops/deploy.sh              # 만들어서 맥 미니(ssh 이름 macmini)에 올린다

# 맥 미니에서
~/note-live/ctl.sh start             # 켜기
~/note-live/ctl.sh stop              # 끄기 (다시 시작해도 꺼져 있다)
~/note-live/ctl.sh status
~/note-live/ctl.sh remove            # 끄고 폴더를 휴지통으로. 볼트의 노트는 남는다
```

## 노트 형식

```markdown
---
view: 구조
updated: 2026-01-05 07:10
---
# 제목
- 큰 갈래
  - 그 아래 생각

## 말한 그대로
- 접어서 보여 주고, 마인드맵에는 넣지 않는다
```

들여쓰기는 탭, 두 칸, 네 칸 다 된다. 번호 목록, `##` 제목, 떠도는 글, 닫히지 않은 머리말도 읽는다. 파일이 잠깐 비거나 사라지면 마지막 모습을 그대로 둔다. 머리말에 `type: mindmap`을 더하면 플러그인의 마인드맵으로도 같은 나무가 열린다. 플러그인에서 저장하면 들여쓰기가 탭으로 바뀐다.

## `note` 명령

맥 미니에서 `~/note-live/note read | write | view | keep | new | undo | list | open`. `write`는 stdin으로 받은 글로 파일 전체를 한 번에 바꾼다.

## 지키는 것

- 주인의 Tailscale 신원이 없는 요청은 모두 403. Funnel로 온 요청도 403.
- 읽고 쓰는 곳은 노트 폴더뿐이고, 앱이 고치는 것은 `지금 노트.md`와 `보관/`뿐이다. 폴더 밖을 가리키는 심볼릭 링크는 따라가지 않는다.
- 화면에서 저장할 때 그 사이 파일이 바뀌었으면 덮어쓰지 않고 알린다.
- 로그에는 노트의 글과 이름을 적지 않는다.

## 만들기, 시험

```sh
node note-live/build.mjs
npx tsc -p note-live/tsconfig.json
node --test note-live/test/*.test.ts
```

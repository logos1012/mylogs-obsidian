# 영어 공부 새벽 루틴 (`tools/english/routine/`)

맥 미니에서 매일 03:20에 한 번 돈다(LaunchAgent `com.jake.english-routine`). 볼트 형식은 `12 Flywheel/AGENTS.md` 「2-2」.

1. **받은 표현 → 카드.** `99 작업실/받은 표현.md`의 「받은 것」을 `02 산출물/내 말.md`의 서고 카드(`from:: 단축어`)로 만들고 「정리한 것」으로 옮긴다. 같은 앞면이 있으면 옮기기만 한다.
2. **내 패턴.** 단축어·물어보기·듣기 카드 2장 이상이 같은 틀을 쓰면 `02 산출물/내 패턴.md`에 틀 카드를 만든다. 새 카드가 없던 날은 AI를 부르지 않는다. 예문은 내 카드 문장 그대로다.
3. **듣기 교재.** 안 들은(`heard::` 없는) 교재가 5개 미만이면 Friends 공식 채널의 1~6분 장면으로 5개까지 채운다(`tools/listen/make.py`). 이미 있는 것, 제목과 길이가 비슷한 것, 실패했던 것, 모음집은 고르지 않는다.
4. **주간 요약.** 일요일에 `99 작업실/주간 요약/YYYY-Www.md` (지난 일~토, AI 없이 셈).

## 설치 · 돌리기

```sh
sh tools/english/routine/install.sh            # 저장소가 있는 맥에서, ssh macmini
# 맥 미니에서
~/english-routine/app/run.sh --dry-run         # 무엇을 할지 말만
~/english-routine/app/run.sh --step inbox      # inbox | patterns | lessons | weekly
~/english-routine/app/run.sh --step lessons --force-lessons 1   # 교재 하나 만들어 보기
```

끄기: `launchctl bootout gui/$(id -u)/com.jake.english-routine`

## 맥 미니에 남는 것 (`~/english-routine/`)

- `log/YYYY-MM-DD.log`, 실패는 `log/failures.log`와 맥 알림
- `backup/YYYY-MM-DD/` 그날 처음 쓰기 전의 볼트 원본
- `state.json` 틀 찾기에 쓴 카드, 교재로 골랐던 영상(실패한 것을 다시 고르려면 그 id를 지운다)

필요한 것: Homebrew `python@3.14` `yt-dlp` `ffmpeg` `whisper-cpp`, `~/whisper-models/ggml-large-v3.bin`, `claude`, `aws`. 30분이 지나면 멈춘다. 볼트는 AI 뉴스 루틴과 같은 python만 여는데, `brew upgrade`로 python이 바뀌면 macOS 허락 창이 다시 뜰 수 있다.

## 시험

```sh
python3 -m unittest discover -s tools/english/routine -v
```

임시 폴더와 지어낸 글만 쓴다(AI·유튜브·S3를 부르지 않는다).

# 듣기 교재 만들기 (`tools/listen/make.py`)

유튜브 링크를 받아 「아침 시작」 영어 「듣기」의 교재를 만든다. 플러그인 묶음(main.js)에는 들어가지 않고, 맥에서 따로 돌린다.

```sh
python3 tools/listen/make.py LINK [LINK ...]   # 링크로
python3 tools/listen/make.py --queue           # 「듣기 목록.md」의 「넣을 링크」에 적힌 것 모두
python3 tools/listen/make.py --check LINK ...  # 중복만 확인 (아무것도 받지 않음)
```

볼트는 `MYLOGS_VAULT` 환경 변수나 `--vault`로 준다.

## 하는 일 (클립 하나)

1. 링크에서 영상 id를 뽑는다 (`watch?v=`, `youtu.be`, `shorts`, `embed`, 재생목록·시간이 붙은 것도 같은 영상 하나).
2. **중복 확인.** `12 Flywheel/영어 공부/99 작업실/듣기 목록.md`에 같은 id가 있으면 `이미 있음: {제목} ({넣은 날})`이라고 하고 아무것도 받지 않는다. id는 다른데 제목이 같고 길이가 3초 안으로 같으면 `비슷한 것 있음`을 붙이되 만들기는 한다.
3. 음성만 받는다 (`yt-dlp -f bestaudio`). 영상은 받지 않는다.
4. `ffmpeg`로 m4a(AAC, 모노, 64 kbps)로 바꾼다. 1분에 약 0.5 MB.
5. 받아쓰기: `whisper-cli`(whisper.cpp) `ggml-large-v3`. 낱말마다 시각이 나온다. 문장은 구두점과 1.2초 넘는 쉼에서 끊고, 시작과 끝은 가까운 쉬는 곳(`silencedetect`)에 맞춘다.
6. 뜻과 풀이: `claude -p` 한 번(클립 하나에 한 번, 답이 빠지면 한 번 더). 문장마다 뜻·소리·패턴·뉘앙스, 클립마다 핵심 표현 5~8개. 대사는 받아쓴 그대로 두고 지어내지 않는다.
7. 점검: 문장 수, 빈 문장, 시각 순서와 음성 길이, 뜻이 빠진 문장. 걸리면 넣지 않는다.
8. 음성을 `s3://mylogs-yoonwoo/private/projects/english/listen/{id}.m4a`에 올린다 (비공개, `aws` CLI의 기본 프로필).
9. 교재 노트 `12 Flywheel/영어 공부/02 산출물/듣기/{제목} ({id}).md`를 쓴다.
10. 「듣기 목록.md」의 「교재」 끝에 한 줄을 붙이고, 「넣을 링크」에서 그 링크를 뺀다. 목록을 맨 나중에 고치므로 중간에 멈춘 클립은 다시 돌리면 된다.

임시 파일은 끝나면 지운다. 키나 임시 주소는 노트·출력 어디에도 적지 않는다.

## 필요한 것

`yt-dlp`, `ffmpeg`, `whisper-cli`와 `~/whisper-models/ggml-large-v3.bin`(`--model`로 바꿀 수 있다), `claude`, `aws`.

## 쓰는 범위

받은 음성은 혼자 공부하는 데만 쓴다. 비공개 S3에만 두고 다른 곳에 올리지 않는다.

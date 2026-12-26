#!/usr/bin/env python3
"""듣기 교재 만들기: 유튜브 링크 → 음성(S3, 비공개) + 문장별 교재(볼트 노트).

    python3 tools/listen/make.py LINK [LINK ...]      링크로
    python3 tools/listen/make.py --queue              「듣기 목록.md」의 「넣을 링크」에서
    python3 tools/listen/make.py --check LINK ...     중복만 확인 (아무것도 받지 않음)

한 클립마다: 중복 확인 → 음성만 받기(yt-dlp) → m4a 모노 64 kbps(ffmpeg) → 받아쓰기(whisper.cpp,
낱말 시각) → 문장으로 끊고 쉬는 곳에 맞추기 → 뜻·풀이(claude -p 한 번) → 점검 → S3 → 교재 노트 →
목록. 목록을 맨 나중에 고치므로, 중간에 멈춘 클립은 다시 돌리면 처음부터 다시 한다.
영상은 받지 않고, 임시 파일은 끝나면 지운다. 키나 임시 주소는 어디에도 적지 않는다.
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
from pathlib import Path

BUCKET = "mylogs-yoonwoo"
S3_PREFIX = "private/projects/english/listen/"
ELEMENT = "12 Flywheel/영어 공부"
REGISTRY = f"{ELEMENT}/99 작업실/듣기 목록.md"
LESSONS = f"{ELEMENT}/02 산출물/듣기"
MODEL = Path.home() / "whisper-models" / "ggml-large-v3.bin"
ID_RE = r"[A-Za-z0-9_-]{11}"
QUEUE_H = "## 넣을 링크"
LIST_H = "## 교재"


# ───────────────────────── 링크 · 목록 ─────────────────────────

def video_id(link: str) -> str | None:
    """watch?v= · youtu.be · shorts · embed · live, 다른 매개변수나 재생목록이 붙어 있어도 영상 하나의 id."""
    s = link.strip().strip("<>")
    if re.fullmatch(ID_RE, s):
        return s
    m = re.search(rf"(?:youtu\.be/|youtube(?:-nocookie)?\.com/(?:watch\?(?:[^\s#]*&)?v=|embed/|shorts/|live/|v/))({ID_RE})(?![A-Za-z0-9_-])", s)
    return m.group(1) if m else None


def norm_title(t: str) -> str:
    t = unicodedata.normalize("NFKC", t).lower()
    t = re.sub(r"\|\s*friends\s*$", "", t)
    return re.sub(r"[^a-z0-9가-힣]+", "", t)


def registry_skeleton(today: str) -> str:
    return "\n".join([
        "---", "type: listen-registry", f"updated: {today}", "---", "# 듣기 목록", "",
        "「아침 시작」 영어 「듣기」의 교재 목록이다. 위에서부터 하루에 하나씩 듣는다. 교재는 맥에서 `tools/listen/make.py`가 만든다(음성은 비공개 S3, 문장과 풀이는 `02 산출물/듣기/`). 형식: `12 Flywheel/AGENTS.md` 「2-2」.", "",
        "- **새 영상을 넣으려면** 아래 「넣을 링크」에 유튜브 링크를 한 줄에 하나씩 적는다(플러그인 「링크 넣기」도 여기에 적는다). 맥에서 교재를 만들면 그 줄은 지워지고 「교재」에 올라간다.",
        "- **순서를 바꾸거나 줄을 지워도 된다.** 끝낸 교재는 그 줄에 `(heard:: 날짜)`가 붙는다(그 표시를 지우면 다시 나온다).",
        "- 같은 영상은 id로 알아본다. 이미 있는 영상은 다시 받지 않는다.", "",
        QUEUE_H, "", f"{LIST_H} (0개)", "",
    ])


def parse_registry(text: str) -> tuple[list[dict], list[str]]:
    """(교재 줄들, 넣을 링크들)."""
    entries, queue, sec = [], [], ""
    for line in text.splitlines():
        if line.startswith("## "):
            sec = "queue" if line.startswith(QUEUE_H) else "list" if line.startswith(LIST_H) else ""
            continue
        if not re.match(r"\s*[-*+]\s", line):
            continue
        if sec == "queue":
            queue.append(re.sub(r"^\s*[-*+]\s+", "", line).strip())
        elif sec == "list":
            vid = video_id(line)
            if not vid:
                continue
            f = lambda k: (re.search(rf"\({k}::\s*([^)]*?)\s*\)", line) or [None, ""])[1]
            title = (re.search(r"\[([^\]]+)\]\(", line) or [None, ""])[1]
            entries.append({"id": vid, "title": title, "sec": int(f("sec") or 0), "added": f("added"), "state": f("state") or "ready"})
    return entries, queue


def entry_line(e: dict, note: str) -> str:
    title = re.sub(r"[\[\]]", "", e["title"]).strip()
    return f"- [{title}](https://youtu.be/{e['id']}) (sec:: {e['sec']}) (added:: {e['added']}) (state:: ready) [[{note[:-3]}|교재]]"


def with_entry(text: str, line: str, done_links: list[str], today: str) -> str:
    """교재 줄을 「교재」 끝에 붙이고, 그 영상의 링크를 「넣을 링크」에서 뺀다."""
    out, sec, n = [], "", 0
    lines = text.splitlines()
    for l in lines:
        if l.startswith("## "):
            sec = "queue" if l.startswith(QUEUE_H) else "list" if l.startswith(LIST_H) else ""
        if sec == "queue" and re.match(r"\s*[-*+]\s", l) and any(d in l for d in done_links):
            continue
        if sec == "list" and re.match(r"\s*[-*+]\s", l) and video_id(l):
            n += 1
        out.append(l)
    while out and not out[-1].strip():
        out.pop()
    out.append(line)
    n += 1
    out = [re.sub(rf"^{re.escape(LIST_H)}.*$", f"{LIST_H} ({n}개)", l) if l.startswith(LIST_H) else re.sub(r"^updated:.*$", f"updated: {today}", l) if l.startswith("updated:") else l for l in out]
    return "\n".join(out) + "\n"


def without_links(text: str, links: list[str]) -> str:
    out, sec = [], ""
    for l in text.splitlines():
        if l.startswith("## "):
            sec = "queue" if l.startswith(QUEUE_H) else ""
        if sec == "queue" and re.match(r"\s*[-*+]\s", l) and any(d in l for d in links):
            continue
        out.append(l)
    return "\n".join(out) + "\n"


def duplicate(vid: str, title: str, sec: int, entries: list[dict]) -> tuple[str, dict] | None:
    """("same" | "similar", 그 줄)."""
    for e in entries:
        if e["id"] == vid:
            return "same", e
    if title:
        for e in entries:
            if norm_title(e["title"]) == norm_title(title) and abs(e["sec"] - sec) <= 3:
                return "similar", e
    return None


def write_atomic(path: Path, text: str) -> None:
    """임시 파일에 다 쓰고 바꿔치기: 중간에 멈춰도 반만 쓰인 파일이 남지 않는다. 권한은 그대로 둔다."""
    fd, tmp = tempfile.mkstemp(prefix=".tmp-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
            f.write(text)
        os.chmod(tmp, path.stat().st_mode & 0o777 if path.exists() else 0o644)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


# ───────────────────────── 음성 · 받아쓰기 ─────────────────────────

def run(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw)


def meta(vid: str) -> dict:
    d = json.loads(run(["yt-dlp", "-J", "--no-warnings", "--no-playlist", "--skip-download", f"https://www.youtube.com/watch?v={vid}"]).stdout)
    title = re.sub(r"\s*\|\s*Friends\s*$", "", d.get("title") or vid).strip()
    return {"id": vid, "title": title, "sec": int(round(d.get("duration") or 0)), "channel": d.get("channel") or ""}


def fetch_audio(vid: str, tmp: Path) -> tuple[Path, Path, float]:
    src = tmp / f"{vid}.src"
    run(["yt-dlp", "-q", "--no-warnings", "--no-playlist", "-f", "bestaudio", "-o", str(src), f"https://www.youtube.com/watch?v={vid}"])
    m4a, wav = tmp / f"{vid}.m4a", tmp / f"{vid}.wav"
    run(["ffmpeg", "-v", "error", "-y", "-i", str(src), "-vn", "-ac", "1", "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart", str(m4a)])
    # the same samples the player will have, so the times fit the file that is played
    run(["ffmpeg", "-v", "error", "-y", "-i", str(m4a), "-ac", "1", "-ar", "16000", str(wav)])
    dur = float(run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(m4a)]).stdout.strip())
    src.unlink()
    return m4a, wav, dur


def words_of(wav: Path, model: Path, dur: float) -> list[dict]:
    """whisper.cpp: 낱말마다 {t0, t1, w}. 음성이 끝난 뒤의 낱말(끝 음악에서 지어낸 "Thank you." 따위)은 버린다."""
    base = wav.with_suffix("")
    # the prompt only sets the style: without it some clips come back with no punctuation at all
    run(["whisper-cli", "-m", str(model), "-f", str(wav), "-l", "en", "-ml", "1", "-sow", "-oj", "-of", str(base), "-np", "--prompt", STYLE])
    segs = json.loads(base.with_suffix(".json").read_text())["transcription"]
    out = []
    for s in segs:
        w = s["text"].strip()
        if not w or re.fullmatch(r"[\[(♪].*", w):
            continue
        if s["offsets"]["to"] / 1000 > dur + 0.5 or s["offsets"]["from"] / 1000 >= dur - 0.05:
            continue
        # a piece that is only punctuation belongs to the word before it
        if out and re.fullmatch(r"[^\w]+", w):
            out[-1]["w"] += w
            out[-1]["t1"] = s["offsets"]["to"] / 1000
            continue
        out.append({"t0": s["offsets"]["from"] / 1000, "t1": s["offsets"]["to"] / 1000, "w": w})
    return out


def silences(wav: Path) -> list[tuple[float, float]]:
    p = subprocess.run(["ffmpeg", "-v", "info", "-i", str(wav), "-af", "silencedetect=noise=-32dB:d=0.12", "-f", "null", "-"], capture_output=True, text=True)
    starts = [float(x) for x in re.findall(r"silence_start: ([0-9.]+)", p.stderr)]
    ends = [float(x) for x in re.findall(r"silence_end: ([0-9.]+)", p.stderr)]
    return list(zip(starts, ends))


STYLE = "Okay. So, here's the thing: I don't know, do you? Yeah! Well, that's great."
ABBR = {"mr.", "mrs.", "ms.", "dr.", "st.", "vs.", "jr.", "sr."}
MAX_WORDS = 22
# what whisper writes over music with no speech in it
MADE_UP = re.compile(r"amara\.org|subtitles by|thanks? for watching|^\W*$", re.I)


def sentences_of(words: list[dict], sil: list[tuple[float, float]], dur: float) -> list[dict]:
    """구두점과 긴 쉼에서 끊고, 시작과 끝을 가까운 쉬는 곳에 맞춘다(없으면 받아쓰기 시각 그대로)."""
    groups, cur = [], []
    for i, w in enumerate(words):
        cur.append(w)
        nxt = words[i + 1] if i + 1 < len(words) else None
        end = bool(re.search(r"[.?!…][\"'”’)]*$|--$", w["w"])) and w["w"].lower() not in ABBR
        gap = (nxt["t0"] - w["t1"]) if nxt else 9
        soft = len(cur) >= MAX_WORDS and bool(re.search(r"[,;:]$", w["w"]))
        if end or gap >= 1.2 or soft or not nxt:
            groups.append(cur)
            cur = []
    out = []
    for g in groups:
        if MADE_UP.search(" ".join(w["w"] for w in g)):
            continue
        s, e = g[0]["t0"], g[-1]["t1"]
        # whisper's times run a little late: the speech begins where the silence before it ends
        cand = [b for (a, b) in sil if s - 0.6 <= b <= s + 0.25]
        start = (min(cand, key=lambda b: abs(b - (s - 0.2))) - 0.03) if cand else s - 0.15
        cand = [a for (a, b) in sil if e - 0.6 <= a <= e + 0.3 and a > start + 0.2]
        stop = (min(cand, key=lambda a: abs(a - (e - 0.15))) + 0.08) if cand else e
        out.append({"from": max(0.0, start), "to": min(dur, stop), "text": " ".join(w["w"] for w in g), "snap": [bool([b for (a, b) in sil if s - 0.6 <= b <= s + 0.25]), bool(cand)]})
    # in order, never one inside the other
    for i in range(1, len(out)):
        if out[i]["from"] < out[i - 1]["from"] + 0.2:
            out[i]["from"] = out[i - 1]["from"] + 0.2
        if out[i - 1]["to"] > out[i]["from"] + 0.12:
            out[i - 1]["to"] = out[i]["from"] + 0.12
    for s in out:
        s["to"] = max(s["to"], s["from"] + 0.3)
        s["from"], s["to"] = round(s["from"], 2), round(min(dur, s["to"]), 2)
    return out


# ───────────────────────── 뜻 · 풀이 ─────────────────────────

SYSTEM = """너는 한국어 화자의 영어 듣기 코치다. 미국 시트콤 한 장면을 받아쓴 문장들을 받아, 문장마다 뜻과 풀이를 적은 교재를 만든다.
- 문장은 고치지 않는다. 새 대사를 지어내지 않는다. 받은 번호 그대로, 빠짐없이 답한다.
- ko: 자연스러운 한국어 뜻(말투를 살린 한 문장).
- sound: 실제로 어떻게 들리는지. 이어지는 소리(연음), 줄여 말하는 것(gonna, wanna, 'd, 've), 약하게 흘리는 낱말, 강세. 그 문장에 실제로 있는 것만, 한글 소리 표기와 함께 한두 문장. 딱히 없으면 "".
- pattern: 이 문장이 쓴 말의 틀이나 구동사와 그 쓰임 한 문장. 없으면 "".
- nuance: 말투와 뉘앙스(농담, 비꼼, 망설임, 격식) 한 문장. 없으면 "". 장면을 지어내지 않는다.
- 받아쓰기가 분명히 틀려 보이는 낱말이 있으면 check에 "들리는 대로는 …일 수 있음"처럼 적는다. 없으면 "".
- key: 이 장면에서 익힐 표현 5~8개. en(대사에 나온 그대로의 표현, 기본형), ko(뜻), kind("구동사" | "패턴" | "표현"), ex(그 표현이 나온 문장 번호).
- 답은 JSON 하나만. 코드 블록이나 설명을 쓰지 않는다.
{"sentences": [{"i": 1, "ko": "", "sound": "", "pattern": "", "nuance": "", "check": ""}], "key": [{"en": "", "ko": "", "kind": "", "ex": 1}]}"""


def ask_ai(title: str, sents: list[dict]) -> dict:
    prompt = f"{SYSTEM}\n\n장면: Friends 「{title}」\n\n문장:\n" + "\n".join(f"{i + 1}. {s['text']}" for i, s in enumerate(sents))
    with tempfile.TemporaryDirectory() as cwd:
        p = subprocess.run(["claude", "-p", "--output-format", "text", "--strict-mcp-config", "--tools", ""], input=prompt, capture_output=True, text=True, cwd=cwd, timeout=600)
    if p.returncode != 0:
        raise RuntimeError(f"claude -p 실패: {p.stderr.strip()[:200]}")
    t = re.sub(r"```(?:json)?", "", p.stdout)
    a, b = t.find("{"), t.rfind("}")
    if a < 0 or b < a:
        raise RuntimeError("AI 답에서 JSON을 찾지 못함")
    return json.loads(t[a:b + 1])


def flat(s) -> str:
    return re.sub(r"\s+", " ", s).strip() if isinstance(s, str) else ""


# ───────────────────────── 교재 노트 ─────────────────────────

def note_name(title: str, vid: str) -> str:
    t = re.sub(r"[\\/:*?\"<>|#^\[\]]", " ", title)
    t = re.sub(r"\s+", " ", t).strip(" .")[:80]
    return f"{t} ({vid}).md"


def lesson_text(m: dict, sents: list[dict], ai: dict, today: str, dur: float) -> str:
    by = {int(x.get("i", 0)): x for x in ai.get("sentences", []) if isinstance(x, dict)}
    out = [
        "---", "type: listen-lesson", f"id: {m['id']}", f"title: {json.dumps(m['title'], ensure_ascii=False)}",
        f"source: https://youtu.be/{m['id']}", f"seconds: {round(dur, 2)}",
        f"audio: s3://{BUCKET}/{S3_PREFIX}{m['id']}.m4a", f"added: {today}", 'transcribed: "whisper.cpp large-v3"', "---",
        f"# {m['title']}", "",
        "받아쓰기(whisper)와 AI가 만든 듣기 교재다. 줄마다 `시작초 → 끝초 | 문장`이고, 아래 들여쓴 줄이 뜻과 풀이다. 문장이나 시각을 고치면 화면에 고친 대로 나온다. 받아쓰기라 틀린 낱말이 있을 수 있다.", "",
        "## 문장", "",
    ]
    for i, s in enumerate(sents):
        x = by.get(i + 1, {})
        out.append(f"- {s['from']:g} → {s['to']:g} | {flat(s['text'])}")
        for k, word in (("ko", "뜻"), ("sound", "소리"), ("pattern", "패턴"), ("nuance", "뉘앙스"), ("check", "확인")):
            if flat(x.get(k)):
                out.append(f"  - {word}: {flat(x.get(k))}")
    out += ["", "## 핵심 표현", ""]
    for k in ai.get("key", []):
        if isinstance(k, dict) and flat(k.get("en")) and flat(k.get("ko")):
            kind = flat(k.get("kind")) if flat(k.get("kind")) in ("구동사", "패턴", "표현") else "표현"
            ex = k.get("ex")
            out.append(f"- {flat(k['en'])} — {flat(k['ko'])} (kind:: {kind})" + (f" (ex:: {int(ex)})" if isinstance(ex, int) and 1 <= ex <= len(sents) else ""))
    return "\n".join(out) + "\n"


def check(sents: list[dict], ai: dict, dur: float) -> list[str]:
    bad = []
    if len(sents) < 3:
        bad.append(f"문장이 {len(sents)}개뿐")
    for i, s in enumerate(sents):
        if not s["text"].strip():
            bad.append(f"{i + 1}번 문장이 비어 있음")
        if not (0 <= s["from"] < s["to"] <= dur + 0.05):
            bad.append(f"{i + 1}번 시각이 음성 길이 밖이거나 거꾸로: {s['from']} → {s['to']} (길이 {dur:.2f})")
        if i and s["from"] < sents[i - 1]["from"]:
            bad.append(f"{i + 1}번 시작이 앞 문장보다 이름")
    got = {int(x.get("i", 0)) for x in ai.get("sentences", []) if isinstance(x, dict) and flat(x.get("ko"))}
    miss = [i + 1 for i in range(len(sents)) if i + 1 not in got]
    if miss:
        bad.append(f"뜻이 없는 문장: {miss[:8]}")
    if not 3 <= len([k for k in ai.get("key", []) if isinstance(k, dict) and flat(k.get('en'))]) <= 10:
        bad.append("핵심 표현 개수가 3~10개가 아님")
    return bad


# ───────────────────────── 한 클립 ─────────────────────────

def make_one(link: str, vault: Path, model: Path, today: str, stats: dict, keep: Path | None, skip_similar: bool = False) -> str:
    vid = video_id(link)
    if not vid:
        return f"링크를 알아보지 못함: {link}"
    reg = vault / REGISTRY
    if not reg.exists():
        reg.parent.mkdir(parents=True, exist_ok=True)
        write_atomic(reg, registry_skeleton(today))
    entries, _ = parse_registry(reg.read_text(encoding="utf-8"))
    d = duplicate(vid, "", 0, entries)
    if d:
        write_atomic(reg, without_links(reg.read_text(encoding="utf-8"), [vid]))
        return f"이미 있음: {d[1]['title']} ({d[1]['added']})"
    m = meta(vid)
    note = ""
    d = duplicate(vid, m["title"], m["sec"], entries)
    if d and skip_similar:
        return f"비슷한 것 있어 넣지 않음: {m['title']} ({vid}) ↔ {d[1]['title']} ({d[1]['id']})"
    if d:
        note = f" · 비슷한 것 있음: {d[1]['title']} ({d[1]['id']}, {d[1]['added']})"
    with tempfile.TemporaryDirectory(prefix="mylogs-listen-") as t:
        tmp = Path(t)
        m4a, wav, dur = fetch_audio(vid, tmp)
        t0 = datetime.datetime.now()
        words = words_of(wav, model, dur)
        stats["whisper_sec"] += (datetime.datetime.now() - t0).total_seconds()
        stats["audio_sec"] += dur
        sents = sentences_of(words, silences(wav), dur)
        if len(sents) < 3 or sum(len(x["text"].split()) for x in sents) / len(sents) > 30:
            return f"받아쓰기가 문장으로 끊기지 않음, 넣지 않음: {m['title']} ({vid}): 문장 {len(sents)}개"
        ai = ask_ai(m["title"], sents)
        stats["ai_calls"] += 1
        bad = check(sents, ai, dur)
        if bad:
            # once more: an answer that left sentences out is asked again
            ai = ask_ai(m["title"], sents)
            stats["ai_calls"] += 1
            bad = check(sents, ai, dur)
        if bad:
            return f"점검에서 걸림, 넣지 않음: {m['title']} ({vid}): " + "; ".join(bad)
        run(["aws", "s3", "cp", str(m4a), f"s3://{BUCKET}/{S3_PREFIX}{vid}.m4a", "--content-type", "audio/mp4", "--only-show-errors"])
        stats["bytes"] += m4a.stat().st_size
        if keep:
            keep.mkdir(parents=True, exist_ok=True)
            shutil.copy(wav, keep / wav.name)
            (keep / f"{vid}.words.json").write_text(json.dumps(words), encoding="utf-8")
    name = note_name(m["title"], vid)
    path = vault / LESSONS / name
    path.parent.mkdir(parents=True, exist_ok=True)
    write_atomic(path, lesson_text(m, sents, ai, today, dur))
    e = {"id": vid, "title": m["title"], "sec": int(round(dur)), "added": today}
    write_atomic(reg, with_entry(reg.read_text(encoding="utf-8"), entry_line(e, f"{LESSONS}/{name}"), [vid], today))
    return f"만듦: {m['title']} ({vid}) · 문장 {len(sents)}개 · {dur:.0f}초{note}"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("links", nargs="*")
    ap.add_argument("--queue", action="store_true", help="「듣기 목록.md」의 「넣을 링크」를 읽는다")
    ap.add_argument("--check", action="store_true", help="중복만 확인하고 아무것도 받지 않는다")
    ap.add_argument("--vault", default=os.environ.get("MYLOGS_VAULT", ""))
    ap.add_argument("--model", default=str(MODEL))
    ap.add_argument("--keep", default="", help="점검용: 받아쓴 낱말과 wav를 이 폴더에 남긴다")
    a = ap.parse_args()
    vault = Path(a.vault)
    if not a.vault or not (vault / ELEMENT).is_dir():
        print("볼트를 찾지 못했어요. --vault 또는 MYLOGS_VAULT를 주세요.", file=sys.stderr)
        return 2
    today = datetime.date.today().isoformat()
    links = list(a.links)
    reg = vault / REGISTRY
    if a.queue and reg.exists():
        links += parse_registry(reg.read_text(encoding="utf-8"))[1]
    if not links:
        print("링크가 없어요.")
        return 0
    if a.check:
        entries = parse_registry(reg.read_text(encoding="utf-8"))[0] if reg.exists() else []
        for l in links:
            vid = video_id(l)
            d = duplicate(vid, "", 0, entries) if vid else None
            print(f"{l}\n  → " + ("링크를 알아보지 못함" if not vid else f"이미 있음: {d[1]['title']} ({d[1]['added']})" if d else f"새 영상 ({vid})"))
        return 0
    for tool in ("yt-dlp", "ffmpeg", "ffprobe", "whisper-cli", "claude", "aws"):
        if not shutil.which(tool):
            print(f"{tool}가 없어요.", file=sys.stderr)
            return 2
    if not Path(a.model).exists():
        print(f"받아쓰기 모델이 없어요: {a.model}", file=sys.stderr)
        return 2
    stats = {"ai_calls": 0, "bytes": 0, "whisper_sec": 0.0, "audio_sec": 0.0}
    fails = 0
    for l in links:
        try:
            msg = make_one(l, vault, Path(a.model), today, stats, Path(a.keep) if a.keep else None)
        except subprocess.CalledProcessError as e:
            msg = f"실패: {l}: {' '.join(e.cmd[:2])}: {(e.stderr or '').strip()[-200:]}"
        except Exception as e:  # noqa: BLE001
            msg = f"실패: {l}: {e}"
        fails += msg.startswith(("실패", "점검", "링크를"))
        print(msg, flush=True)
    print(f"— AI 호출 {stats['ai_calls']}번 · 올린 음성 {stats['bytes'] / 1e6:.1f} MB · 받아쓰기 {stats['whisper_sec']:.0f}초 (음성 {stats['audio_sec']:.0f}초)")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())

import datetime
import tempfile
import unicodedata
import unittest
from pathlib import Path
from unittest import mock

import routine as R

DAY = "2030-01-06"
MINE = """---
type: english-deck
deck: 내 말
updated: 2030-01-01
---
# 내 말

## 2030-01

- 결국 밤을 새웠어 (card:: E-20300101-1) (learned:: 2030-01-01) (step:: 1) (next:: 2030-01-09) (from:: 물어보기)
  - I ended up staying up all night.
- 옛 카드 (card:: E-20300101-2) (from:: 영어 학습 2029-01-01)
  - An old one.
"""
INBOX = """---
type: english-inbox
---
# 받은 표현

## 받은 것
- 결국 집에 걸어갔어 (at:: 2030-01-05 22:10)
- 결국 밤을 새웠어. (at:: 2030-01-05 22:11)
- call it a day (at:: 2030-01-05 22:12)

## 정리한 것
"""
LINE = "- [{t}](https://youtu.be/{i}) (sec:: {s}) (added:: 2030-01-01) (state:: ready) [[x|교재]]"


def registry(*lines):
    return "---\ntype: listen-registry\n---\n## 넣을 링크\n- https://youtu.be/QUEUED00000\n\n## 교재 (%d개)\n" % len(lines) + "\n".join(lines) + "\n"


def clip(i, title, sec=120):
    return {"id": i, "title": title, "sec": sec}


def fake_ai(prompt):
    if "patterns" in prompt:
        return {"patterns": [
            {"frame": "I ended up ~ing", "ko": "결국 ~했어", "tip": "뒤는 -ing", "ids": ["E-20300101-1", f"E-20300106-1", "E-9"]},
            {"frame": "made up ~", "ko": "지어낸 ~", "tip": "", "ids": ["E-9", "E-8"]},
        ]}
    return {"items": [
        {"i": 1, "kind": "ko", "en": "I ended up walking home.", "words": ["end up — 결국 ~하다"], "example": {"en": "We ended up late.", "ko": "결국 늦었어."}, "tip": "-ing"},
        {"i": 2, "kind": "en", "en": "call it a day", "ko": "오늘은 여기까지 하다", "words": [], "example": {}, "tip": ""},
    ]}


class Pick(unittest.TestCase):
    def test_duplicates_failures_and_compilations_are_left_out(self):
        reg = registry(LINE.format(t="Joey Buys a Boat", i="AAAAAAAAAAA", s=120))
        got = R.pick([
            clip("AAAAAAAAAAA", "Other | Friends"),                    # 같은 id
            clip("QUEUED00000", "Queued | Friends"),                   # 넣을 링크에 있음
            clip("BBBBBBBBBBB", "Joey Buys a Boat | Friends", 122),    # 같은 제목, 비슷한 길이
            clip("CCCCCCCCCCC", "Joey Buys A Boat! | Friends", 118),
            clip("DDDDDDDDDDD", "Failed Before | Friends"),
            clip("EEEEEEEEEEE", "The Ones with Snow | Friends"),
            clip("FFFFFFFFFFF", "Top 10 Fights | Friends"),
            clip("GGGGGGGGGGG", "17 Times They Lied | Friends"),
            clip("HHHHHHHHHHH", "Too Short | Friends", 59),
            clip("IIIIIIIIIII", "Too Long | Friends", 361),
            clip("JJJJJJJJJJJ", "No Suffix"),
            clip("KKKKKKKKKKK", "Joey Buys a Boat | Friends", 200),    # 길이가 달라 다른 장면
            clip("LLLLLLLLLLL", "Ross Moves In | Friends"),
            clip("MMMMMMMMMMM", "Ross Moves In | Friends"),            # 후보끼리 겹침
            clip("NNNNNNNNNNN", "Everyone Screams at Ross | Friends"),
        ], reg, {"DDDDDDDDDDD"})
        self.assertEqual([c["id"][0] for c in got], ["K", "L", "N"])

    def test_wanted_counts_only_unheard(self):
        ids = [ch * 11 for ch in "ABCDEF"]
        lines = [LINE.format(t=i, i=i, s=60) for i in ids]
        self.assertEqual(R.wanted(registry(*lines), 0), 0)  # heard가 없으면 전부 안 들은 것
        heard = [l + " (heard:: 2030-01-02)" for l in lines[:3]] + lines[3:]
        self.assertEqual(R.unheard(registry(*heard)), 3)
        self.assertEqual(R.wanted(registry(*heard), 0), 2)
        self.assertEqual(R.wanted(registry(), 4), 1)  # 하루 5개까지


class Text(unittest.TestCase):
    def test_insert_only_adds_lines(self):
        for text in (MINE, MINE.rstrip("\n"), MINE.replace("\n", "\r\n"), MINE + "\n## 2030-02\n\n- x\n"):
            out = R.insert_into_month(text, DAY, ["- 새 (card:: E-1)", "  - new"])
            left = [l for l in out.splitlines() if l not in ("- 새 (card:: E-1)", "  - new")]
            self.assertEqual(left, text.splitlines())
        self.assertIn("## 2030-03", R.insert_into_month(MINE, "2030-03-01", ["- a"]))

    def test_move_keeps_lines_that_arrived_meanwhile(self):
        items = R.inbox_items(INBOX)
        later = INBOX.replace("\n## 정리한 것", "- 나중에 온 것 (at:: 2030-01-06 03:20)\n\n## 정리한 것")
        out = R.move_inbox(later, [(items[0]["raw"], "E-1")])
        self.assertEqual([i["text"] for i in R.inbox_items(out)], ["결국 밤을 새웠어.", "call it a day", "나중에 온 것"])
        self.assertIn("- 결국 집에 걸어갔어 (at:: 2030-01-05 22:10) (card:: E-1)", out.split("## 정리한 것")[1])

    def test_english_input_keeps_the_english_on_the_back(self):
        front, back, _ = R.card_from_ai("call it a day", {"kind": "en", "en": "changed", "ko": "그만하다"})
        self.assertEqual((front, back), ("그만하다", "call it a day"))
        self.assertIsNone(R.card_from_ai("안녕", {"kind": "ko", "en": ""}))

    def test_patterns_need_two_real_cards_and_add_up_to_three_examples(self):
        sources = {i: {"id": i, "front": f"뜻{i}", "back": b} for i, b in
                   [("a", "I ended up crying."), ("b", "We end up late."), ("c", "I ended up asleep."), ("d", "It ended up fine."), ("e", "No match here.")]}
        ans = lambda ids: {"patterns": [{"frame": "end up ~ing", "ko": "결국 ~하다", "ids": ids}]}
        self.assertEqual(R.valid_patterns(ans(["a", "e", "zzz"]), sources), [])
        found = R.valid_patterns(ans(["a", "b"]), sources)
        text, _ = R.apply_patterns(None, "", found, sources, DAY, 1)
        text = text.replace("(from:: 내 패턴 2030-01-06)", "(learned:: 2030-01-07) (step:: 1) (next:: 2030-01-10) (from:: 내 패턴 2030-01-06)")
        more, _ = R.apply_patterns(text, "", R.valid_patterns(ans(["c", "d"]), sources), sources, DAY, 2)
        card = R.parse_cards(more)[0]
        self.assertEqual(sum(n.startswith("예:") for n in card["notes"]), 3)
        self.assertEqual(card["fields"]["step"], "1")
        self.assertEqual([l for l in more.splitlines() if "I ended up asleep" not in l], text.splitlines())
        base = "- x (card:: E-1)\n  - end up ~ing\n"
        self.assertEqual(R.apply_patterns(None, base, found, sources, DAY, 1), (None, []))

    def test_week_is_the_seven_days_before_sunday(self):
        self.assertEqual(R.week_of(datetime.date(2030, 1, 6)), ("2030-W01", "2029-12-30", "2030-01-05"))
        t = R.weekly_text(datetime.date(2030, 1, 6), {"내 말": MINE}, registry())
        self.assertIn("## 익힌 카드 (1장)", t)
        self.assertNotIn("들은 프렌즈", t)


class Whole(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.vault, self.home = Path(t.name) / "vault", Path(t.name) / "home"
        for rel, text in ((R.MINE, MINE), (R.INBOX, INBOX), (R.make.REGISTRY, registry())):
            (self.vault / rel).parent.mkdir(parents=True, exist_ok=True)
            (self.vault / rel).write_text(text, encoding="utf-8")

    def run_it(self, *extra):
        with mock.patch.object(R, "ask_json", side_effect=fake_ai) as ai, mock.patch.object(R.datetime, "date", wraps=datetime.date) as d:
            d.today.return_value = datetime.date(2030, 1, 6)
            rc = R.main(["--vault", str(self.vault), "--home", str(self.home), "--step", "inbox", "--step", "patterns", *extra])
        return rc, ai.call_count

    def read(self, rel):
        return (self.vault / rel).read_text(encoding="utf-8")

    def test_decomposed_file_names_are_still_the_same_decks(self):
        p = self.vault / R.MINE
        p.rename(p.with_name(unicodedata.normalize("NFD", p.name)))
        self.assertIn("내 말", R.Run(self.vault, self.home, True).decks())

    def test_dry_run_writes_nothing(self):
        before = self.read(R.MINE), self.read(R.INBOX)
        self.assertEqual(self.run_it("--dry-run"), (0, 0))
        self.assertEqual((self.read(R.MINE), self.read(R.INBOX)), before)

    def test_inbox_to_cards_to_pattern_once(self):
        self.assertEqual(self.run_it(), (0, 2))
        mine = self.read(R.MINE)
        self.assertIn("- 결국 집에 걸어갔어 (card:: E-20300106-1) (from:: 단축어)\n  - I ended up walking home.", mine)
        self.assertIn("- 오늘은 여기까지 하다 (card:: E-20300106-2) (from:: 단축어)\n  - call it a day", mine)
        self.assertEqual(R.inbox_items(self.read(R.INBOX)), [])
        self.assertIn("22:11) (card:: E-20300101-1)", self.read(R.INBOX))
        self.assertIn("  - 근거: E-20300101-1, E-20300106-1", self.read(R.PATTERNS))
        self.assertIn("(card:: E-20300106-3)", self.read(R.PATTERNS))
        self.assertEqual((self.home / "backup" / DAY / R.MINE).read_text(encoding="utf-8"), MINE)
        before = self.read(R.MINE), self.read(R.PATTERNS)
        self.assertEqual(self.run_it(), (0, 0))  # 새 카드가 없으면 AI를 부르지 않는다
        self.assertEqual((self.read(R.MINE), self.read(R.PATTERNS)), before)


if __name__ == "__main__":
    unittest.main()

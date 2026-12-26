#!/bin/zsh
# 영어 공부 새벽 루틴. 인자는 routine.py로 그대로 간다 (--dry-run, --step …).
# 이 셸은 볼트를 읽지 않는다: 볼트는 AI 뉴스 루틴에서 이미 허락받은 Homebrew python만 연다.
export LANG=ko_KR.UTF-8 PYTHONDONTWRITEBYTECODE=1
ROOT=$HOME/english-routine
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
# 혼자 도는 루틴용 로그인 토큰(AI 뉴스 루틴과 같은 것). 없으면 평소 로그인을 쓴다
[ -s "$HOME/.claude/routine-token" ] && export CLAUDE_CODE_OAUTH_TOKEN="$(tr -d '[:space:]' < "$HOME/.claude/routine-token")"
PY=/opt/homebrew/opt/python@3.14/bin/python3.14
LOG=$ROOT/log/$(date +%F).log
mkdir -p $ROOT/log
# 30분 제한은 routine.py가 지킨다. 볼트를 읽다 허락 창에 걸려 그것도 안 통할 때를 위해 1분 뒤 강제로 멈춘다
/usr/bin/caffeinate -i perl -e 'alarm 1860; exec @ARGV' $PY $ROOT/app/routine.py "$@" 2>&1 | tee -a "$LOG"
RC=${pipestatus[1]}
# 3 = 이미 돌고 있음
if (( RC && RC != 3 )); then
  print -r -- "$(date '+%F %T') rc=$RC 자세한 것: $LOG" >> $ROOT/log/failures.log
  /usr/bin/osascript -e 'display notification "실패했어요. ~/english-routine/log 를 확인해 주세요." with title "영어 루틴 실패"' >/dev/null 2>&1
fi
exit $RC

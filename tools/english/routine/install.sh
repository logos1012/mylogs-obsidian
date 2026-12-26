#!/bin/sh
# 맥 미니에 설치(다시 돌리면 덮어쓴다). 저장소가 있는 맥에서:
#   sh tools/english/routine/install.sh [ssh 호스트=macmini]
# 다른 주소로 붙어야 하면 SSH_OPTS="-o HostName=… -o HostKeyAlias=…"
set -eu
HOST=${1:-macmini}
DIR=$(cd "$(dirname "$0")" && pwd)
LABEL=com.jake.english-routine
remote() { ssh -o BatchMode=yes ${SSH_OPTS:-} "$HOST" "$@"; }

remote 'mkdir -p ~/english-routine/app ~/english-routine/log ~/Library/LaunchAgents'
scp -q -o BatchMode=yes ${SSH_OPTS:-} "$DIR/routine.py" "$DIR/run.sh" "$DIR/../../listen/make.py" "$HOST:english-routine/app/"
remote "chmod +x ~/english-routine/app/run.sh
cat > ~/Library/LaunchAgents/$LABEL.plist <<PLIST
<?xml version=\"1.0\" encoding=\"UTF-8\"?>
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">
<plist version=\"1.0\"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>\$HOME/english-routine/app/run.sh</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>20</integer></dict>
  <key>StandardOutPath</key><string>\$HOME/english-routine/log/launchd.out.log</string>
  <key>StandardErrorPath</key><string>\$HOME/english-routine/log/launchd.err.log</string>
</dict></plist>
PLIST
launchctl bootout gui/\$(id -u)/$LABEL 2>/dev/null; launchctl bootstrap gui/\$(id -u) ~/Library/LaunchAgents/$LABEL.plist && echo 설치함: $LABEL 매일 03:20"

#!/bin/zsh
# 「생각 노트」를 이 맥(맥 미니)에서 켜고 끄고 지운다. 노트가 든 볼트 폴더와 다른 것은 건드리지 않는다.
#   ctl.sh install | start | stop | status | picture | login | remove
set -eu
export PATH=/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin

DIR=$HOME/note-live
LABEL=com.jake.note-live
PLIST=$HOME/Library/LaunchAgents/$LABEL.plist
PORT=${NOTE_LIVE_PORT:-17320}
HTTPS=${NOTE_LIVE_HTTPS:-8444}
FOLDER=${NOTE_LIVE_FOLDER:-$HOME/webdav-root/MyLogs/11 Toolbox/생각 노트}
ME=gui/$(id -u)

loaded() { launchctl print $ME/$LABEL >/dev/null 2>&1 }
# 이 앱이 만든 주소일 때만 참: 다른 것이 그 포트를 쓰면 손대지 않는다
ours() { tailscale serve status --json | /usr/bin/python3 -c "
import json,sys
w=(json.load(sys.stdin) or {}).get('Web') or {}
h=[v.get('Handlers') or {} for k,v in w.items() if k.endswith(':$HTTPS')]
sys.exit(0 if h and all(x.get('Proxy')=='http://127.0.0.1:$PORT' for y in h for x in y.values()) else 1 if h else 2)" }

start() {
	[[ -f $PLIST ]] || { echo "먼저 install을 해 주세요."; exit 1 }
	launchctl enable $ME/$LABEL
	loaded || launchctl bootstrap $ME $PLIST
	local s=0; ours || s=$?
	(( s == 1 )) && { echo "$HTTPS 포트를 다른 것이 쓰고 있어요. 그대로 두었어요."; exit 1 }
	(( s == 2 )) && tailscale serve --bg --https=$HTTPS http://127.0.0.1:$PORT >/dev/null
	echo "켰어요: $(/usr/bin/python3 -c "import json;print(json.load(open('$DIR/config.json'))['origin'])")/"
}
stop() {
	if ours; then tailscale serve --https=$HTTPS off >/dev/null; fi
	if loaded; then launchctl bootout $ME/$LABEL; fi
	launchctl disable $ME/$LABEL # 다시 로그인해도 뜨지 않게
	echo "껐어요. 다시 켜려면: $DIR/ctl.sh start"
}
install() {
	[[ -d $FOLDER ]] || { echo "노트 폴더가 없어요: $FOLDER"; exit 1 }
	mkdir -p -m 700 $DIR $DIR/data $DIR/logs
	chmod 700 $DIR
	[[ -f $DIR/server.mjs ]] || { echo "$DIR 에 파일이 없어요."; exit 1 }
	if ! [[ -f $DIR/config.json ]] && lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then echo "$PORT 포트를 다른 것이 쓰고 있어요."; exit 1; fi
	# 주인의 로그인과 주소는 이 맥에서 읽어 이 맥에만 적는다 (화면에도 찍지 않는다)
	(umask 077; tailscale status --json | /usr/bin/python3 -c "
import json,sys,os
s=json.load(sys.stdin); me=s['Self']
owner=s['User'][str(me['UserID'])]['LoginName']
assert '@' in owner
old={}
p='$DIR/config.json'
if os.path.exists(p): old=json.load(open(p))
old.update(owner=owner,origin='https://'+me['DNSName'].rstrip('.')+':$HTTPS',folder=os.path.realpath('$FOLDER'),port=$PORT,data='$DIR/data')
json.dump(old,open(p,'w'),ensure_ascii=False,indent=1)")
	chmod 600 $DIR/config.json
	cat > $PLIST <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>$(command -v node)</string><string>$DIR/server.mjs</string></array>
<key>WorkingDirectory</key><string>$DIR</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>10</integer>
<key>ProcessType</key><string>Background</string>
<key>StandardOutPath</key><string>$DIR/logs/out.log</string>
<key>StandardErrorPath</key><string>$DIR/logs/err.log</string>
</dict></plist>
P
	plutil -lint -s $PLIST
	# 새 파일로 바꾼 뒤에는 다시 띄운다
	if loaded; then launchctl kickstart -k $ME/$LABEL; fi
	start
}
status() {
	if loaded; then echo "서버: 켜짐 ($(launchctl print $ME/$LABEL | awk '/^\tstate =/{print $3}'))"; else echo "서버: 꺼짐"; fi
	if ours; then echo "주소: 열림 ($HTTPS → $PORT)"; else echo "주소: 닫힘"; fi
	loaded && curl -s -o /dev/null -m 5 -w '신원 없는 요청: %{http_code} (403이 정상)\n' http://127.0.0.1:$PORT/ || true
}
# 「이미지」 탭이 쓰는 힉스필드 명령을 이 폴더 안에만 넣는다. 로그인은 사람이 한다.
picture() {
	[[ -d $DIR ]] || { echo "먼저 install을 해 주세요."; exit 1 }
	mkdir -p $DIR/hf
	npm install --prefix $DIR/hf --no-fund --no-audit --loglevel=error @higgsfield/cli@1.1.26
	echo "로그인: $DIR/ctl.sh login (이 맥의 화면에서)"
}
login() {
	local hf=$DIR/hf/node_modules/.bin/higgsfield id
	[[ -x $hf ]] || { echo "먼저 picture를 해 주세요."; exit 1 }
	$hf auth login
	# 크레딧을 쓸 자리가 하나뿐이면 그것으로, 여럿이면 사람이 고른다
	if [[ ! -s $HOME/.config/higgsfield/config.json ]]; then
		id=$($hf workspace list --no-color | grep -oE '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}' | sort -u)
		if [[ $(echo "$id" | wc -l) -eq 1 && -n $id ]]; then $hf workspace set $id; else echo "골라 주세요: $hf workspace list, 그다음 $hf workspace set <ID>"; fi
	fi
}
remove() {
	stop >/dev/null
	if [[ -f $PLIST ]]; then unlink $PLIST; fi
	launchctl enable $ME/$LABEL # 꺼 둔 표시도 남기지 않는다
	# 되돌리기 기록(data/)도 함께 휴지통으로: 되돌릴 수 있게 지우지 않고 옮긴다
	if [[ -d $DIR ]]; then mv $DIR "$HOME/.Trash/note-live $(date +%Y%m%d-%H%M%S)"; fi
	echo "지웠어요. 폴더는 휴지통에 있어요. 볼트의 노트는 그대로예요."
}
case ${1:-} in install|start|stop|status|picture|login|remove) $1;; *) echo "ctl.sh install | start | stop | status | picture | login | remove"; exit 1;; esac

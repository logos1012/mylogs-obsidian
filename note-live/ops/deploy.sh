#!/bin/zsh
# 만들어서 맥 미니에 올린다: note-live/ops/deploy.sh [ssh 이름]
set -eu
cd "$(dirname "$0")/../.."
HOST=${1:-macmini}
node note-live/build.mjs
ssh -n -o BatchMode=yes $HOST 'mkdir -p -m 700 ~/note-live/public'
scp -q -o BatchMode=yes note-live/dist/{server.mjs,note.mjs,ctl.sh,note} $HOST:note-live/
scp -q -o BatchMode=yes note-live/dist/public/* $HOST:note-live/public/
ssh -n -o BatchMode=yes $HOST 'chmod 700 ~/note-live/ctl.sh ~/note-live/note; ~/note-live/ctl.sh install; sleep 2; ~/note-live/ctl.sh status'

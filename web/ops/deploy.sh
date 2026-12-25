#!/bin/zsh
# 만들어서 맥 미니에 올린다: web/ops/deploy.sh [ssh 이름]
set -eu
cd "$(dirname "$0")/../.."
HOST=${1:-macmini}
node web/build.mjs
ssh -n -o BatchMode=yes $HOST 'mkdir -p -m 700 ~/morning-web/public'
scp -q -o BatchMode=yes web/dist/server.mjs web/dist/ctl.sh $HOST:morning-web/
scp -q -o BatchMode=yes web/dist/public/* $HOST:morning-web/public/
ssh -n -o BatchMode=yes $HOST 'chmod 700 ~/morning-web/ctl.sh; ~/morning-web/ctl.sh install; sleep 2; ~/morning-web/ctl.sh status'

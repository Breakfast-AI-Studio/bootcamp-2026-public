#!/bin/sh
# prototype-video の video.mjs を、この Mac で動く設定を足して呼ぶ
# 使い方: sh video-run.sh <リポジトリの場所> <setup|key|new|shoot|voice|render> [名前] [--draft]
here=$(cd "$(dirname "$0")" && pwd) || exit 1
[ $# -ge 2 ] || { echo "使い方: sh video-run.sh <リポジトリの場所> <命令> [名前]" >&2; exit 1; }
cd "$1" || exit 1
shift
tool=.claude/skills/prototype-video/scripts/video.mjs
[ -f "$tool" ] || { echo "prototype-video スキルが見つかりません: $PWD/$tool" >&2; exit 1; }
[ -x video-work/.node/bin/node ] && PATH="$PWD/video-work/.node/bin:$PATH"
command -v node >/dev/null || { echo "Node.js が見つかりません" >&2; exit 1; }
[ "$(uname)" = Darwin ] && NODE_OPTIONS="--require=\"$here/gpu-fix.cjs\""
export PATH NODE_OPTIONS
exec node "$tool" "$@"

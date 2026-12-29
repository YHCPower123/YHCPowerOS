#!/bin/bash
# 把 site-publish.py（YHC_HOLD=1）做好的测试服桌面程序放到两个网站。先传 Gitee，传好了才在两边公布新版本：
# 国内服务器连 GitHub 常断，只有 GitHub 有新版本时，在总后台生成桌面端会中断。
set -euo pipefail
name=desktop-testing
here=$(dirname "$0")
git rev-parse -q --verify "refs/publish/$name" >/dev/null || exit 0 # 没有签名密钥，这次没有发布
gitee=
if [ -n "${GITEE_TOKEN:-}" ]; then
  bash "$here/gitee-sync.sh" "$name" &
  gitee=$!
  # 一般 5 到 15 分钟。超过一小时就先在 GitHub 公布，Gitee 接着传
  for ((at = 0; at < ${YHC_GITEE_WAIT:-3600}; at += 5)); do
    kill -0 "$gitee" 2>/dev/null || break
    sleep 5
  done
else
  echo "::warning::没有设置 GITEE_TOKEN，请在 Gitee 仓库页面点同步按钮"
fi
git push -q --force origin "refs/publish/$name:refs/heads/$name"
git push -q --force origin "refs/publish/$name-info:refs/heads/$name-info"
[ -z "$gitee" ] || { wait "$gitee" && bash "$here/gitee-sync.sh" "$name-info"; }

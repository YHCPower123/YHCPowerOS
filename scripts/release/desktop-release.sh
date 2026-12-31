#!/bin/bash
# 把 site-publish.py（YHC_HOLD=1）做好的测试服桌面程序放到两个网站。先传 Gitee，传好了才在两边公布新版本：
# 国内服务器连 GitHub 常断，只有 GitHub 有新版本时，在总后台生成桌面端会中断。
# 先传的是 -small：只有和前几版的差异，服务器自己合成完整的程序。完整的程序公布以后由 sync-gitee.yml 另外传，给隔了很多版和第一次安装的服务器用，不耽误下一版。
set -euo pipefail
name=desktop-testing
here=$(dirname "$0")
git rev-parse -q --verify "refs/publish/$name" >/dev/null || exit 0 # 没有签名密钥，这次没有发布
first=$name
if git rev-parse -q --verify "refs/publish/$name-small" >/dev/null; then first=$name-small; fi
gitee=
if [ -n "${GITEE_TOKEN:-}" ]; then
  bash "$here/gitee-sync.sh" "$first" &
  gitee=$!
  # 一般 5 到 15 分钟。超过一小时就先在 GitHub 公布，Gitee 接着传
  for ((at = 0; at < ${YHC_GITEE_WAIT:-3600}; at += 5)); do
    kill -0 "$gitee" 2>/dev/null || break
    sleep 5
  done
else
  echo "::warning::没有设置 GITEE_TOKEN，请在 Gitee 仓库页面点同步按钮"
fi
# 以前的几版只留在 GitHub
git push -q --force origin "refs/publish/$name-kept:refs/heads/$name-kept"
git push -q --force origin "refs/publish/$name:refs/heads/$name"
if [ "$first" != "$name" ]; then git push -q --force origin "refs/publish/$first:refs/heads/$first"; fi
git push -q --force origin "refs/publish/$name-info:refs/heads/$name-info"
[ -z "$gitee" ] || { wait "$gitee" && bash "$here/gitee-sync.sh" "$name-info"; }

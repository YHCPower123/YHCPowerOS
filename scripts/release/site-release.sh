#!/bin/bash
# 把 site-publish.py（YHC_HOLD=1）做好的测试服网站放到两个网站。先传 Gitee，传好了才在两边公布新版本：
# 国内服务器连 GitHub 常断，只有 GitHub 有新版本时点更新，多半下载不完。
set -euo pipefail
name=site-testing
here=$(dirname "$0")
git rev-parse -q --verify "refs/publish/$name" >/dev/null || exit 0 # 没有签名密钥，这次没有发布
first=("$name")
# 运行环境变了，新版本就离不开它
if git rev-parse -q --verify refs/publish/site-runtime >/dev/null; then first=(site-runtime "$name"); fi
gitee=
if [ -n "${GITEE_TOKEN:-}" ]; then
  bash "$here/gitee-sync.sh" "${first[@]}" &
  gitee=$!
  # 一般几分钟。超过半小时就先在 GitHub 公布，Gitee 接着传
  for ((at = 0; at < ${YHC_GITEE_WAIT:-1800}; at += 5)); do
    kill -0 "$gitee" 2>/dev/null || break
    sleep 5
  done
else
  echo "::warning::没有设置 GITEE_TOKEN，Gitee 上没有这个版本"
fi
# 说明新版本的 -info 放最后
for branch in site-speed "${first[@]}" "$name-info"; do
  if git rev-parse -q --verify "refs/publish/$branch" >/dev/null; then git push -q --force origin "refs/publish/$branch:refs/heads/$branch"; fi
done
[ -z "$gitee" ] || { wait "$gitee" && bash "$here/gitee-sync.sh" "$name-info" main site-speed site-runtime; }

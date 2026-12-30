#!/bin/bash
# 把 main 和发布分支原样同步到 Gitee，提交号和 GitHub 相同。令牌从环境变量 GITEE_TOKEN 读取，不写进地址和日志。
set -euo pipefail
target=${YHC_GITEE:-https://gitee.com/yhcpower/YHCPowerOS.git}
# 发布信息放在它写到的版本后面。运行环境最大、很少变化，放在最后：传得慢也不耽误更新，服务器缺它时会从 GitHub 取
branches=(main site-speed site-testing site-testing-info site site-info site-runtime)
# 桌面程序由 publish-desktop.yml 自己同步：测试服见 desktop-release.sh，正式服 bash gitee-sync.sh desktop desktop-info
[ $# = 0 ] || branches=("$@")
# 同样大小的内容，有时几秒传完，有时一个多小时：快慢由连接决定。所以传得久时另开新的连接一起传，先传完的算数，其余的停掉。
# 三次都很快被拒绝（例如令牌失效）才算失败
upload() {
  local state started=0 at bad
  state=$(mktemp -d)
  touch "$state/bad" "$state/pids"
  # shellcheck disable=SC2064
  trap "for pid in \$(cat '$state/pids'); do kill -- -\$pid 2>/dev/null || true; done" EXIT
  while [ ! -e "$state/ok" ]; do
    bad=$(wc -l < "$state/bad")
    [ "$bad" -lt 3 ] || [ "$bad" -lt "$started" ] || return 1 # 还有一条在传就继续等
    if [ "$started" -lt "${YHC_GITEE_LINES:-8}" ]; then
      # shellcheck disable=SC2016
      setsid bash -c 'if "$@"; then touch "$0/ok"; else echo >> "$0/bad"; fi' "$state" \
        git -c credential.helper= -c 'credential.helper=!f() { echo username=oauth2; echo "password=$GITEE_TOKEN"; }; f' \
        push "$target" "$3$1:refs/heads/$2" &
      echo $! >> "$state/pids"
      started=$((started + 1))
    fi
    # 被拒绝时等 20 秒再试，传得慢时 90 秒后加一条
    for ((at = 0; at < ${YHC_GITEE_PATIENCE:-90}; at++)); do
      [ ! -e "$state/ok" ] || break
      [ "$(wc -l < "$state/bad")" -lt "$started" ] || [ "$at" -lt "${YHC_GITEE_PAUSE:-20}" ] || break
      sleep 1
    done
  done
  for pid in $(cat "$state/pids"); do kill -- "-$pid" 2>/dev/null || true; done
}
for branch in "${branches[@]}"; do
  if [ "$branch" = main ]; then depth=(); force=; else depth=(--depth=31); force=+; fi
  if git rev-parse -q --verify "refs/publish/$branch" >/dev/null; then # 刚做好，GitHub 上还没有（desktop-release.sh）
    git update-ref "refs/gitee/$branch" "refs/publish/$branch"
  else
    [ -n "$(git ls-remote origin "refs/heads/$branch")" ] || continue
    git fetch -q ${depth[@]+"${depth[@]}"} origin "+refs/heads/$branch:refs/gitee/$branch"
  fi
  upload "refs/gitee/$branch" "$branch" "$force"
done

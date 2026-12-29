#!/bin/bash
# 把 main 和发布分支原样同步到 Gitee，提交号和 GitHub 相同。令牌从环境变量 GITEE_TOKEN 读取，不写进地址和日志。
set -euo pipefail
target=${YHC_GITEE:-https://gitee.com/yhcpower/YHCPowerOS.git}
# 发布信息放在它写到的版本后面。运行环境最大、很少变化，放在最后：传得慢也不耽误更新，服务器缺它时会从 GitHub 取
branches=(main site-speed site-testing site-testing-info site site-info site-runtime)
# 桌面程序由 publish-desktop.yml 自己同步：测试服见 desktop-release.sh，正式服 bash gitee-sync.sh desktop desktop-info
[ $# = 0 ] || branches=("$@")
for branch in "${branches[@]}"; do
  if [ "$branch" = main ]; then depth=(); force=; else depth=(--depth=31); force=+; fi
  if git rev-parse -q --verify "refs/publish/$branch" >/dev/null; then # 刚做好，GitHub 上还没有（desktop-release.sh）
    git update-ref "refs/gitee/$branch" "refs/publish/$branch"
  else
    [ -n "$(git ls-remote origin "refs/heads/$branch")" ] || continue
    git fetch -q ${depth[@]+"${depth[@]}"} origin "+refs/heads/$branch:refs/gitee/$branch"
  fi
  for try in 1 2 3; do
    git -c credential.helper= -c 'credential.helper=!f() { echo username=oauth2; echo "password=$GITEE_TOKEN"; }; f' \
      push "$target" "${force}refs/gitee/$branch:refs/heads/$branch" && break
    [ "$try" != 3 ] || exit 1
    sleep 20
  done
done

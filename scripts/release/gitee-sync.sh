#!/bin/bash
# 把 main 和发布分支原样同步到 Gitee，提交号和 GitHub 相同。令牌从环境变量 GITEE_TOKEN 读取，不写进地址和日志。
set -euo pipefail
target=${YHC_GITEE:-https://gitee.com/yhcpower/YHCPowerOS.git}
# 发布信息放在它写到的版本后面。运行环境最大、很少变化，放在最后：传得慢也不耽误更新，服务器缺它时会从 GitHub 取
branches=(main site-speed site-testing site-testing-info site site-info site-runtime)
# 桌面程序由 publish-desktop.yml 自己同步：测试服见 desktop-release.sh，正式服 bash gitee-sync.sh desktop-small desktop desktop-info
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
        git --exec-path="$shim" -c credential.helper= -c 'credential.helper=!f() { echo username=oauth2; echo "password=$GITEE_TOKEN"; }; f' \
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
# Gitee 上现在有的内容，本地要认得才不会再传一遍：发布分支的记录会重新整理，GitHub 上现在的记录里不一定还有 Gitee 上的那一次。
# 只取记录和目录，不取文件，几十 KB；取不到也不要紧，只是传得多一些
known() {
  local names=() name tip
  for name in "$@"; do case $name in desktop*-info) ;; desktop*) names+=("${name%-small}" "${name%-small}-small") ;; esac; done
  [ ${#names[@]} -gt 0 ] || return 0
  for name in $(printf '%s\n' "${names[@]}" | sort -u); do
    tip=$(timeout 60 git ls-remote "$target" "refs/heads/$name" 2>/dev/null | cut -f1) || continue
    [ -n "$tip" ] || continue
    if git cat-file -e "$tip^{commit}" 2>/dev/null; then git update-ref "refs/gitee-known/$name" "$tip"; continue; fi
    timeout 120 git -c remote.gitee-known.url="$target" -c remote.gitee-known.promisor=true -c remote.gitee-known.partialclonefilter=blob:none \
      fetch -q --depth=31 --filter=blob:none --no-tags --no-write-fetch-head gitee-known "+refs/heads/$name:refs/gitee-known/$name" 2>/dev/null || true
  done
}
# 先从 GitHub 取完整的，再向 Gitee 要目录。反过来时，只有目录的那几版会被当成已经取好，缺的文件就取不来
ready=()
for branch in "${branches[@]}"; do
  if [ "$branch" = main ]; then depth=(); else depth=(--depth=31); fi
  if git rev-parse -q --verify "refs/publish/$branch" >/dev/null; then # 刚做好，GitHub 上还没有（desktop-release.sh）
    git update-ref "refs/gitee/$branch" "refs/publish/$branch"
  else
    [ -n "$(git ls-remote origin "refs/heads/$branch")" ] || continue
    git fetch -q ${depth[@]+"${depth[@]}"} origin "+refs/heads/$branch:refs/gitee/$branch"
  fi
  ready+=("$branch")
done
known "${branches[@]}"
# git push 只排除 Gitee 上最新的那一次，更早几版的文件会重传（完整的桌面程序 102 MB，其实只要 22 MB）。
# 所以打包时由这个 git 把 Gitee 上已有的每一次都告诉它
shim=$(mktemp -d)
for name in $(git for-each-ref --format='%(refname)' refs/gitee-known); do git rev-list "$name"; done | sort -u | sed 's/^/^/' > "$shim/known"
if [ -s "$shim/known" ]; then
  real=$(git --exec-path)
  for file in "$real"/*; do ln -s "$file" "$shim/"; done
  rm -f "$shim/git"
  printf '#!/bin/bash\nexport GIT_EXEC_PATH=%q\n[ "$1" != pack-objects ] || exec "$GIT_EXEC_PATH/git" "$@" < <(cat %q; cat)\nexec "$GIT_EXEC_PATH/git" "$@"\n' "$real" "$shim/known" > "$shim/git"
  chmod +x "$shim/git"
else
  shim=$(git --exec-path)
fi
for branch in "${ready[@]}"; do
  if [ "$branch" = main ]; then force=; else force=+; fi
  upload "refs/gitee/$branch" "$branch" "$force"
done

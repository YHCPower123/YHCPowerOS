#!/bin/bash
# 把 main 和发布分支原样同步到 Gitee，提交号和 GitHub 相同。令牌从环境变量 GITEE_TOKEN 读取，不写进地址和日志。
set -euo pipefail
target=${YHC_GITEE:-https://gitee.com/yhcpower/YHCPowerOS.git}
# 发布信息放在它写到的版本后面。运行环境最大、很少变化，放在最后：传得慢也不耽误更新，服务器缺它时会从 GitHub 取
branches=(main site-speed site-testing site-testing-info site site-info site-runtime)
# 桌面程序由 publish-desktop.yml 自己同步：测试服见 desktop-release.sh，正式服 bash gitee-sync.sh desktop-small desktop desktop-info
[ $# = 0 ] || branches=("$@")
# 同样大小的内容，有时几秒传完，有时一个多小时：快慢由连接决定。所以传得久时另开新的连接一起传，先传完的算数，其余的停掉。
# 每条没传完的连接都可能在 Gitee 那边留下一份，占掉仓库容量，所以不多开。
# 超过 1 MB 的内容，git 默认分段发送，Gitee 前面的防护常常收完不回应；postBuffer 放大后一次发完，并先写明长度。
# 五分钟几乎没有动静的连接当作断了，另开一条补上。三次都很快被拒绝（例如令牌失效）才算失败
upload() {
  local state started=0 at bad lines=${4:-${YHC_GITEE_LINES:-4}}
  state=$(mktemp -d)
  touch "$state/bad" "$state/pids"
  # shellcheck disable=SC2064
  trap "for pid in \$(cat '$state/pids'); do kill -- -\$pid 2>/dev/null || true; done" EXIT
  while [ ! -e "$state/ok" ]; do
    # 仓库满了，再试也没有用
    if grep -qs 'size exceeds limit' "$state"/log-*; then touch "$shim/full"; return 1; fi
    bad=$(wc -l < "$state/bad")
    if [ "$bad" -ge 3 ] && [ "$bad" -ge "$started" ]; then # 还有一条在传就继续等
      # 有人同时在 Gitee 页面点了同步时，这里会被拒绝，但内容已经是新的
      [ "$(git ls-remote "$target" "refs/heads/$2" 2>/dev/null | cut -f1)" = "$(git rev-parse "$1")" ] || return 1
      return 0
    fi
    if [ $((started - bad)) -lt "$lines" ] && [ "$started" -lt 40 ]; then
      # shellcheck disable=SC2016
      setsid bash -c 'log=$0/log-$$; [ -z "${YHC_GITEE_TRACE:-}" ] || export GIT_TRACE_CURL=$0/trace-$$; if "$@" > "$log" 2>&1; then touch "$0/ok"; else echo >> "$0/bad"; fi; cat "$log"' "$state" \
        git --exec-path="$shim" -c http.postBuffer=209715200 -c http.lowSpeedLimit=500 -c "http.lowSpeedTime=${YHC_GITEE_STILL:-300}" -c credential.helper= -c 'credential.helper=!f() { echo username=oauth2; echo "password=$GITEE_TOKEN"; }; f' \
        push "$target" "$3$1:refs/heads/$2" &
      echo $! >> "$state/pids"
      started=$((started + 1))
    fi
    # 查为什么停住：每加一条连接时，写出前面几条停在哪一步、发了多少
    for at in "$state"/trace-*; do
      [ -e "$at" ] || continue
      echo "$2 ${at##*/} 发出 $(grep -aoE '=> Send data, [0-9]+' "$at" | awk '{s += $4} END {print s + 0}') 字节"
      grep -aE 'header|Info' "$at" | grep -viE 'authorization|cookie' | cut -c1-160 | tail -n 6
      date +%T; tail -n 1 "$at" | cut -c1-30
    done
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
  local name tip from
  # 正式服和测试服的内容相同，所以两边的分支都要认
  for name in site site-testing desktop desktop-small desktop-testing desktop-testing-small; do
    tip=$(timeout 60 git ls-remote "$target" "refs/heads/$name" 2>/dev/null | cut -f1) || continue
    [ -n "$tip" ] || continue
    if git cat-file -e "$tip^{commit}" 2>/dev/null; then git update-ref "refs/gitee-known/$name" "$tip"; continue; fi
    # 同一次提交 GitHub 上也有，从那里取只要一秒。Gitee 每条连接每秒常常只有十几 KB，目录都取不完，结果整个重传
    for from in "$(git remote get-url origin)" "$target"; do
      timeout 120 git -c remote.gitee-known.url="$from" -c remote.gitee-known.promisor=true -c remote.gitee-known.partialclonefilter=blob:none \
        fetch -q --depth=31 --filter=blob:none --no-tags --no-write-fetch-head gitee-known "+$tip:refs/gitee-known/$name" 2>/dev/null && break
    done
    git rev-parse -q --verify "refs/gitee-known/$name" > /dev/null || echo "::warning::取不到 Gitee 上 $name 的目录，会多传一些"
  done
}
# 每条连接都慢，断了又要从头传，所以大文件先各自单独传，几个同时进行：每个是一个只装这一个文件的临时分支 piece-<分支>-<文件编号>。
# 传到的都算数，下次不用再传；最后传分支本身时只剩小文件，再把临时分支删掉。单独传不成的，照旧跟着分支一起传。
pieces() {
  local branch=$1 there blob size commit name running=0
  there=$(timeout 60 git ls-remote "$target" "refs/heads/piece-$branch-*" 2>/dev/null | grep -E "/piece-$branch-[0-9a-f]{16}\$") || there= # 名字更长的分支也会列出来，不要
  cut -d/ -f3 <<< "$there" > "$shim/old-$branch"
  # 发布分支的记录会重新整理，和 Gitee 上的不相连，所以把两边的文件都列出来再相减，不能靠 git 自己排除
  sed 's/^^//' "$shim/known" | git rev-list --objects --missing=allow-any --stdin | cut -c1-40 | sort -u > "$shim/has-$branch"
  git rev-list --objects "refs/gitee/$branch" | cut -c1-40 | sort -u | comm -23 - "$shim/has-$branch" |
    git cat-file --batch-check='%(objecttype) %(objectname) %(objectsize)' | awk -v least="${YHC_GITEE_PIECE:-1000000}" '$1 == "blob" && $3 >= least' > "$shim/large-$branch"
  # 以前几版没传完留下的，这一版用不到，先删掉，免得占地方
  if [ "$(wc -l < "$shim/large-$branch")" -gt 1 ]; then
    cp "$shim/old-$branch" "$shim/all-$branch"
    awk -v name="piece-$branch-" '{print name substr($2, 1, 16)}' "$shim/large-$branch" > "$shim/wanted-$branch"
    grep -vxFf "$shim/wanted-$branch" "$shim/all-$branch" > "$shim/old-$branch" || true
    tidy "$branch"
    grep -xFf "$shim/wanted-$branch" "$shim/all-$branch" > "$shim/old-$branch" || true
  fi
  # 没有要单独传的，也不碰那边的临时分支：可能是另一个任务正在传的
  [ "$(wc -l < "$shim/large-$branch")" -gt 1 ] || { : > "$shim/old-$branch"; return 0; }
  while read -r _ blob size; do
    # 时间固定，所以同一个文件每次都得出同一个提交
    commit=$(GIT_AUTHOR_DATE='2026-01-01T00:00:00Z' GIT_COMMITTER_DATE='2026-01-01T00:00:00Z' GIT_AUTHOR_NAME=piece GIT_AUTHOR_EMAIL=piece@localhost \
      GIT_COMMITTER_NAME=piece GIT_COMMITTER_EMAIL=piece@localhost git commit-tree "$(printf '100644 blob %s\tpiece\n' "$blob" | git mktree)" -m piece)
    name=piece-$branch-${blob:0:16}
    if grep -q "^$commit" <<< "$there"; then echo "^$commit" >> "$shim/known"; continue; fi
    git update-ref "refs/gitee/$name" "$commit"
    # shellcheck disable=SC2030
    (upload "refs/gitee/$name" "$name" + "${YHC_GITEE_PIECE_LINES:-2}" && echo "^$commit $name" >> "$shim/arrived-$branch") > /dev/null 2>&1 &
    running=$((running + 1))
  done < "$shim/large-$branch"
  [ "$running" = 0 ] || wait
  [ ! -e "$shim/arrived-$branch" ] || { cut -d' ' -f1 "$shim/arrived-$branch" >> "$shim/known"; cut -d' ' -f2 "$shim/arrived-$branch" >> "$shim/old-$branch"; }
  echo "$branch：$(wc -l < "$shim/large-$branch") 个大文件单独传，这次传成 $(cat "$shim/arrived-$branch" 2>/dev/null | wc -l) 个"
}
# 没有地方放时，马上停下来说清楚，不空等
room() {
  [ -e "$shim/full" ] || return 0
  # 单独传的临时分支全部删掉，腾地方时才清得掉；满了的时候别的任务也传不成，不会碍着谁
  git ls-remote "$target" 'refs/heads/piece-*' 'refs/heads/*-next' 2>/dev/null | cut -d/ -f3 > "$shim/old-all" || true
  tidy all
  echo "::error::Gitee 仓库超过容量上限，拒绝上传。请仓库主人在 https://gitee.com/yhcpower/YHCPowerOS/settings#git-gc 点「存储库 GC」，等容量降下来后再运行 sync-gitee.yml"
  exit 1
}
# 分支传好了，临时分支就不需要了。删不掉也不要紧，下次再删
tidy() {
  local gone
  gone=$(sort -u "$shim/old-$1" | sed '/./!d;s/^/:refs\/heads\//')
  # shellcheck disable=SC2016,SC2086
  [ -z "$gone" ] || timeout 120 git -c credential.helper= -c 'credential.helper=!f() { echo username=oauth2; echo "password=$GITEE_TOKEN"; }; f' push -q "$target" $gone 2>/dev/null || true
}
# 换掉旧的那一版时，Gitee 有时收完内容就没有回音，几个小时也等不到；传成一个新分支却只要几秒。
# 所以先传成 <分支>-next，内容就都在了；再把分支指过去，两分钟没有回音就先删掉旧的再建
quick() {
  timeout -k 5 "${YHC_GITEE_QUICK:-120}" git --exec-path="$shim" -c http.postBuffer=209715200 -c credential.helper= \
    -c 'credential.helper=!f() { echo username=oauth2; echo "password=$GITEE_TOKEN"; }; f' push "$target" "$1"
}
swap() {
  local branch=$1 at
  # 已经一样的不用再传
  [ "$(git ls-remote "$target" "refs/heads/$branch" | cut -f1)" != "$(git rev-parse "refs/gitee/$branch")" ] || { echo "$branch：已经是最新的"; return 0; }
  upload "refs/gitee/$branch" "$branch-next" + || return 1
  git rev-parse "refs/gitee/$branch" | sed 's/^/^/' >> "$shim/known"
  for at in 1 2 3; do
    quick "+refs/gitee/$branch:refs/heads/$branch" || { quick ":refs/heads/$branch" || true; quick "+refs/gitee/$branch:refs/heads/$branch" || true; }
    if [ "$(git ls-remote "$target" "refs/heads/$branch" | cut -f1)" = "$(git rev-parse "refs/gitee/$branch")" ]; then
      echo "$branch：第 $at 次换好"
      git ls-remote "$target" "refs/heads/$branch-next" | cut -d/ -f3 >> "$shim/old-$branch"
      return 0
    fi
  done
  return 1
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
known
# 发布分支的记录会重新整理，和 Gitee 上的不相连。这时 git push 认不出那边已有的文件，会全部重传（完整的桌面程序 310 MB，其实只缺几十 MB）。
# 所以打包由这个 git 代做：列出要传的全部文件，减去 Gitee 上每一次里有的，只打包剩下的
shim=$(mktemp -d)
for name in $(git for-each-ref --format='%(refname)' refs/gitee-known); do git rev-list "$name"; done | sort -u | sed 's/^/^/' > "$shim/known"
real=$(git --exec-path)
for file in "$real"/*; do ln -s "$file" "$shim/"; done
rm -f "$shim/git"
cat > "$shim/git" <<EOF
#!/bin/bash
# 走 https 时，打包由 send-pack 再去叫，所以中间这一步也要留在这里，不能换回原来的 git
[ "\$1" = pack-objects ] || GIT_EXEC_PATH=$shim exec "$real/git" "\$@"
export GIT_EXEC_PATH=$real
set -euo pipefail
shift
options=()
for option; do case \$option in --revs | --thin | --sparse | --no-sparse) ;; *) options+=("\$option") ;; esac; done
# 那边已有的，旧的 git 每行前面写 ^，2.5x 以后的先写一行 --not，后面的都是。统一成每行前面写 ^
wanted=\$(awk '\$0 == "--not" {not = !not; next} /^--/ || !/./ {next} !not {print; next} /^\^/ {print substr(\$0, 2); next} {print "^" \$0}')
there=\$(mktemp)
{ grep '^^' <<< "\$wanted" || true; cat "$shim/known"; } | sed 's/^^//' | sort -u | git rev-list --objects --missing=allow-any --stdin | cut -c1-40 | sort -u > "\$there"
{ grep -v '^^' <<< "\$wanted" || true; } | git rev-list --objects --stdin | cut -c1-40 | sort -u | comm -23 - "\$there" | "$real/git" pack-objects "\${options[@]}"
EOF
chmod +x "$shim/git"
for branch in "${ready[@]}"; do
  if [ "$branch" = main ]; then force=; else force=+; fi
  cp "$shim/known" "$shim/before"
  case $branch in desktop*) pieces "$branch" ;; esac
  room
  case $branch in main | site-runtime) send=(upload "refs/gitee/$branch" "$branch" "$force") ;; *) send=(swap "$branch") ;; esac
  if ! "${send[@]}"; then
    room
    cmp -s "$shim/known" "$shim/before" && exit 1
    cp "$shim/before" "$shim/known" # 单独传到的靠不住，就整个传
    "${send[@]}" || { room; exit 1; }
  fi
  [ ! -e "$shim/old-$branch" ] || tidy "$branch"
done

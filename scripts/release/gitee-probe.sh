#!/bin/bash
# 查 desktop-testing 为什么传不到 Gitee：先照原样传，再换一个分支名传，各试两分半钟，写出连接停在哪一步。
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# 换名字的那一次不清理临时分支，免得大文件又要重传
sed -e 's#"refs/gitee/$branch" "$branch" "$force"#"refs/gitee/$branch" "$branch-probe" +#' -e 's#desktop\*) tidy "$branch" ;;#desktop*) : ;;#' "$here/gitee-sync.sh" > "$here/gitee-sync-probe.sh"
export GIT_TRACE_CURL=1 GIT_TRACE_CURL_NO_DATA=1 GIT_TRACE=1 YHC_GITEE_LINES=1
for script in gitee-sync.sh gitee-sync-probe.sh; do
  echo "== $script"
  export TMPDIR; TMPDIR=$(mktemp -d)
  timeout -k 5 150 bash "$here/$script" desktop-testing > "$TMPDIR/out" 2>&1; echo "结束：$?"
  pkill -f git-remote-https; sleep 2
  tail -n 5 "$TMPDIR/out" | grep -vi authorization | cut -c1-300
  for log in "$TMPDIR"/*/log-*; do echo "-- 连接"; grep -vi 'authorization' "$log" | grep -vE 'Info: (TLS|ALPN|CA|  )' | tail -n 60 | cut -c1-260; done
done
git ls-remote https://gitee.com/yhcpower/YHCPowerOS.git 'refs/heads/desktop-testing*' 'refs/heads/piece-*'
exit 0

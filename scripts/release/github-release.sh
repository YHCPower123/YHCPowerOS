#!/bin/bash
# 按 更新记录.md 给当前版本建立 GitHub 发布说明；同一版本再次推送时，只更新说明文字。
set -euo pipefail
version=$(node -p 'require("./package.json").version.replace(/^(\d+\.\d+\.)(\d)$/, "$10$2")') # 显示成 0.2.02
notes=$(awk -v head="## $version（" 'index($0, "## ") == 1 { on = index($0, head) == 1; next } on' 更新记录.md)
[ -n "${notes//[[:space:]]/}" ] || { echo "::warning::更新记录.md 里没有 $version 的说明，没有建立发布说明"; exit 0; }
title="源和储 YHCPowerOS $version"
if gh release view "v$version" >/dev/null 2>&1; then
  gh release edit "v$version" --title "$title" --notes "$notes"
else
  gh release create "v$version" --target "$GITHUB_SHA" --title "$title" --notes "$notes"
fi

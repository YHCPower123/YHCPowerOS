#!/bin/bash
# 把做好的网页和总后台、网站程序、数据库结构放成服务器能直接使用的样子：
#   site-build.sh <网页构建 dist-web> <总后台构建 dist> <输出文件夹>
# 由 GitHub 上的 .github/workflows/publish-site.yml 运行。签名和发布在 site-publish.py。
set -euo pipefail
web=$1 admin=$2 out=$3
repo=$(cd "$(dirname "$0")/../.." && pwd); commit=$(git -C "$repo" rev-parse HEAD); release=${commit:0:7}
[ ! -e "$out" ] || { echo "输出文件夹已存在"; exit 1; }
mkdir -p "$out/release/app" "$out/release/admin"
cp -rL "$web" "$out/release/web"
cp -rL "$admin/assets" "$admin/index.html" "$out/release/admin/"
cp -r "$repo/services/platform-api/src/yhcpower_platform" "$out/release/app/"
# 太阳位置和斜面辐照的计算与桌面版是同一份，后台用它算新地区的参考倾角和资源计算值；其余测算程序不上服务器。
mkdir -p "$out/release/app/yhc_load/yhc_pv"
touch "$out/release/app/yhc_load/__init__.py" "$out/release/app/yhc_load/yhc_pv/__init__.py"
cp "$repo/apps/desktop/load-engine/yhc_load/yhc_pv/solar.py" "$out/release/app/yhc_load/yhc_pv/"
# 小程序的源码，总后台「多端生成管理」放入各网站自己的网址、AppID 和名称。
mkdir "$out/release/app/mini_program"
cp -r "$repo"/apps/mini-program/{src,project.config.json,changes.txt} "$out/release/app/mini_program/"
find "$out/release/app" -name __pycache__ -prune -exec rm -rf {} +
cp "$repo/deploy/postgres/bootstrap-runtime-role.sh" "$repo"/deploy/site/{site.sh,updater.py} "$repo"/deploy/production/{backup,offsite}.sh "$out/release/"
cp -r "$repo/database/postgres/migrations" "$out/release/migrations"
# 000112 这个历史结构没有写登记行，新库需要补上。
sed -i "/^COMMIT;$/i INSERT INTO public.schema_migration(version) VALUES ('000112_cloud_project_upload') ON CONFLICT DO NOTHING;" "$out/release/migrations/000112_cloud_project_upload.up.sql"
echo "$release" > "$out/RELEASE"
cat "$repo"/deploy/site/{runtime.Dockerfile,runtime-requirements.txt} | sha256sum | cut -c1-12 > "$out/RUNTIME"
version=$(sed -n 's/^  "version": "\(.*\)",/\1/p' "$repo/package.json")
program=$(cd "$out/release/app" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -c1-64)
printf '{"contractVersion":"1.0.0","applicationVersion":"%s","gitCommit":"%s","buildId":"site-%s","artifactSha256":"%s","builtAt":"%s","schemaVersion":"0001"}\n' \
  "$version" "$commit" "$release" "$program" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$out/release/manifest.json"
du -sh "$out"

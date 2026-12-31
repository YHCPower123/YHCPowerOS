#!/bin/bash
# 整站部署：一台服务器只运行一个版本。测试服和正式服用同一个脚本，差别只在 site.env。
#
#   site.sh update <更新包文件夹>   备份、停旧版本、换新版本、检查；检查不通过就自动换回
#   site.sh rollback [版本]         换回上一个版本，或者 versions 列出的另一个版本
#   site.sh versions               列出留着的旧版本，yes 可以退回，no 不能退回（数据库已改动）
#   site.sh prune                  按总后台「系统更新」里设定的数量清理旧版本，更新后会自动做
#   site.sh climate                补齐气候数据缺的小时；更新时会自动做，后来才放入气候文件时再运行一次
#   site.sh climate-collect [表格]  自己采集气候数据：不写表格先生成地点表，填好坐标后带上它再运行一次
#   site.sh status                 列出正在运行的程序、版本和内存
#   site.sh recover                更新中途断电或中断后，恢复到能用的版本
#   site.sh setup-code             显示一次性的安装码，用来在总后台设置或重设管理员密码
#   site.sh updater                安装或重新启动更新助手（见 在线更新.md）
#   site.sh daily-backup           装好每日备份，更新时会自动做；填了对象存储时再存一份到那里
#   site.sh oem-key [create]       显示专属安装包的品牌公钥；没有密钥时测试服自动新建，正式服写明 create 才新建
#   site.sh oem-apply              放好或换掉专属安装包的文件后，重新启动网站使它生效
#
# 运行的只有三个程序：yhc-site（网站和接口）、yhc-admin（总后台接口）、yhc-postgres（数据库）。
# 上一个版本停着留作退回，名字以 -previous 结尾；更早的版本只留程序文件夹，要退回时重新启动。
# 留几个旧版本在总后台「系统更新」里设定（没有设定时 5 个，最多 100 个），满了才删除最早的。
set -euo pipefail
ROOT=${YHC_ROOT:-/srv/yhcpower}
NET=yhc-net PG=yhc-postgres IMAGE=yhc-platform
. "$ROOT/site.env"   # YHC_ENVIRONMENT YHC_ORIGIN YHC_UID YHC_GID，以及可选的 YHC_PROCESSES
# 可选的 YHC_BACKUP_DIR：每日备份所在的文件夹（里面有 LAST_OK）。填了以后总后台首页显示备份是否按时完成，没按时会发通知。
# 网关也随版本更换时再填 YHC_GATEWAY_FILE（正在用的配置）、YHC_GATEWAY_BIN（caddy 程序）、YHC_GATEWAY_RESTART（重启命令）
umask 077
[ -e "$ROOT/api.env" ] || : >"$ROOT/api.env"  # 可选：需要改动程序默认做法时才填写

# 同一时间只做一件会改动版本的事，不管是总后台点的还是粘贴命令运行的。
alone() {
  exec 9>"$ROOT/.site.lock"
  flock ${1:--n} 9 || { say "另一个更新还在进行，什么都没有改动"; exit 1; }
}

say() { printf '== %s\n' "$*"; }
exists() { docker container inspect "$1" >/dev/null 2>&1; }
running() { [ "$(docker container inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = true ]; }
label() { docker container inspect -f '{{index .Config.Labels "yhc.release"}}' "$1" 2>/dev/null; }
sql() { docker exec -i "$PG" psql -X -v ON_ERROR_STOP=1 -qAt -U yhcpower_app -d yhcpower "$@"; }

database() {
  docker network inspect $NET >/dev/null 2>&1 || docker network create $NET >/dev/null
  if ! exists $PG; then
    docker run -d --name $PG --network $NET --network-alias postgres --restart unless-stopped \
      --log-opt max-size=20m --log-opt max-file=3 --shm-size 128m \
      -e POSTGRES_DB=yhcpower -e POSTGRES_USER=yhcpower_app -e POSTGRES_PASSWORD_FILE=/run/secrets/postgres_password \
      -v "$ROOT/private/postgres_password:/run/secrets/postgres_password:ro" -v yhc-postgres-data:/var/lib/postgresql/data \
      postgres:17-alpine >/dev/null
  fi
  running $PG || docker start $PG >/dev/null
  for _ in $(seq 60); do docker exec $PG pg_isready -qh 127.0.0.1 -U yhcpower_app -d yhcpower && return; sleep 1; done
  say "数据库没有启动"; return 1
}

# 已登记的结构跳过，只执行缺少的。
migrate() {
  local folder=$1 step
  for step in role-bootstrap migrate; do
    docker run --rm --network $NET -e PGHOST=postgres -e PGDATABASE=yhcpower -e PGUSER=yhcpower_app \
      -v "$ROOT/private/postgres_password:/run/secrets/postgres_password:ro" \
      -v "$ROOT/secrets/postgres_runtime_password:/run/secrets/postgres_runtime_password:ro" \
      -v "$folder/bootstrap-runtime-role.sh:/run/yhcpower/bootstrap-runtime-role.sh:ro" -v "$folder/migrations:/run/yhcpower/migrations:ro" \
      --entrypoint /bin/sh postgres:17-alpine /run/yhcpower/bootstrap-runtime-role.sh $step
  done
}

# 在容器里取得数据库地址，密码不出现在命令行。
CONNECT='
  password=$(python -c "import sys; from urllib.parse import quote_from_bytes as q; print(q(sys.stdin.buffer.read().rstrip(b\"\r\n\"), safe=\"\"))" </srv/secrets/postgres_runtime_password)
  export DATABASE_URL="postgresql://yhcpower_runtime:$password@postgres/yhcpower"
'

# 新装的网站不用填写 api.env；填写过的以 api.env 为准。
api_defaults() {
  local item
  # 到期的云端临时文件真正删除、不能恢复。源和储自己的两个网站由负责人确认打开；其他网站要用时自己写进 api.env。
  local purge=; case $YHC_ORIGIN in https://yhcpower.com|https://staging.example.com) purge=YHCPOWER_TEMPORARY_PURGE=1;; esac
  for item in YHCPOWER_PRODUCT_WECHAT_OFFICIAL=true YHCPOWER_WECHAT_LOGIN_CREDENTIALS_DIR=/srv/secrets/wechat YHCPOWER_TEMPORARY_PROJECTS=1 $purge; do
    grep -q "^${item%%=*}=" "$ROOT/api.env" || printf -- '-e %s ' "$item"
  done
}

# 用法：start_api <容器名> <端口> <版本文件夹> [docker 参数…]
start_api() {
  local name=$1 port=$2 folder=$3 release; shift 3; release=$(basename "$folder")
  docker run -d --name "$name" --network $NET --restart unless-stopped --user "$YHC_UID:$YHC_GID" \
    --label "yhc.release=$release" --log-opt max-size=20m --log-opt max-file=3 -p "127.0.0.1:$port:8000" \
    --env-file "$ROOT/api.env" $(api_defaults) -e "YHCPOWER_ENVIRONMENT=$YHC_ENVIRONMENT" -e YHCPOWER_VERSION_MANIFEST=/srv/release/manifest.json \
    -e "YHCPOWER_WECHAT_LOGIN_ORIGIN=$YHC_ORIGIN" -e "YHCPOWER_PRODUCT_WEB_ORIGIN=$YHC_ORIGIN" \
    -e "YHCPOWER_KNOWLEDGE_MEDIA_ROOT=$([ -d "$folder/knowledge-v2" ] && echo /srv/release || echo /srv/data/content)/knowledge-v2" \
    -e YHCPOWER_CONTENT_DIR=/srv/data/content -e YHCPOWER_DATA_SUPPLY_DIR=/srv/data/supply -e YHCPOWER_DESKTOP_DIR=/srv/data/desktop -e YHCPOWER_MINI_PROGRAM_DIR=/srv/data/mini-program -e YHCPOWER_CATALOG_ARTIFACT_DIR=/srv/data/catalog \
    -e YHCPOWER_SITE_CONFIG_DIR=/srv/data/site-config -e YHCPOWER_SITE_CONFIG_KEY_FILE=/srv/secrets/site-config.key \
    -e YHCPOWER_CLOUD_PROJECT_DIR=/srv/data/cloud-projects -e YHCPOWER_BUILD_FILES_DIR=/srv/data/build-files -e YHCPOWER_DATABASE_POOL_SIZE=8 -e YHCPOWER_TRUSTED_PROXY=1 \
    $([ ! -d "$folder/app" ] || printf -- '-e PYTHONPATH=/srv/release/app') \
    $([ ! -d "${YHC_BACKUP_DIR:-}" ] || printf -- '-e YHC_BACKUP_DIR=/srv/backup -v %s:/srv/backup:ro' "$YHC_BACKUP_DIR") \
    -v "$ROOT/secrets:/srv/secrets:ro" -v "$ROOT/data:/srv/data" -v "$folder:/srv/release:ro" \
    "$@" "$IMAGE:$release" /bin/sh -ec "$CONNECT"'
      exec python -m yhcpower_platform.serve --host 0.0.0.0 --port 8000' >/dev/null
}

# 专属安装包（见 OEM安装包.md）。有品牌密钥时能显示品牌，也能用本站生成的安装包做专属安装包；软件公钥只有以前统一发布的软件才需要。
OEM=() OEM_KEY=$ROOT/secrets/oem-signing-key.pem
# api.env 里已经指定密钥时一直用那一把：换了密钥，发出去的软件就不认新品牌。
configured=$(sed -n 's|^YHCPOWER_OEM_SIGNING_KEY_FILE=/srv/secrets/||p' "$ROOT/api.env" 2>/dev/null | tail -1 | tr -d '\r') || true
[ -z "$configured" ] || OEM_KEY=$ROOT/secrets/$configured
oem_options() {
  local key=$OEM_KEY folder=$ROOT/oem
  OEM=()
  [ -f "$key" ] || return 0
  OEM=(-e "YHCPOWER_OEM_SIGNING_KEY_FILE=/srv/secrets/${key#"$ROOT/secrets/"}")
  [ -f "$folder/software-key.pub" ] || return 0
  OEM+=(-v "$folder:/srv/oem:ro" -e YHCPOWER_OEM_PROGRAM_KEY_FILE=/srv/oem/software-key.pub)
}

# 新建品牌密钥。私钥只留在这台服务器上，不显示；已经有的绝不覆盖。
oem_key_create() (
  if [ -e "$OEM_KEY" ] || [ -L "$OEM_KEY" ]; then say "已经有品牌密钥，没有改动"; exit 0; fi
  command -v openssl >/dev/null || { say "服务器上没有 openssl，不能新建品牌密钥"; exit 1; }
  umask 077; mkdir -p "${OEM_KEY%/*}" && work=$(mktemp -d "${OEM_KEY%/*}/.oem-key.XXXXXX") || exit 1
  trap 'rm -rf -- "$work"' EXIT
  # 每一步都要成功。最后用硬链接放好：目标已存在就失败，同时运行两次也不会覆盖。
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$work/key" 2>/dev/null &&
    openssl rsa -in "$work/key" -check -noout >/dev/null 2>&1 &&
    chown "$YHC_UID:$YHC_GID" "$work/key" && chmod 400 "$work/key" &&
    ln "$work/key" "$OEM_KEY" 2>/dev/null || { say "没有建成品牌密钥，什么都没有改动"; exit 1; }
  say "已新建品牌密钥"
)

oem_key() {
  if [ ! -e "$OEM_KEY" ]; then
    if [ "$YHC_ENVIRONMENT" != staging ] && [ "${1:-}" != create ]; then
      say "这台服务器还没有品牌密钥。已有正式密钥时请放入原来的那一把；确定要新建时运行 site.sh oem-key create"; return 1
    fi
    oem_key_create || return 1
  fi
  openssl rsa -in "$OEM_KEY" -check -noout >/dev/null 2>&1 || { say "已有的品牌密钥不能读取，没有改动，请发给 Claude 检查"; return 1; }
  say "品牌公钥（可以公开，编译桌面软件时使用）"
  openssl rsa -in "$OEM_KEY" -RSAPublicKey_out -outform DER 2>/dev/null | base64 | tr -d '\r\n'; echo
}

oem_fingerprint() { openssl rsa -in "$OEM_KEY" -RSAPublicKey_out -outform DER 2>/dev/null | sha256sum | cut -c1-64; }

# 更新包里带着软件公钥（oem 文件夹）时换上。PUBLIC-KEY-SHA256 是编译桌面软件用的公钥指纹，和服务器的密钥不是一对就不换。
oem_install() {
  local from=$1/oem folder=$ROOT/oem ours theirs
  [ -d "$from" ] || return 0
  (cd "$from" && [ -f software-key.pub ] && [ "$(wc -l < SHA256SUMS)" = 2 ] && sha256sum --quiet -c SHA256SUMS >/dev/null 2>&1) || { say "专属安装包的软件公钥不完整，没有改动"; return 1; }
  ours=$(oem_fingerprint); theirs=$(tr -d ' \r\n' < "$from/PUBLIC-KEY-SHA256")
  [ "$ours" = "$theirs" ] || { say "品牌密钥和桌面软件不是一对，软件公钥没有改动。服务器 $ours，桌面软件 $theirs"; return 1; }
  rm -rf -- "$folder.new" "$folder.old"; cp -r "$from" "$folder.new"; chmod 755 "$folder.new"; chmod 644 "$folder.new"/*
  [ ! -e "$folder" ] || mv "$folder" "$folder.old"
  mv "$folder.new" "$folder"
  if oem_apply; then rm -rf -- "$folder.old"; return 0; fi
  rm -rf -- "$folder"; [ ! -e "$folder.old" ] || { mv "$folder.old" "$folder"; oem_apply; }
  return 1
}

# 用网站自己的读取方式检查。读不出来时，按月的 OEM 权益也会停止销售。
oem_ready() {
  docker exec yhc-site python -c '
import os
from yhcpower_platform.identity_oem.product_oem_brand import PackageSigner
PackageSigner(*(os.environ.get("YHCPOWER_" + k) for k in ("ENVIRONMENT", "OEM_SIGNING_KEY_FILE", "OEM_PROGRAM_KEY_FILE")))' >/dev/null 2>&1 ||
    { say "专属安装包的密钥或公钥不能使用"; return 1; }
  say "专属安装包可以生成"
}

# 用当前版本重新创建网站容器。有问题就先不带专属安装包启动，保证网站能用。
oem_apply() {
  local release; release=$(label yhc-site) || { say "网站还没有运行"; return 1; }
  oem_options; [ ${#OEM[@]} -gt 0 ] || { say "还没有品牌密钥，请先运行 site.sh oem-key"; return 1; }
  docker rm -f yhc-site >/dev/null
  if start_site "$release" && check "$release" && oem_ready; then docker rm -f yhc-admin >/dev/null 2>&1 || true; start_admin "$release"; return 0; fi
  say "没有正常启动，先恢复为不带专属安装包"; docker logs --tail 30 yhc-site 2>&1 | cut -c1-300 || true
  docker rm -f yhc-site >/dev/null 2>&1 || true; OEM_OFF=1 start_site "$release"; check "$release" || true; return 1
}

start_site() {
  local folder=$ROOT/releases/$1
  if [ "${OEM_OFF:-}" = 1 ]; then OEM=(); else oem_options; fi
  start_api yhc-site 18401 "$folder" ${OEM[@]+"${OEM[@]}"} -e "YHCPOWER_PROCESSES=${YHC_PROCESSES:-1}" -e YHCPOWER_PRODUCT_WEB_CLIENT_DIR=/srv/release/web \
    -v "$ROOT/data/site-config:/srv/data/site-config:ro" \
    --tmpfs /srv/data/updater:ro,size=4k  # 只有总后台能修改系统配置，能向更新助手提出申请
}

# 总后台「系统配置」里填写的内容加密保存在 data/site-config。密钥单独放在 secrets，丢了就要重新填写，所以绝不覆盖。
site_config_folder() {
  local key=$ROOT/secrets/site-config.key folder=$ROOT/data/site-config
  mkdir -p "$folder"; chown "$YHC_UID:$YHC_GID" "$folder"; chmod 700 "$folder"
  [ ! -s "$key" ] || return 0
  [ ! -e "$folder/store.json" ] || { say "系统配置的密钥不见了：请放回 $key。没有它，总后台填写的配置不能使用"; return 0; }
  od -An -N32 -tx1 /dev/urandom | tr -d ' \n' >"$key.new"
  chown "$YHC_UID:$YHC_GID" "$key.new"; chmod 400 "$key.new"; mv "$key.new" "$key"
}

# 程序保存文件的文件夹，缺的才新建。data/supply：准备好、等其他网站来下载的数据。data/content：从「数据更新」收到的图片和三维模型。data/desktop：在「多端生成管理」生成的桌面安装包。data/mini-program：微信的小程序上传工具。data/build-files：工程记录的照片和文件在云端的临时副本，填了对象存储时改存到那里；不进每日备份。
data_folders() {
  local name; chmod 755 "$ROOT/data"
  for name in supply content catalog cloud-projects ai desktop mini-program build-files; do
    [ -d "$ROOT/data/$name" ] || { mkdir "$ROOT/data/$name"; chown "$YHC_UID:$YHC_GID" "$ROOT/data/$name"; }
  done
}

# 安装码只能用一次。能在服务器上运行这个命令的人，才能设置管理员密码。
setup_code() {
  local file=$ROOT/secrets/setup-code code
  code=$(LC_ALL=C tr -dc 'a-hjkmnp-z2-9' </dev/urandom 2>/dev/null | head -c 20 | sed 's/.\{5\}/&-/g; s/-$//') || true
  [ ${#code} = 23 ] || { say "没有生成安装码"; return 1; }
  echo "$code" >"$file.new"; chown "$YHC_UID:$YHC_GID" "$file.new"; chmod 400 "$file.new"; mv "$file.new" "$file"
  say "打开 ${YHC_ADMIN_ORIGIN:-$YHC_ORIGIN}/admin/ ，用这个安装码设置管理员密码（只能用一次，不要发给别人）"
  echo "   $code"
}

# 新装的网站还没有人能登录总后台时，自动给出安装码。
first_sign_in() {
  [ ! -f "$ROOT/secrets/admin-identity.json" ] && [ "$(sql -c 'select count(*) from admin_password')" = 0 ] || return 0
  setup_code
}

start_admin() { # 总后台生成安装包时要写入品牌公钥，所以同样需要 OEM
  start_api yhc-admin 18402 "$ROOT/releases/$1" ${OEM[@]+"${OEM[@]}"} -e "YHCPOWER_PLATFORM_ADMIN_ORIGIN=${YHC_ADMIN_ORIGIN:-$YHC_ORIGIN}" \
    -e YHCPOWER_PLATFORM_ADMIN_WECHAT_FILE=/srv/secrets/admin-identity.json \
    -e YHCPOWER_UPDATER_DIR=/srv/data/updater -e YHCPOWER_SETUP_CODE_FILE=/srv/secrets/setup-code \
    -e YHCPOWER_DATA_SUPPLY_WORKER=1
}

start_release() {
  updater_folder
  site_config_folder
  data_folders
  start_site "$1"
  start_admin "$1"
  ln -sfn "releases/$1" "$ROOT/current"
}

# 空的新库：装入更新包自带的基础数据（电价、气候、产品、知识库、规则等），不含任何账号和项目。
seed() {
  local file=$1/base-data.dump
  [ -f "$file" ] && [ "$(sql -c 'select count(*) from admin_region')" = 0 ] || return 0
  say "装入基础数据"
  docker cp "$file" $PG:/tmp/base-data.dump >/dev/null
  docker exec -i $PG sh -c '
    set -e; dump=/tmp/base-data.dump
    # 结构自带的默认内容由基础数据替换；导出时各表已互相对应，装入时不再逐条触发。
    { echo "begin; set local session_replication_role=replica;"
      pg_restore --list $dump | awk "/TABLE DATA/{print \"delete from \" \$6 \".\" \$7 \";\"}"
      pg_restore --data-only -f - $dump | grep -v "^.\(un\)\{0,1\}restrict "
      echo "update public.catalog_formal_data_revision set revision=100000 where revision<100000;"  # 同迁移 000163
      echo "select public.align_with_shipped_data();"  # 见迁移 000168
      echo "commit; analyze;"; } | psql -X -v ON_ERROR_STOP=1 -q -U yhcpower_app -d yhcpower >/dev/null
    rm $dump'
  sql -c "select '   地区 '||(select count(*) from admin_region)||'，代理购电价 '||(select count(*) from proxy_tariff_v3)||'，气候 '||(select count(*) from weather_resource_current)||'，产品 '||(select count(*) from product_catalog_state)||'，知识文章 '||(select count(*) from platform_knowledge_article)"
}

fetch() { curl -fsS -m 15 -H "Host: ${YHC_ORIGIN#https://}" "http://127.0.0.1:$1$2"; }

check() {
  local release=$1 port
  for port in 18401 18402; do
    for _ in $(seq 60); do fetch $port /health/ready >/dev/null 2>&1 && break; sleep 1; done
    fetch $port /health/ready >/dev/null || { say "程序没有就绪（$port）"; return 1; }
    fetch $port /version | grep -q "\"gitCommit\":\"$release" || { say "版本不对（$port）"; return 1; }
  done
  # 先收下整页再查找：grep -q 提前结束会让 curl 报错。
  local page heads; page=$(fetch 18401 /) && grep -q '/assets/index-' <<<"$page" || { say "首页打不开"; return 1; }
  heads=$(fetch 18401 /api/v2/sync/heads) && [ -n "$heads" ] || { say "基础数据读不到"; return 1; }
  # 开源版不带三维模型，装好后在「数据更新」里下载。
  [ ! -f "$ROOT/releases/$release/web/models3d/library.json" ] || fetch 18401 /models3d/library.json >/dev/null || { say "3D 模型读不到"; return 1; }
}

# 网关配置跟着版本走。换上之后从外面的地址再检查一遍，不正常就放回原来的配置。
gateway() {
  local next=$ROOT/releases/$1/gateway-$YHC_ENVIRONMENT.caddy live=${YHC_GATEWAY_FILE:-} before=$ROOT/gateway.before
  [ -n "$live" ] && [ -f "$next" ] && ! cmp -s "$next" "$live" || return 0
  "$YHC_GATEWAY_BIN" validate --config "$next" --adapter caddyfile >"$ROOT/gateway.log" 2>&1 || { say "新的网关配置有问题"; tail -3 "$ROOT/gateway.log" | cut -c1-300; return 1; }
  cp "$live" "$before"; cat "$next" > "$live"; $YHC_GATEWAY_RESTART || true
  if public "$1"; then say "网关已更新"; return 0; fi
  say "网关没有正常打开，放回原来的配置"; cat "$before" > "$live"; $YHC_GATEWAY_RESTART || true; return 1
}

public() { # 经过网关访问，只看应答，不查证书
  local host=${YHC_ORIGIN#https://}
  for _ in $(seq 30); do
    curl --noproxy '*' -fksS -m 5 --resolve "$host:443:127.0.0.1" "$YHC_ORIGIN/version" 2>/dev/null | grep "\"gitCommit\":\"$1" >/dev/null && return 0
    sleep 1
  done
  return 1
}

status() {
  say "正在运行的程序"
  docker ps --format '{{.Names}}' | sort | while read -r name; do
    printf '%-26s 版本 %-10s 内存 %s\n' "$name" "$(label "$name" | sed 's/^$/-/')" \
      "$(docker stats --no-stream --format '{{.MemUsage}}' "$name" | cut -d/ -f1)"
  done
  local old; old=$(label yhc-site-previous || true); say "停着、留作退回的版本：${old:-无}"
  say "留着的旧版本（yes 可以退回，no 数据库已改动、不能退回）"; versions
  say "逐小时气候文件：需要 $(sql -c 'select count(distinct artifact_sha256) from weather_resource_current') 份，缺 $(comm -23 \
    <(sql -c "select distinct artifact_sha256||'.json.gz' from weather_resource_current" | LC_ALL=C sort) \
    <(ls "$ROOT/data/catalog/weather-resource/annual" 2>/dev/null | LC_ALL=C sort) | wc -l) 份"
  say "气候数据还缺小时的地区：$(sql -c "select count(*) from weather_resource_current where (metadata#>>'{summary,ghi_w_m2,validHours}')::int < (metadata#>>'{summary,ghi_w_m2,expectedHours}')::int") 个（更新后十几分钟内自动补齐）"
  tail -n 1 "$ROOT/data/climate-hours.log" 2>/dev/null | cut -c1-300 || true
  free -m | awk 'NR==2{print "== 内存 共 "$2" MB，可用 "$7" MB"}'; df -h / | awk 'NR==2{print "== 硬盘 共 "$2"，可用 "$4}'
}

backup() {
  local file=$ROOT/backups/database-$(date +%Y%m%d-%H%M%S).dump
  mkdir -p "$ROOT/backups"
  docker exec $PG pg_dump -U yhcpower_app -d yhcpower -Fc > "$file.partial"
  docker exec -i $PG pg_restore --list < "$file.partial" >/dev/null
  mv "$file.partial" "$file"; say "已备份数据库：$file"
  ls -1t "$ROOT"/backups/database-*.dump | tail -n +6 | xargs -r rm -f --
}

# 每天 3:30 备份数据库、云端项目、配置和密钥，保留 14 天。已经有每日备份的服务器沿用原来的文件夹和时间。
daily_backup() {
  local from unit=/etc/systemd/system/yhc-backup name; from=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
  [ -f "$from/backup.sh" ] || from=$from/../production  # 在源码文件夹里运行时
  [ -f "$from/backup.sh" ] && [ -f "$from/offsite.sh" ] && command -v systemctl >/dev/null || return 1
  if [ -z "${YHC_BACKUP_DIR:-}" ]; then
    YHC_BACKUP_DIR=$(sed -n 's/^Environment=.*YHC_BACKUP_DIR=\([^ "]*\).*/\1/p' $unit.service 2>/dev/null | head -1) || true
    YHC_BACKUP_DIR=${YHC_BACKUP_DIR:-/var/backups/yhcpower}
    [ -z "$(tail -c 1 "$ROOT/site.env")" ] || echo >>"$ROOT/site.env"
    echo "YHC_BACKUP_DIR=$YHC_BACKUP_DIR" >>"$ROOT/site.env"
  fi
  install -d -m 711 "$YHC_BACKUP_DIR" || return 1  # 网站只能看到最近一次备份的时间，读不到备份的内容
  mkdir -p "$ROOT/backup"
  for name in backup offsite; do install -m 755 "$from/$name.sh" "$ROOT/backup/$name.sh" || return 1; done
  cat >$unit.service <<END || return 1
[Unit]
Description=YHCPowerOS daily backup
[Service]
Type=oneshot
Nice=10
Environment=YHC_BACKUP_DIR=$YHC_BACKUP_DIR YHC_BACKUP_DATABASE=yhcpower YHC_BACKUP_KEEP_DAYS=14
Environment="YHC_BACKUP_PG_DUMP=docker exec $PG pg_dump -U yhcpower_app"
Environment="YHC_BACKUP_FILES=$ROOT/data/cloud-projects $ROOT/data/site-config $ROOT/data/ai $ROOT/secrets $ROOT/private $ROOT/site.env $ROOT/api.env"
Environment="YHC_BACKUP_STATIC=$ROOT/own $ROOT/data/content $ROOT/data/catalog"
Environment="YHC_BACKUP_UPLOAD=/bin/sh $ROOT/backup/offsite.sh"
ExecStart=/bin/sh $ROOT/backup/backup.sh
END
  [ -f $unit.timer ] || printf '[Unit]\nDescription=YHCPowerOS daily backup\n[Timer]\nOnCalendar=*-*-* 03:30:00\nPersistent=true\n[Install]\nWantedBy=timers.target\n' >$unit.timer
  systemctl daemon-reload && systemctl enable -q --now yhc-backup.timer
}

first_backup() { # 刚装好时马上备份一次，不用等到夜里
  [ -f "${YHC_BACKUP_DIR:-}/LAST_OK" ] || systemctl start --no-block yhc-backup.service || true
}

keep_gateway() { # 早先的版本没有自带网关配置：把正在用的存进去，退回时用得上
  local now; now=$(label yhc-site) || return 0
  local own=$ROOT/releases/$now/gateway-$YHC_ENVIRONMENT.caddy
  [ -z "${YHC_GATEWAY_FILE:-}" ] || [ ! -d "${own%/*}" ] || [ -f "$own" ] || cp "$YHC_GATEWAY_FILE" "$own"
}

park() { # 当前版本停下，留作退回
  local name
  label yhc-site >"$ROOT/.switching" || rm -f "$ROOT/.switching"  # 中途断电时 recover 换回这个版本
  for name in yhc-site yhc-admin; do
    exists $name || continue
    docker rm -f $name-previous >/dev/null 2>&1 || true
    docker stop -t 20 $name >/dev/null; docker update --restart no $name >/dev/null; docker rename $name $name-previous
  done
}

restore() { # 换回停着的版本
  local name release; release=$(label yhc-site-previous) || { say "没有可以退回的版本"; return 1; }
  echo "$release" >"$ROOT/.switching"
  for name in yhc-site yhc-admin; do
    docker rm -f $name >/dev/null 2>&1 || true
    docker rename $name-previous $name; docker update --restart unless-stopped $name >/dev/null; docker start $name >/dev/null
  done
  ln -sfn "releases/$release" "$ROOT/current"; check "$release" && gateway "$release" || return 1
  rm -f "$ROOT/.switching"; say "已换回版本 $release"
}

# 更新做到一半中断了：新版本已经能用就留着，否则换回中断前记下的版本。
recover() {
  local name keep release
  database
  release=$(label yhc-site || true); keep=$(cat "$ROOT/.switching" 2>/dev/null || echo "$release")
  if ! { [ -n "$release" ] && running yhc-site && running yhc-admin && check "$release"; }; then
    for name in yhc-site yhc-admin; do
      if [ "$(label $name || true)" != "$keep" ] && [ "$(label $name-previous || true)" = "$keep" ]; then
        docker rm -f $name >/dev/null 2>&1 || true; docker rename $name-previous $name
      fi
      exists $name || { say "没有可以恢复的版本"; return 1; }
      docker update --restart unless-stopped $name >/dev/null; docker start $name >/dev/null
    done
    release=$keep; check "$release"
  fi
  ln -sfn "releases/$release" "$ROOT/current"; gateway "$release"; rm -f "$ROOT/.switching"; say "网站正常，版本 $release"
}

# 更新助手和总后台交换信息的文件夹：状态由助手写，总后台只能在 requests 里留申请。
updater_folder() {
  mkdir -p "$ROOT/data/updater/requests"; chmod 755 "$ROOT/data/updater"
  chown "$YHC_UID:$YHC_GID" "$ROOT/data/updater/requests"; chmod 700 "$ROOT/data/updater/requests"
}

updater() { # 更新助手从固定的两个公开仓库更新。签名公钥随程序提供，已经有的不换。
  local home=$ROOT/updater
  mkdir -p "$home"
  [ -f "$home/release-key.pub" ] || cp "$ROOT/current/release-key.pub" "$home/release-key.pub" 2>/dev/null ||
    { say "这个版本没有带签名公钥，不能安装更新助手"; return 1; }
  python3 -I "$ROOT/current/updater.py" selftest >/dev/null || { say "服务器上缺少 python3 或 openssl"; return 1; }
  updater_folder; chmod 700 "$home"
  cp "$ROOT/current/updater.py" "$home/updater.py"
  cat > /etc/systemd/system/yhc-updater.service <<END
[Unit]
Description=YHCPowerOS updater
After=docker.service network-online.target
Wants=network-online.target
[Service]
Environment=HOME=/root YHC_ROOT=$ROOT
ExecStart=/usr/bin/python3 -I $home/updater.py run
Restart=always
RestartSec=5
KillMode=process
[Install]
WantedBy=multi-user.target
END
  systemctl daemon-reload; systemctl enable -q yhc-updater; systemctl restart yhc-updater
  for _ in $(seq 40); do
    [ "$ROOT/data/updater/status.json" -nt /etc/systemd/system/yhc-updater.service ] && { say "更新助手已在运行，以后在总后台「系统更新」页面更新"; return 0; }
    sleep 1
  done
  say "更新助手没有启动"; journalctl -u yhc-updater -n 15 --no-pager | cut -c1-300; return 1
}

# 这台服务器自有的内容：商标、图片、3D 模型、知识库图片、网关配置。公开的程序里没有它们，换版本时放回原来的位置。
# 文件夹里的路径和 release 相同。用硬链接，不多占硬盘。
own_content() {
  [ -d "$ROOT/own" ] || return 0
  cp -alf "$ROOT/own/." "$1/"
}

own_install() { # 更新包带着自有内容时换上
  [ -d "$1/own" ] || return 0
  rm -rf -- "$ROOT/own.new"; cp -r "$1/own" "$ROOT/own.new"; chmod -R a+rX "$ROOT/own.new"
  rm -rf -- "$ROOT/own.old"; [ ! -e "$ROOT/own" ] || mv "$ROOT/own" "$ROOT/own.old"
  mv "$ROOT/own.new" "$ROOT/own"; rm -rf -- "$ROOT/own.old"; say "已放好这台服务器自有的内容"
}

# 程序在版本文件夹里，运行环境（Python 和依赖）单独一份，很少变化。早先的更新包把两者做在一个镜像里。
runtime() {
  local package=$1 release=$2 id; id=$(cat "$package/RUNTIME" 2>/dev/null || true)
  [ ! -f "$package/image.tar.gz" ] || docker load -qi "$package/image.tar.gz" >/dev/null
  [ -n "$id" ] || return 0
  docker image inspect "$IMAGE:runtime-$id" >/dev/null 2>&1 || { say "缺少运行环境 $id"; return 1; }
  docker tag "$IMAGE:runtime-$id" "$IMAGE:$release"
}

# 留着的旧版本，新装的在前。
old_versions() {
  local item now; now=$(label yhc-site)
  ls -1dt "$ROOT"/releases/*/ | while read -r item; do item=$(basename "$item"); [ "$item" = "$now" ] || echo "$item"; done
}

# 退回只换程序，数据库不退。只保证数据库能配合紧挨着的上一个版本；再往前的，要自带全部已经执行过的数据库改动才能退回。
safe() {
  [ "$1" != "$(label yhc-site-previous || true)" ] || return 0
  docker image inspect "$IMAGE:$1" >/dev/null 2>&1 || return 1
  local applied own missing
  applied=$(sql -c 'select version from schema_migration') && [ -n "$applied" ] || return 1
  own=$(ls "$ROOT/releases/$1/migrations" 2>/dev/null) || return 1
  missing=$(comm -23 <(LC_ALL=C sort <<<"$applied") <(sed -n 's/\.up\.sql$//p' <<<"$own" | LC_ALL=C sort)); [ -z "$missing" ]
}

versions() {
  local item
  for item in $(old_versions); do if safe "$item"; then echo "$item yes"; else echo "$item no"; fi; done
}

prune() { # 当前和停着的上一个版本总是保留，其余的旧版本超过设定的数量才删除最早的
  local now old item left kept images; now=$(label yhc-site); old=$(label yhc-site-previous || true)
  left=$(cat "$ROOT/updater/keep" 2>/dev/null || true); [[ $left =~ ^([1-9][0-9]?|100)$ ]] || left=5
  kept=("$now" ${old:+"$old"}); [ -z "$old" ] || left=$((left - 1))
  for item in $(old_versions); do
    [ "$item" != "$old" ] || continue
    if [ $left -gt 0 ]; then kept+=("$item"); left=$((left - 1)); else rm -rf -- "${ROOT:?}/releases/$item"; fi
  done
  images=$(for item in "${kept[@]}"; do docker image inspect -f '{{.Id}}' "$IMAGE:$item" 2>/dev/null || true; done)
  docker images --format '{{.Tag}}' $IMAGE | while read -r item; do
    [[ " ${kept[*]} " != *" $item "* ]] || continue
    case $item in runtime-*) grep -qx "$(docker image inspect -f '{{.Id}}' "$IMAGE:$item")" <<<"$images" && continue ;; esac
    docker rmi "$IMAGE:$item" >/dev/null || true
  done
}

# 退回到指定的旧版本。紧挨着的上一个还停着，直接换回；更早的重新启动，检查不通过就换回现在的版本。
go_back() {
  local release=$1 now; now=$(label yhc-site || true)
  if [ "$release" = "$(label yhc-site-previous || true)" ]; then
    if restore; then return 0; fi
    say "新版本检查没有通过"; [ -d "$ROOT/releases/${now:-none}" ] || return 1
    docker rm -f yhc-site yhc-admin >/dev/null 2>&1 || true
    start_release "$now" && check "$now" && gateway "$now" && rm -f "$ROOT/.switching" && say "已换回版本 $now"; return 1
  fi
  grep -qx "$release" <<<"$(old_versions)" || { say "没有这个版本，什么都没有改动"; return 1; }
  safe "$release" || { say "数据库已改动，不能退回到 $release。什么都没有改动"; return 1; }
  keep_gateway; park; say "旧版本已停"
  if start_release "$release" && check "$release" && gateway "$release"; then
    rm -f "$ROOT/.switching"; say "已换回版本 $release"
  else
    say "新版本检查没有通过"; docker logs --tail 30 yhc-site 2>&1 | cut -c1-300 || true; restore; return 1
  fi
}

# 更新包带着数据表格时导入一次。以前导入过的不再导入，后台改过的数据保持不变。没有成功也不影响网站使用。
sheets() {
  [ -f "$ROOT/releases/$1/sheets/index.json" ] || return 0
  say "导入更新包里的数据表格"
  docker exec -e YHCPOWER_BACKGROUND_TASKS=0 yhc-admin /bin/sh -ec "$CONNECT"'
    exec python -m yhcpower_platform.data_import.bundled /srv/release/sheets' 2>"$ROOT/sheets.log" ||
    { say "有表格没有导入，网站照常使用"; tail -3 "$ROOT/sheets.log" | cut -c1-300; }
}

# 气候数据缺的小时按前后数值补齐，新装的服务器也一样。第一次约十分钟，在后台进行；补齐过就不再改动。
# 没有成功不影响网站使用，下次更新时再补。旧文件和旧项目采用的旧版本都保留。
climate() {
  local log=$ROOT/data/climate-hours.log
  : >"$log"; chown "$YHC_UID:$YHC_GID" "$log"  # 文件夹属于 root，网站程序不能自己新建
  docker exec -d -e YHCPOWER_BACKGROUND_TASKS=0 yhc-admin /bin/sh -ec "$CONNECT"'
    exec nice -n 10 python -m yhcpower_platform.weather_resource.gap_fill >/srv/data/climate-hours.log 2>&1' ||
    say "气候数据没有开始补齐，网站照常使用"
}

# 自己采集气候数据（规则见 docs/data-collection）。表格先检查，有错就不开始；采集在后台进行，断开窗口不影响。
climate_collect() {
  local file=${1:-} folder=$ROOT/data/climate-collect run
  install -d -o "$YHC_UID" -g "$YHC_GID" -m 755 "$folder"
  run='exec python -m yhcpower_platform.weather_resource.collect'
  if [ -z "$file" ]; then
    docker exec -e YHCPOWER_BACKGROUND_TASKS=0 yhc-admin /bin/sh -ec "$CONNECT $run table /srv/data/climate-collect/places.xlsx"
    say "地点表：$folder/places.xlsx。填好坐标后运行：site.sh climate-collect <填好的表格>"
    return
  fi
  if docker exec yhc-admin /bin/sh -c 'grep -lsa "weather_resource.collec[t]" /proc/[0-9]*/cmdline' >/dev/null; then
    say "正在采集，进度："; tail -3 "$folder/collect.log"; return
  fi
  [ -f "$file" ] || { say "找不到表格 $file"; return 1; }
  [ "$(readlink -f "$file")" = "$folder/filled.xlsx" ] || install -o "$YHC_UID" -g "$YHC_GID" -m 644 "$file" "$folder/filled.xlsx"
  docker exec -e YHCPOWER_BACKGROUND_TASKS=0 yhc-admin /bin/sh -ec "$CONNECT $run check /srv/data/climate-collect/filled.xlsx" || return 1
  docker exec -d -e YHCPOWER_BACKGROUND_TASKS=0 yhc-admin /bin/sh -ec "$CONNECT"'
    exec nice -n 10 python -m yhcpower_platform.weather_resource.collect run /srv/data/climate-collect/filled.xlsx \
      >/srv/data/climate-collect/collect.log 2>&1'
  say "已在后台开始采集。再次运行同一条命令可以看进度，记录在 $folder/collect.log"
}

update() {
  local package release folder; package=$(readlink -f "$1"); release=$(cat "$package/RELEASE"); folder=$ROOT/releases/$release
  [[ $release =~ ^[0-9a-f]{7,40}$ ]] || { say "更新包不完整"; return 1; }
  [ "$(label yhc-site || true)" != "$release" ] || { say "已经是这个版本"; sheets "$release"; climate; oem_install "$package" || true; status; return; }
  (cd "$package" && sha256sum --quiet -c SHA256SUMS >/dev/null 2>&1) || { say "更新包不完整，什么都没有改动"; return 1; }
  say "装入新版本 $release"
  rm -rf -- "$folder"; mkdir -p "$ROOT/releases"; cp -r "$package/release" "$folder"; chmod -R a+rX "$folder"; chmod 755 "$ROOT" "$ROOT/releases"
  runtime "$package" "$release" || return 1
  own_install "$package"; own_content "$folder"
  database; ! exists yhc-site || backup
  # 测试服显示品牌公钥，没有密钥时自动新建。正式服不在更新时新建。
  [ "$YHC_ENVIRONMENT" != staging ] || oem_key || true
  daily_backup || say "每日备份没有设置好，不影响网站使用"
  keep_gateway; park; say "旧版本已停"
  if migrate "$folder" && seed "$package" && start_release "$release" && check "$release" && gateway "$release"; then
    rm -f "$ROOT/.switching"; prune; say "更新完成"; sheets "$release"; climate; oem_install "$package" || true; first_backup; status; first_sign_in || true
  else
    say "新版本检查没有通过"; docker logs --tail 30 yhc-site 2>&1 | cut -c1-300 || true
    if exists yhc-site-previous; then restore; else docker rm -f yhc-site yhc-admin >/dev/null 2>&1 || true; fi
    return 1
  fi
}

case ${1:-} in
  update) alone; update "${2:?需要更新包文件夹}" ;;
  rollback) alone; [ -n "${2:-}" ] || exists yhc-site-previous || { say "没有可以退回的版本"; exit 1; }; go_back "${2:-$(label yhc-site-previous)}"; status ;;
  versions) versions ;;
  prune) alone "-w 600"; prune ;;
  status) status ;;
  recover) alone "-w 1800"; recover ;;
  updater) updater ;;
  climate) climate ;;
  climate-collect) climate_collect "${2:-}" ;;
  oem-key) oem_key "${2:-}" ;;
  oem-apply) oem_apply ;;
  setup-code) setup_code ;;
  daily-backup) daily_backup; first_backup ;;
  *) sed -n '2,16p' "$0"; exit 64 ;;
esac

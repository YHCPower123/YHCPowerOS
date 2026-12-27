#!/bin/bash
# 用每日备份恢复网站：搬到新服务器，或者把数据恢复到某一天。说明见 docs/guide。
#
#   sudo bash restore.sh <database-….dump>                       只恢复数据库，网站已经装好
#   sudo bash restore.sh <database-….dump> <files-….tar.gz>      新服务器：先放回配置和密钥，再安装网站，最后恢复数据库
#   sudo bash restore.sh <database-….dump> <files-….tar.gz> <static-….tar.gz>
#                                                                新服务器，并放回气候文件、图片、3D 模型和自己的商标
#
# 先恢复到另一个数据库，成功了才换上。没有恢复成功时，换回恢复以前的数据库。
set -euo pipefail
ROOT=${YHC_ROOT:-/srv/yhcpower}
here=$(cd "$(dirname "$0")" && pwd)
dump=${1:-} files=${2:-} static=${3:-}
say() { printf '== %s\n' "$*"; }
stop() { printf '\n停在这里：%s\n' "$*" >&2; exit 1; }
sql() { docker exec -i -e PGOPTIONS='-c client_min_messages=warning' yhc-postgres psql -X -v ON_ERROR_STOP=1 -qAt -U yhcpower_app "$@"; }

[ "$(id -u)" = 0 ] || stop "要用管理员权限运行，请在命令前面加 sudo"
[ -f "$dump" ] || stop "请写上数据库备份，例如：sudo bash $0 /var/backups/yhcpower/database-20270101-193000.dump"
if [ -n "$files" ]; then
  [ -f "$files" ] || stop "找不到 $files"
  [ ! -e "$ROOT/site.env" ] || stop "这台服务器已经装了网站，不会覆盖它的配置和密钥。只恢复数据库时，不要写第二个文件"
  grep -q "^${ROOT#/}/site.env$" <(tar -tzf "$files") || stop "$files 不是这个网站的备份"
  say "放回配置和密钥"
  [ -z "$static" ] || [ -f "$static" ] || stop "找不到 $static"
  tar -xzf "$files" -C / --same-owner "${ROOT#/}"
  if [ -n "$static" ]; then
    # 要在安装和下面检查“有没有收到过数据”之前放好，不然会当成新服务器重新下载
    say "放回气候文件、图片和 3D 模型"
    tar -xzf "$static" -C / --same-owner "${ROOT#/}" || stop "$static 没有解开，可能没有下载完整"
  fi
  chmod 755 "$ROOT" "$ROOT"/{secrets,data}; chmod 700 "$ROOT/private"
  origin=$(sed -n 's|^YHC_ORIGIN=https://||p' "$ROOT/site.env")
  bash "$here/install.sh" "$origin" || stop "网站没有装好。解决以后，再运行：sudo bash $0 $dump"
fi
docker container inspect yhc-site yhc-admin yhc-postgres >/dev/null 2>&1 || stop "这台服务器还没有装网站"

say "核对备份"
docker exec -i yhc-postgres pg_restore --list <"$dump" | grep "TABLE DATA public schema_migration" >/dev/null || stop "$dump 不完整，或者不是这个网站的数据库"
say "恢复到一个新的数据库，网站先照常运行"
sql -d postgres -c 'DROP DATABASE IF EXISTS yhcpower_new WITH (FORCE)' -c 'CREATE DATABASE yhcpower_new'
docker exec -i yhc-postgres pg_restore -U yhcpower_app -d yhcpower_new --no-owner --exit-on-error <"$dump" || stop "备份没有恢复成功，网站没有改动"
sql -d postgres -c 'GRANT CONNECT ON DATABASE yhcpower_new TO yhcpower_runtime'
# 备份里的结构要和现在的程序相同或更早；更早的由下面的 migrate 补齐
newer=$(comm -13 <(sql -d yhcpower -c 'SELECT version FROM schema_migration' | LC_ALL=C sort) <(sql -d yhcpower_new -c 'SELECT version FROM schema_migration' | LC_ALL=C sort) | wc -l)
[ "$newer" = 0 ] || stop "这份备份来自更新的版本。请先在总后台「系统更新」更新网站，再恢复。网站没有改动"
# 新服务器上还没有图片、3D 模型和气候文件：清掉“已经收到”的记录，下一次「数据更新」会重新下载
[ -n "$(ls "$ROOT/data/content" "$ROOT/data/catalog" 2>/dev/null | grep -v ':$')" ] || sql -d yhcpower_new -c 'DELETE FROM data_supply_part'

say "换上恢复好的数据库，网站停一会儿"
docker stop -t 20 yhc-site yhc-admin >/dev/null
sql -d postgres -c 'DROP DATABASE IF EXISTS yhcpower_before WITH (FORCE)' -c 'ALTER DATABASE yhcpower RENAME TO yhcpower_before' -c 'ALTER DATABASE yhcpower_new RENAME TO yhcpower'
release=$(docker container inspect -f '{{index .Config.Labels "yhc.release"}}' yhc-site)
network=$(docker container inspect -f '{{.HostConfig.NetworkMode}}' yhc-postgres)
migrate() {
  docker run --rm --network "$network" -e PGHOST=postgres -e PGDATABASE=yhcpower -e PGUSER=yhcpower_app \
    -v "$ROOT/private/postgres_password:/run/secrets/postgres_password:ro" -v "$ROOT/secrets/postgres_runtime_password:/run/secrets/postgres_runtime_password:ro" \
    -v "$ROOT/releases/$release/bootstrap-runtime-role.sh:/run/yhcpower/bootstrap-runtime-role.sh:ro" -v "$ROOT/releases/$release/migrations:/run/yhcpower/migrations:ro" \
    --entrypoint /bin/sh postgres:17-alpine /run/yhcpower/bootstrap-runtime-role.sh "$1" >/dev/null
}
ready() { local port; for port in 18401 18402; do curl -fsS -o /dev/null --retry 60 --retry-delay 1 --retry-all-errors -m 5 "http://127.0.0.1:$port/health/ready" 2>/dev/null || return 1; done; }
if migrate role-bootstrap && migrate migrate && docker start yhc-site yhc-admin >/dev/null && ready; then
  say "恢复完成。恢复以前的数据库留着，名字是 yhcpower_before，下一次恢复时才删除"
else
  docker stop -t 20 yhc-site yhc-admin >/dev/null || true
  sql -d postgres -c 'ALTER DATABASE yhcpower RENAME TO yhcpower_new' -c 'ALTER DATABASE yhcpower_before RENAME TO yhcpower'
  docker start yhc-site yhc-admin >/dev/null; stop "没有恢复成功，已换回恢复以前的数据库"
fi

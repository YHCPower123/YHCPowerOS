#!/bin/bash
# 在一台新的 Linux 服务器上安装整个网站。说明见 docs/guide。
#
#   sudo bash install.sh <网站域名>          正式网站
#   sudo bash install.sh <网站域名> test     测试网站：先收到新版本，用来试用
#
# 做这几件事：检查服务器，生成数据库密码，下载并核对最新版本，启动网站，装好更新助手、每日备份和网关（HTTPS）。
# 中途停下可以再运行一次，会接着做，已有的密码、配置和数据都不改动。
set -euo pipefail
ROOT=${YHC_ROOT:-/srv/yhcpower} BACKUP=/var/backups/yhcpower
here=$(cd "$(dirname "$0")" && pwd)
domain=${1:-} kind=${2:-}
say() { printf '== %s\n' "$*"; }
stop() { printf '\n安装停在这里：%s\n' "$*" >&2; exit 1; }
random() { head -c 32 /dev/urandom | base64 | tr -d '/+=\n'; }
used() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }  # 有程序在用这个端口
umask 022

[[ $domain =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || stop "请写上网站域名，只要小写的域名，例如：sudo bash $0 www.example.com"
[ -z "$kind" ] || [ "$kind" = test ] || stop "第二项只能是 test，或者不写"
[ "$(id -u)" = 0 ] || stop "要用管理员权限运行，请在命令前面加 sudo"

say "检查服务器"
[ "$(uname -s) $(uname -m)" = "Linux x86_64" ] || stop "只支持 64 位 Intel 或 AMD 的 Linux 服务器"
command -v systemctl >/dev/null || stop "这个系统没有 systemd，请换用 Ubuntu、Debian 等常见的服务器系统"
mkdir -p "$ROOT"
free=$(df -Pk "$ROOT" | awk 'NR==2{print int($4/1048576)}'); memory=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)
[ "$free" -ge 10 ] || stop "硬盘只剩 ${free} GB，至少要 10 GB，建议 40 GB 以上"
[ "$memory" -ge 1700 ] || stop "内存只有 ${memory} MB，至少要 2 GB，建议 4 GB"
need=()
for item in curl git openssl python3; do command -v $item >/dev/null || need+=($item); done
if ! command -v docker >/dev/null; then command -v apt-get >/dev/null && need+=(docker.io) || stop "请先安装 Docker，再运行一次"; fi
if [ ${#need[@]} -gt 0 ]; then
  say "安装需要的工具：${need[*]}"
  if command -v apt-get >/dev/null; then apt-get update -q >/dev/null && DEBIAN_FRONTEND=noninteractive apt-get install -yq "${need[@]}" >/dev/null
  elif command -v dnf >/dev/null; then dnf install -yq "${need[@]}"
  else stop "请先安装 ${need[*]}，再运行一次"; fi || stop "没有装上 ${need[*]}，请手工安装后再运行一次"
fi
docker info >/dev/null 2>&1 || systemctl start docker 2>/dev/null || true
docker info >/dev/null 2>&1 || stop "Docker 没有运行，请先启动它：systemctl start docker"

if [ -f "$ROOT/site.env" ]; then
  grep -qx "YHC_ORIGIN=https://$domain" "$ROOT/site.env" || stop "这台服务器已经装了另一个域名的网站，见 $ROOT/site.env。要换域名请看说明"
else
  say "生成配置和数据库密码"
  mkdir -p "$ROOT"/{private,secrets,data}; chmod 755 "$ROOT" "$ROOT"/{secrets,data}; chmod 700 "$ROOT/private"
  # 文件都写好以后才放 site.env：中途停下再运行时，这一段会重新检查
  [ -s "$ROOT/private/postgres_password" ] || random >"$ROOT/private/postgres_password"
  [ -s "$ROOT/secrets/postgres_runtime_password" ] || random >"$ROOT/secrets/postgres_runtime_password"
  chown 0:10001 "$ROOT/secrets/postgres_runtime_password"; chmod 440 "$ROOT/secrets/postgres_runtime_password"
  processes=$(nproc); [ "$processes" -le 4 ] || processes=4; [ "$memory" -ge 3500 ] || processes=1
  cat >"$ROOT/site.env.new" <<END
YHC_ENVIRONMENT=$([ "$kind" = test ] && echo staging || echo production)
YHC_ORIGIN=https://$domain
YHC_UID=10001
YHC_GID=10001
YHC_PROCESSES=$processes
YHC_BACKUP_DIR=$BACKUP
END
  mv "$ROOT/site.env.new" "$ROOT/site.env"
fi
install -d -m 711 "$BACKUP"  # 网站只能看到最近一次备份的时间，读不到备份的内容

say "下载数据库和网关程序"
for image in postgres:17-alpine caddy:2-alpine; do
  docker image inspect $image >/dev/null 2>&1 || docker pull -q $image >/dev/null ||
    stop "下载不了 $image。服务器在中国大陆时，要先给 Docker 设置镜像加速，见说明“下载不了数据库”"
done

if ! docker container inspect yhc-site >/dev/null 2>&1; then
  say "下载网站程序"
  mkdir -p "$ROOT"/updater "$ROOT"/data/updater/requests; chmod 700 "$ROOT/updater"
  [ -f "$ROOT/updater/release-key.pub" ] || cp "$here/release-key.pub" "$ROOT/updater/release-key.pub"
  YHC_ROOT=$ROOT python3 -I "$here/updater.py" install || stop "网站程序没有下载好，原因见上面一行"
  package=$ROOT/updater/work/unpacked
  YHC_ROOT=$ROOT bash "$package/release/site.sh" update "$package" || stop "网站没有启动，请把上面的内容发到开源仓库的 Issue"
  rm -rf -- "$package"
fi

say "安装更新助手"
YHC_ROOT=$ROOT bash "$ROOT/current/site.sh" updater || stop "更新助手没有启动"

say "设置每日备份"
install -D -m 755 "$here/../production/backup.sh" "$ROOT/backup/backup.sh"
cat >/etc/systemd/system/yhc-backup.service <<END
[Unit]
Description=YHCPowerOS daily backup
[Service]
Type=oneshot
Nice=10
Environment=YHC_BACKUP_DIR=$BACKUP YHC_BACKUP_DATABASE=yhcpower YHC_BACKUP_KEEP_DAYS=14
Environment="YHC_BACKUP_PG_DUMP=docker exec yhc-postgres pg_dump -U yhcpower_app"
Environment="YHC_BACKUP_FILES=$ROOT/data/cloud-projects $ROOT/data/site-config $ROOT/data/ai $ROOT/secrets $ROOT/private $ROOT/site.env $ROOT/api.env"
ExecStart=/bin/sh $ROOT/backup/backup.sh
END
printf '[Unit]\nDescription=YHCPowerOS daily backup\n[Timer]\nOnCalendar=*-*-* 03:30:00\nPersistent=true\n[Install]\nWantedBy=timers.target\n' >/etc/systemd/system/yhc-backup.timer
systemctl daemon-reload; systemctl enable -q --now yhc-backup.timer; systemctl start yhc-backup.service || say "第一次备份没有成功，不影响网站使用。查看原因：journalctl -u yhc-backup"

# 网关：对外提供 HTTPS，证书自动申请和续期。服务器上已经有别的网站时不抢端口。
gateway=caddy
if ! docker container inspect yhc-gateway >/dev/null 2>&1; then
  if used 80 || used 443; then gateway=other
  else
    say "启动网关"
    mkdir -p "$ROOT/gateway/data"
    [ -f "$ROOT/gateway/Caddyfile" ] || sed "s/www\.example\.com/$domain/g; s|/srv/yhcpower|$ROOT|g" "$here/gateway.caddy" >"$ROOT/gateway/Caddyfile"
    # 网关只用得到网页文件，盖住存放密码和数据的文件夹
    docker run -d --name yhc-gateway --network host --restart unless-stopped --log-opt max-size=20m --log-opt max-file=3 \
      -v "$ROOT:$ROOT:ro" --tmpfs "$ROOT/private" --tmpfs "$ROOT/secrets" --tmpfs "$ROOT/data" --tmpfs "$ROOT/updater" \
      -v "$ROOT/gateway/Caddyfile:/etc/caddy/Caddyfile:ro" -v "$ROOT/gateway/data:/data" caddy:2-alpine >/dev/null
  fi
fi

echo
if [ $gateway = other ]; then
  say "网站已经装好，还差一步：这台服务器的 80 或 443 端口已被其他程序使用"
  echo "   请在原来的 Nginx 或 Caddy 里增加这个网站，配置照着 $here/gateway.nginx.conf 或 gateway.caddy 写"
else
  for _ in $(seq 30); do curl -fsS -m 5 "https://$domain/version" >/dev/null 2>&1 && opened=1 && break; sleep 2; done
  if [ "${opened:-}" = 1 ]; then say "安装完成，网站已经可以打开：https://$domain"
  else
    say "网站已经装好，但 https://$domain 还打不开"
    echo "   请检查：域名是否解析到这台服务器；云服务器的安全组是否放行 80 和 443 端口；域名在中国大陆是否已备案"
    echo "   改好以后几分钟内会自动打开。查看原因：docker logs --tail 20 yhc-gateway"
  fi
fi
echo "   总后台：https://$domain/admin/ ，用上面的安装码设置管理员密码"
echo "   安装码找不到了，重新生成一个：sudo bash $ROOT/current/site.sh setup-code"

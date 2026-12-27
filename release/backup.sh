#!/bin/sh
# 每天备份一次数据库和服务器上保存的文件，保留 30 天。开源版由 deploy/site/install.sh 装好，每天自动运行。
#
#   YHC_BACKUP_DIR        备份放在哪里（必填），例如 /data/yhcpower-backup
#   YHC_BACKUP_DATABASE   数据库名（必填）
#   YHC_BACKUP_PG_DUMP    导出命令，默认 pg_dump。数据库在容器里时写成
#                         "docker compose -f /路径/compose.yml exec -T postgres pg_dump -U postgres"
#   YHC_BACKUP_FILES      需要一起备份的文件夹，空格分隔（云端项目、资料图片等），可不填
#   YHC_BACKUP_KEEP_DAYS  保留天数，默认 30
#   YHC_BACKUP_UPLOAD     备份完成后执行的上传命令，文件路径作为最后一个参数传入，可不填。
#                         例如 "ossutil cp -f" 加目标地址由运维按对象存储厂商填写；密钥放在该工具自己的配置里。
#
# 任何一步失败都以非零状态结束，并留下 FAILED 标记文件，监控据此告警。
set -eu

: "${YHC_BACKUP_DIR:?需要 YHC_BACKUP_DIR}"
: "${YHC_BACKUP_DATABASE:?需要 YHC_BACKUP_DATABASE}"
dump=${YHC_BACKUP_PG_DUMP:-pg_dump}
keep=${YHC_BACKUP_KEEP_DAYS:-30}
stamp=$(date -u +%Y%m%d-%H%M%S)
umask 077
mkdir -p "$YHC_BACKUP_DIR"
failed="$YHC_BACKUP_DIR/FAILED"
trap 'status=$?; if [ "$status" -ne 0 ]; then date -u +%Y-%m-%dT%H:%M:%SZ > "$failed"; rm -f "$YHC_BACKUP_DIR"/*.partial; fi; exit $status' EXIT

database="$YHC_BACKUP_DIR/database-$stamp.dump"
# 自带压缩的格式，可以只恢复其中一部分表。
$dump --format=custom --no-owner "$YHC_BACKUP_DATABASE" > "$database.partial"
# 太小说明没有导出到内容，不能当作备份留下。
[ "$(wc -c < "$database.partial")" -gt 10000 ]
mv "$database.partial" "$database"
made="$database"

if [ -n "${YHC_BACKUP_FILES:-}" ]; then
    files="$YHC_BACKUP_DIR/files-$stamp.tar.gz"
    # shellcheck disable=SC2086
    tar -czf "$files.partial" $YHC_BACKUP_FILES
    mv "$files.partial" "$files"
    made="$made $files"
fi

if [ -n "${YHC_BACKUP_UPLOAD:-}" ]; then
    for file in $made; do
        $YHC_BACKUP_UPLOAD "$file"
    done
fi

find "$YHC_BACKUP_DIR" -maxdepth 1 -type f \( -name 'database-*.dump' -o -name 'files-*.tar.gz' \) -mtime +"$keep" -delete
rm -f "$failed"
date -u +%Y-%m-%dT%H:%M:%SZ > "$YHC_BACKUP_DIR/LAST_OK"
echo "backup ok: $made"

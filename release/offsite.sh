#!/bin/sh
# 把一份每日备份再存一份到对象存储（总后台“系统配置”里填的那个私有存储桶，放在 backups/ 下面，保留 30 天）。
# 由 backup.sh 通过 YHC_BACKUP_UPLOAD 调用，文件路径是唯一的参数。密钥只在网站程序里，这里读不到也不需要。
#
# 没有设置对象存储时什么也不做。没有存成功不算每日备份失败（本机那份是好的），
# 只留下 OFFSITE_FAILED，总后台首页和企业微信会提醒“异地备份没有按时完成”。
set -u
file=${1:?需要备份文件}
folder=$(dirname "$file")
name=$(basename "$file")
status=0
# 每次备份先存数据库，再存文件：从数据库这一份开始重新记，后一份成功不能盖住前一份失败
case $name in database-*) rm -f "$folder/OFFSITE_FAILED" ;; esac
docker exec -i "${YHC_BACKUP_SITE:-yhc-site}" python -m yhcpower_platform.backup_copy "$name" "$(wc -c < "$file")" < "$file" || status=$?
case $status in
    0) case $name in static-*) echo "$name" > "$folder/STATIC_OFFSITE" ;; esac
       [ -f "$folder/OFFSITE_FAILED" ] || date -u +%Y-%m-%dT%H:%M:%SZ > "$folder/OFFSITE_OK" ;;
    3) ;;
    *) date -u +%Y-%m-%dT%H:%M:%SZ > "$folder/OFFSITE_FAILED" ;;
esac
exit 0

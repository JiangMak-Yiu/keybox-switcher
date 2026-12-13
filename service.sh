#!/system/bin/sh
# Keybox 切换器 - 自动更新后台循环
# 每小时醒一次，交给 api.sh autotick 判断是否到了间隔（默认 48 小时）

MODDIR=${0%/*}
[ -d "$MODDIR" ] || MODDIR=/data/adb/modules/keybox_switcher

# 等系统起来再干活
sleep 90

(
  while true; do
    [ -f "$MODDIR/disable" ] || [ -f "$MODDIR/remove" ] || {
      sh "$MODDIR/bin/api.sh" autotick >/dev/null 2>&1
    }
    sleep 3600
  done
) &

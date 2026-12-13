#!/system/bin/sh

# 不同 root 管理器的安装器函数不一定齐全，缺了就补一个等价实现
if ! command -v set_perm_recursive >/dev/null 2>&1; then
  set_perm_recursive() {
    chown -R "$2:$3" "$1" 2>/dev/null
    find "$1" -type d -exec chmod "$4" {} + 2>/dev/null
    find "$1" -type f -exec chmod "$5" {} + 2>/dev/null
  }
fi

if ! command -v set_perm >/dev/null 2>&1; then
  set_perm() {
    chown "$2:$3" "$1" 2>/dev/null
    chmod "$4" "$1" 2>/dev/null
  }
fi

if ! command -v grep_prop >/dev/null 2>&1; then
  grep_prop() { sed -n "s/^$1=//p" "$2" 2>/dev/null | head -n 1; }
fi

ui_print "- Keybox 切换器 $(grep_prop version "$MODPATH/module.prop")"
ui_print "- 目标文件: /data/adb/modules/oh_my_keymint/keybox.xml"
ui_print "- 装好后到模块页点「打开」进入 WebUI"

set_perm_recursive "$MODPATH" 0 0 0755 0644
set_perm_recursive "$MODPATH/bin" 0 0 0755 0755
set_perm_recursive "$MODPATH/webroot" 0 0 0755 0644
set_perm "$MODPATH/webroot" 0 0 0755
set_perm "$MODPATH/bin/api.sh" 0 0 0755
[ -f "$MODPATH/service.sh" ] && set_perm "$MODPATH/service.sh" 0 0 0755

mkdir -p /data/adb/keybox_switcher/store /data/adb/keybox_switcher/tmp /data/adb/keybox_switcher/backup 2>/dev/null
chmod 0700 /data/adb/keybox_switcher 2>/dev/null

if [ -f /data/adb/modules/oh_my_keymint/module.prop ]; then
  ui_print "- 已检测到 Oh My Keymint"
else
  ui_print "! 未检测到 Oh My Keymint 模块，装好后再回来替换"
fi

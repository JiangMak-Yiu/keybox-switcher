#!/system/bin/sh
# Keybox 切换器 - 后端
# 输出一律是 TAB 分隔的 "键<TAB>值" 行，方便 WebUI 解析

set -u

MODDIR=$(cd "${0%/*}/.." 2>/dev/null && pwd)
[ -n "${MODDIR:-}" ] || MODDIR=/data/adb/modules/keybox_switcher

STATE=/data/adb/keybox_switcher
STORE="$STATE/store"
TMP="$STATE/tmp"
BACKUP="$STATE/backup"
CONF="$STATE/config"
LOG="$STATE/apply.log"

ACTIVE_DIR=/data/misc/keystore/omk
ACTIVE_FILE="$ACTIVE_DIR/keybox.xml"
TARGET_NAME=keybox.xml
DEF_TARGET_DIR=/data/adb/modules/oh_my_keymint

AUTOSTATE="$STATE/autoupdate.state"
DEF_AUTO_URL="https://key.xn--9swa.com/keybox/latest.xml"

mkdir -p "$STORE" "$TMP" "$BACKUP" 2>/dev/null

# ---------- 工具 ----------
find_busybox() {
  for p in /data/adb/magisk/busybox /data/adb/ksu/bin/busybox /data/adb/ap/bin/busybox /system/xbin/busybox; do
    [ -x "$p" ] && { printf '%s' "$p"; return 0; }
  done
  command -v busybox 2>/dev/null
}
BB=$(find_busybox)

if command -v sha256sum >/dev/null 2>&1; then
  HASH_CMD="sha256sum"
elif [ -n "${BB:-}" ] && "$BB" sha256sum </dev/null >/dev/null 2>&1; then
  HASH_CMD="$BB sha256sum"
elif command -v md5sum >/dev/null 2>&1; then
  HASH_CMD="md5sum"
else
  HASH_CMD=""
fi

hash_of() {
  if [ -z "$HASH_CMD" ] || [ ! -f "$1" ]; then printf '%s' "-"; return 0; fi
  $HASH_CMD "$1" 2>/dev/null | awk '{print $1}'
}

size_of() {
  wc -c < "$1" 2>/dev/null | tr -d ' '
}

mtime_of() {
  stat -c %Y "$1" 2>/dev/null || printf '0'
}

b64d() {
  if command -v base64 >/dev/null 2>&1; then base64 -d; return $?; fi
  if [ -n "${BB:-}" ]; then "$BB" base64 -d; return $?; fi
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import sys,base64;sys.stdout.buffer.write(base64.b64decode(sys.stdin.read()))'; return $?
  fi
  return 1
}

cfg_get() {
  [ -f "$CONF" ] || return 0
  while IFS='=' read -r k v; do
    if [ "$k" = "$1" ]; then printf '%s' "$v"; return 0; fi
  done < "$CONF"
}

cfg_set() {
  k=$1; v=$2
  tf="$TMP/.cfg.$$"
  : > "$tf"
  if [ -f "$CONF" ]; then grep -v "^${k}=" "$CONF" >> "$tf" 2>/dev/null; fi
  printf '%s=%s\n' "$k" "$v" >> "$tf"
  mv -f "$tf" "$CONF"
}

# 自动更新状态表（key=value）
state_get() {
  [ -f "$AUTOSTATE" ] || return 0
  sed -n "s/^$1=//p" "$AUTOSTATE" 2>/dev/null | head -n 1
}

state_set() {
  k=$1; v=$2
  tf="$TMP/.auto.$$"
  : > "$tf"
  if [ -f "$AUTOSTATE" ]; then grep -v "^${k}=" "$AUTOSTATE" >> "$tf" 2>/dev/null; fi
  printf '%s=%s\n' "$k" "$v" >> "$tf"
  mv -f "$tf" "$AUTOSTATE"
}

valid_keybox() {
  [ -f "$1" ] || return 1
  sz=$(size_of "$1")
  case "$sz" in ''|*[!0-9]*) return 1 ;; esac
  [ "$sz" -gt 400 ] || return 1
  grep -q '<Keybox' "$1" 2>/dev/null || return 1
  grep -q '<PrivateKey' "$1" 2>/dev/null || return 1
  grep -q '<Certificate' "$1" 2>/dev/null || return 1
  return 0
}

keymint_pid() {
  p=$(pidof keymint 2>/dev/null | awk '{print $1}')
  [ -n "${p:-}" ] || p=$(pgrep -f 'oh_my_keymint' 2>/dev/null | head -n 1)
  printf '%s' "${p:-}"
}

log_line() {
  printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$LOG" 2>/dev/null
  # 只留最近 300 行
  if [ -f "$LOG" ]; then
    n=$(wc -l < "$LOG" 2>/dev/null | tr -d ' ')
    case "$n" in ''|*[!0-9]*) n=0 ;; esac
    if [ "$n" -gt 300 ]; then tail -n 300 "$LOG" > "$LOG.t" 2>/dev/null && mv -f "$LOG.t" "$LOG"; fi
  fi
}

fail() {
  printf 'ok\t0\n'
  printf 'msg\t%s\n' "$1"
  exit 1
}

# ---------- 命令 ----------
cmd_status() {
  tdir=$(cfg_get target_dir); [ -n "${tdir:-}" ] || tdir=$DEF_TARGET_DIR
  tdir=$(printf '%s' "$tdir" | sed 's:/*$::'); [ -n "$tdir" ] || tdir=/
  sync=$(cfg_get sync); [ -n "${sync:-}" ] || sync=1
  tfile="$tdir/$TARGET_NAME"

  printf 'target_dir\t%s\n' "$tdir"
  printf 'target_file\t%s\n' "$tfile"
  printf 'target_name\t%s\n' "$TARGET_NAME"
  printf 'sync\t%s\n' "$sync"
  printf 'hash_alg\t%s\n' "$([ -n "$HASH_CMD" ] && echo sha256 || echo none)"
  printf 'store\t%s\n' "$STORE"
  printf 'active_file\t%s\n' "$ACTIVE_FILE"

  if [ -f "$tfile" ]; then
    printf 'target_exists\t1\n'
    printf 'target_size\t%s\n' "$(size_of "$tfile")"
    printf 'target_mtime\t%s\n' "$(mtime_of "$tfile")"
    printf 'target_hash\t%s\n' "$(hash_of "$tfile")"
  else
    printf 'target_exists\t0\n'
  fi

  if [ -f "$ACTIVE_FILE" ]; then
    printf 'active_exists\t1\n'
    printf 'active_size\t%s\n' "$(size_of "$ACTIVE_FILE")"
    printf 'active_hash\t%s\n' "$(hash_of "$ACTIVE_FILE")"
    printf 'active_same\t%s\n' "$( [ -f "$tfile" ] && [ "$(hash_of "$ACTIVE_FILE")" = "$(hash_of "$tfile")" ] && echo 1 || echo 0 )"
  else
    printf 'active_exists\t0\n'
  fi

  pid=$(keymint_pid)
  printf 'keymint_pid\t%s\n' "$pid"
  printf 'keymint_running\t%s\n' "$( [ -n "$pid" ] && echo 1 || echo 0 )"

  if [ -f /data/adb/modules/oh_my_keymint/module.prop ]; then
    printf 'omk_version\t%s\n' "$(sed -n 's/^version=//p' /data/adb/modules/oh_my_keymint/module.prop | head -n 1)"
    printf 'omk_disabled\t%s\n' "$( [ -f /data/adb/modules/oh_my_keymint/disable ] && echo 1 || echo 0 )"
  else
    printf 'omk_version\t\n'
  fi

  # 安全补丁 / TEE / 启动链
  printf 'security_patch\t%s\n' "$(getprop ro.build.version.security_patch 2>/dev/null)"
  printf 'boot_state\t%s\n' "$(getprop ro.boot.verifiedbootstate 2>/dev/null)"
  teemode=none
  if [ -e /dev/trusty-ipc-dev0 ]; then
    teemode=trusty
  elif [ -e /dev/tee0 ] || [ -e /dev/teepriv0 ]; then
    teemode=optee
  elif [ "$(getprop ro.boot.keymaster 2>/dev/null)" = "1" ] || ls /dev/qsee* >/dev/null 2>&1; then
    teemode=qsee
  fi
  printf 'tee_mode\t%s\n' "$teemode"
  printf 'tee_strongbox\t%s\n' "$(printf '%s %s' "$(getprop ro.strongbox.manufacturer 2>/dev/null)" "$(getprop ro.strongbox.model 2>/dev/null)" | sed 's/^ *//;s/ *$//')"
  printf 'keymaster_hal\t%s\n' "$(getprop ro.boot.keymaster 2>/dev/null)"

  # 自动更新
  au=$(cfg_get auto_update); [ -n "${au:-}" ] || au=1
  ah=$(cfg_get auto_hours); [ -n "${ah:-}" ] || ah=48
  aurl=$(cfg_get auto_url); [ -n "${aurl:-}" ] || aurl=$DEF_AUTO_URL
  printf 'auto_update\t%s\n' "$au"
  printf 'auto_hours\t%s\n' "$ah"
  printf 'auto_url\t%s\n' "$aurl"
  printf 'auto_last_check\t%s\n' "$(state_get last_check)"
  printf 'auto_last_result\t%s\n' "$(state_get last_result)"
  printf 'auto_last_hash\t%s\n' "$(state_get last_hash)"

  n=0
  for d in "$STORE" /sdcard/Download /sdcard/Download/keybox /sdcard/keybox /sdcard/Documents/keybox "$MODDIR/keyboxs"; do
    [ -d "$d" ] || continue
    for f in "$d"/*.xml; do
      [ -f "$f" ] || continue
      n=$((n + 1))
    done
  done
  printf 'file_count\t%s\n' "$n"
  printf 'store_count\t%s\n' "$(ls -1 "$STORE"/*.xml 2>/dev/null | wc -l | tr -d ' ')"
  printf 'backup_count\t%s\n' "$(ls -1 "$BACKUP"/keybox-*.xml 2>/dev/null | wc -l | tr -d ' ')"
}

cmd_list() {
  n=0
  for d in "$STORE" /sdcard/Download /sdcard/Download/keybox /sdcard/keybox /sdcard/Documents/keybox "$MODDIR/keyboxs"; do
    [ -d "$d" ] || continue
    for f in "$d"/*.xml; do
      [ -f "$f" ] || continue
      n=$((n + 1))
      [ "$n" -gt 300 ] && return 0
      printf 'f\t%s\t%s\t%s\t%s\n' "$f" "$(size_of "$f")" "$(mtime_of "$f")" "$(hash_of "$f")"
    done
  done
  return 0
}

cmd_apply() {
  src=${1:-}
  tdir=${2:-}
  sync=${3:-}

  [ -n "${src:-}" ] || fail "没有指定源文件"
  [ -f "$src" ] || fail "源文件不存在"
  valid_keybox "$src" || fail "源文件不是有效的 keybox.xml"

  [ -n "${tdir:-}" ] || tdir=$(cfg_get target_dir)
  [ -n "${tdir:-}" ] || tdir=$DEF_TARGET_DIR
  tdir=$(printf '%s' "$tdir" | sed 's:/*$::'); [ -n "$tdir" ] || tdir=/
  case "$tdir" in
    /*) ;;
    *) fail "目标目录必须是绝对路径" ;;
  esac
  case "$tdir" in
    *..*) fail "目标路径不允许包含 .." ;;
  esac

  [ -n "${sync:-}" ] || sync=$(cfg_get sync)
  [ -n "${sync:-}" ] || sync=1

  tfile="$tdir/$TARGET_NAME"
  mkdir -p "$tdir" 2>/dev/null || fail "无法创建目标目录 $tdir"

  ts=$(date '+%Y%m%d-%H%M%S')
  if [ -f "$tfile" ]; then
    cp -f "$tfile" "$BACKUP/keybox-$ts.xml" 2>/dev/null
  fi

  cp -f "$src" "$TMP/keybox.new.$$" 2>/dev/null || fail "写入临时文件失败"
  valid_keybox "$TMP/keybox.new.$$" || fail "复制后校验失败"
  cp -f "$TMP/keybox.new.$$" "$tfile" 2>/dev/null || fail "写入 $tfile 失败"
  chmod 0600 "$tfile" 2>/dev/null
  chown 0:0 "$tfile" 2>/dev/null

  aok=0
  if [ "$sync" = "1" ]; then
    mkdir -p "$ACTIVE_DIR" 2>/dev/null
    if [ -f "$ACTIVE_FILE" ]; then
      # 原地写入，保留 inode / 属主 / SELinux 标签，触发 keymint 的 inotify 监听
      cat "$TMP/keybox.new.$$" > "$ACTIVE_FILE" 2>/dev/null || cp -f "$TMP/keybox.new.$$" "$ACTIVE_FILE" 2>/dev/null
    else
      cp -f "$TMP/keybox.new.$$" "$ACTIVE_FILE" 2>/dev/null
    fi
    chmod 0600 "$ACTIVE_FILE" 2>/dev/null
    chown 1017:1017 "$ACTIVE_FILE" 2>/dev/null
    restorecon "$ACTIVE_FILE" >/dev/null 2>&1
    [ -f "$ACTIVE_FILE" ] && aok=1
  fi

  rm -f "$TMP/keybox.new.$$"

  # 备份只留最近 10 份
  ls -1t "$BACKUP"/keybox-*.xml 2>/dev/null | tail -n +11 | while IFS= read -r old; do rm -f "$old"; done

  log_line "apply src=$src -> $tfile sync=$sync"

  printf 'ok\t1\n'
  printf 'target\t%s\n' "$tfile"
  printf 'target_hash\t%s\n' "$(hash_of "$tfile")"
  printf 'target_size\t%s\n' "$(size_of "$tfile")"
  printf 'active_ok\t%s\n' "$aok"
  printf 'active_hash\t%s\n' "$(hash_of "$ACTIVE_FILE")"
  printf 'backup\t%s\n' "$([ -f "$BACKUP/keybox-$ts.xml" ] && echo "$BACKUP/keybox-$ts.xml")"
  printf 'keymint_running\t%s\n' "$( [ -n "$(keymint_pid)" ] && echo 1 || echo 0 )"
  return 0
}

cmd_save() {
  name=${1:-keybox.xml}
  data=${2:-}
  [ -n "${data:-}" ] || fail "没有内容"

  base=$(printf '%s' "$name" | sed 's/[^A-Za-z0-9._-]/_/g')
  case "$base" in
    *.xml) ;;
    *) base="$base.xml" ;;
  esac
  case "$base" in
    .xml) base="keybox.xml" ;;
  esac

  tmpf="$TMP/save.$$"
  printf '%s' "$data" | b64d > "$tmpf" 2>/dev/null || fail "base64 解码失败"
  valid_keybox "$tmpf" || { rm -f "$tmpf"; fail "内容不是有效的 keybox.xml"; }

  h=$(hash_of "$tmpf")
  for ex in "$STORE"/*.xml; do
    [ -f "$ex" ] || continue
    if [ "$(hash_of "$ex")" = "$h" ]; then
      rm -f "$tmpf"
      printf 'ok\t1\n'
      printf 'path\t%s\n' "$ex"
      printf 'hash\t%s\n' "$h"
      printf 'size\t%s\n' "$(size_of "$ex")"
      printf 'dedup\t1\n'
      return 0
    fi
  done

  f="$STORE/$base"
  if [ -f "$f" ]; then
    i=1
    stem=${base%.xml}
    while [ -f "$STORE/${stem}-$i.xml" ]; do i=$((i + 1)); done
    f="$STORE/${stem}-$i.xml"
  fi
  mv -f "$tmpf" "$f" 2>/dev/null || fail "保存失败"
  chmod 0600 "$f" 2>/dev/null
  printf 'ok\t1\n'
  printf 'path\t%s\n' "$f"
  printf 'hash\t%s\n' "$h"
  printf 'size\t%s\n' "$(size_of "$f")"
  printf 'dedup\t0\n'
  return 0
}

cmd_rm() {
  p=${1:-}
  case "$p" in
    "$STORE"/*) ;;
    *) fail "只允许删除密钥库内的文件" ;;
  esac
  [ -f "$p" ] || fail "文件不存在"
  rm -f "$p" || fail "删除失败"
  printf 'ok\t1\n'
}

cmd_cat() {
  p=${1:-}
  case "$p" in
    "$STORE"/*|"$TMP"/*|"$MODDIR"/*) ;;
    /sdcard/*|/storage/emulated/0/*|/storage/*/*)
      case "$p" in
        *.xml) ;;
        *) fail "只允许读取 .xml 文件" ;;
      esac
      ;;
    *) fail "不允许读取该路径" ;;
  esac
  [ -f "$p" ] || fail "文件不存在"
  cat "$p"
}

cmd_download() {
  url=${1:-}
  [ -n "${url:-}" ] || fail "缺少 URL"
  out="$TMP/dl.$$"
  err="$TMP/dl.$$.err"
  rm -f "$TMP"/dl.* 2>/dev/null
  rm -f "$out" "$err"

  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --connect-timeout 12 -m 90 -A 'keybox-switcher/1.0' -o "$out" "$url" 2>"$err"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T 30 -O "$out" "$url" 2>"$err"
  elif [ -n "${BB:-}" ]; then
    "$BB" wget -q -T 30 -O "$out" "$url" 2>"$err"
  else
    fail "系统里没有 curl / wget"
  fi

  if [ ! -s "$out" ]; then
    msg=$(head -c 200 "$err" 2>/dev/null | tr '\n' ' ')
    rm -f "$out"
    fail "下载失败 ${msg:-（空响应）}"
  fi
  printf 'ok\t1\n'
  printf 'path\t%s\n' "$out"
  printf 'size\t%s\n' "$(size_of "$out")"
}

cmd_revoked() {
  serial=${1:-}
  [ -n "${serial:-}" ] || fail "缺少序列号"
  s=$(printf '%s' "$serial" | tr -d ':' | tr 'a-f' 'A-F')
  f="$TMP/status.json"
  fresh=0
  if [ -f "$f" ]; then
    mt=$(mtime_of "$f"); now=$(date +%s)
    case "$mt" in ''|*[!0-9]*) mt=0 ;; esac
    [ $((now - mt)) -lt 21600 ] && fresh=1
  fi
  if [ "$fresh" != "1" ]; then
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL --connect-timeout 12 -m 60 -o "$f" https://android.googleapis.com/attestation/status 2>/dev/null
    elif command -v wget >/dev/null 2>&1; then
      wget -q -T 30 -O "$f" https://android.googleapis.com/attestation/status 2>/dev/null
    elif [ -n "${BB:-}" ]; then
      "$BB" wget -q -T 30 -O "$f" https://android.googleapis.com/attestation/status 2>/dev/null
    fi
  fi
  if [ ! -s "$f" ]; then
    printf 'ok\t1\nstate\tunknown\n'
    return 0
  fi
  hit=$(grep -o "\"$s\":{[^}]*}" "$f" 2>/dev/null | head -n 1)
  if [ -n "$hit" ]; then
    printf 'ok\t1\nstate\trevoked\nentry\t%s\n' "$hit"
  else
    printf 'ok\t1\nstate\tvalid\n'
  fi
}

cmd_cfg() {
  case "${1:-}" in
    set)
      cfg_set "$2" "$3"
      printf 'ok\t1\n'
      ;;
    get)
      [ -f "$CONF" ] && cat "$CONF"
      ;;
    *)
      fail "未知的 cfg 操作"
      ;;
  esac
}

cmd_init() {
  mkdir -p "$STORE" "$TMP" "$BACKUP" 2>/dev/null
  chmod 0700 "$STATE" 2>/dev/null
  printf 'ok\t1\n'
  printf 'store\t%s\n' "$STORE"
}

# 输出当前生效的目标 keybox.xml 原文（给前端做证书自检）
cmd_target() {
  tdir=$(cfg_get target_dir)
  [ -n "${tdir:-}" ] || tdir=$DEF_TARGET_DIR
  tdir=$(printf '%s' "$tdir" | sed 's:/*$::')
  f="$tdir/$TARGET_NAME"
  [ -f "$f" ] || fail "目标文件不存在"
  cat "$f"
}

# 立即检查并应用自动更新渠道的最新 keybox
cmd_autoupdate() {
  url=${1:-}
  [ -n "${url:-}" ] || url=$(cfg_get auto_url)
  [ -n "${url:-}" ] || url=$DEF_AUTO_URL

  tdir=$(cfg_get target_dir)
  [ -n "${tdir:-}" ] || tdir=$DEF_TARGET_DIR
  tdir=$(printf '%s' "$tdir" | sed 's:/*$::')
  tfile="$tdir/$TARGET_NAME"

  state_set last_check "$(date +%s)"
  state_set last_result checking

  out="$TMP/auto.$$"
  rm -f "$TMP"/auto.* 2>/dev/null
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL --connect-timeout 12 -m 60 -A 'keybox-switcher/1.0' -o "$out" "$url" 2>/dev/null
  elif command -v wget >/dev/null 2>&1; then
    wget -q -T 40 -O "$out" "$url" 2>/dev/null
  elif [ -n "${BB:-}" ]; then
    "$BB" wget -q -T 40 -O "$out" "$url" 2>/dev/null
  else
    state_set last_result failed
    fail "系统里没有 curl / wget"
  fi

  if ! valid_keybox "$out"; then
    rm -f "$out"
    state_set last_result failed
    fail "下载内容不是有效的 keybox.xml"
  fi

  nh=$(hash_of "$out")
  oh=$(hash_of "$tfile")
  if [ -n "$nh" ] && [ "$nh" = "$oh" ]; then
    rm -f "$out"
    state_set last_result unchanged
    state_set last_hash "$nh"
    printf 'ok\t1\nresult\tunchanged\nhash\t%s\n' "$nh"
    return 0
  fi

  ts=$(date '+%Y%m%d-%H%M%S')
  mkdir -p "$tdir" 2>/dev/null
  if [ -f "$tfile" ]; then cp -f "$tfile" "$BACKUP/keybox-$ts.xml" 2>/dev/null; fi
  cp -f "$out" "$tfile" 2>/dev/null || { rm -f "$out"; state_set last_result failed; fail "写入目标文件失败"; }
  chmod 0600 "$tfile" 2>/dev/null
  chown 0:0 "$tfile" 2>/dev/null

  aok=0
  if [ "$(cfg_get sync)" != "0" ]; then
    mkdir -p "$ACTIVE_DIR" 2>/dev/null
    if [ -f "$ACTIVE_FILE" ]; then
      cat "$out" > "$ACTIVE_FILE" 2>/dev/null || cp -f "$out" "$ACTIVE_FILE" 2>/dev/null
    else
      cp -f "$out" "$ACTIVE_FILE" 2>/dev/null
    fi
    chmod 0600 "$ACTIVE_FILE" 2>/dev/null
    chown 1017:1017 "$ACTIVE_FILE" 2>/dev/null
    restorecon "$ACTIVE_FILE" >/dev/null 2>&1
    [ -f "$ACTIVE_FILE" ] && aok=1
  fi
  rm -f "$out"

  ls -1t "$BACKUP"/keybox-*.xml 2>/dev/null | tail -n +11 | while IFS= read -r old; do rm -f "$old"; done

  log_line "autoupdate $url -> $tfile hash=$nh"
  state_set last_result updated
  state_set last_hash "$nh"
  printf 'ok\t1\nresult\tupdated\nhash\t%s\nactive_ok\t%s\n' "$nh" "$aok"
}

# 给后台循环用：到点才真的检查
cmd_autotick() {
  au=$(cfg_get auto_update); [ -n "${au:-}" ] || au=1
  [ "$au" = "1" ] || return 0
  hours=$(cfg_get auto_hours); [ -n "${hours:-}" ] || hours=48
  case "$hours" in ''|*[!0-9]*) hours=48 ;; esac
  now=$(date +%s)
  last=$(state_get last_check)
  case "$last" in ''|*[!0-9]*) last=0 ;; esac
  [ $((now - last)) -ge $((hours * 3600)) ] || return 0
  cmd_autoupdate || true
}

case "${1:-}" in
  status)   cmd_status ;;
  list)     cmd_list ;;
  apply)    shift; cmd_apply "$@" ;;
  save)     shift; cmd_save "$@" ;;
  rm)       shift; cmd_rm "$@" ;;
  cat)      shift; cmd_cat "$@" ;;
  download) shift; cmd_download "$@" ;;
  revoked)  shift; cmd_revoked "$@" ;;
  cfg)      shift; cmd_cfg "$@" ;;
  init)     cmd_init ;;
  target)   cmd_target ;;
  autoupdate) shift; cmd_autoupdate "$@" ;;
  autotick) cmd_autotick ;;
  *)
    printf 'ok\t0\n'
    printf 'msg\t用法: api.sh status|list|apply|save|rm|cat|download|revoked|cfg|init|target|autoupdate|autotick\n'
    exit 1
    ;;
esac

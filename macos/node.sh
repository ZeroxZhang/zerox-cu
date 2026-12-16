#!/bin/bash
# 仅安装到调用者创建的临时目录。固定版本与摘要来自 nodejs.org/dist/v24.18.0/SHASUMS256.txt。
zerox_cu_node_version=24.18.0

zerox_cu_has_node() {
  command -v node >/dev/null && command -v npm >/dev/null &&
    node -e 'const [major,minor]=process.versions.node.split(".").map(Number);process.exit(major>22||major===22&&minor>=19?0:1)' &&
    npm --version >/dev/null
}

zerox_cu_fetch_node() {
  local arch="$1" root="$2" digest file archive
  case "$arch" in
    arm64) digest=e1a97e14c99c803e96c7339403282ea05a499c32f8d83defe9ef5ec66f979ed1 ;;
    x64) digest=dfd0dbd3e721503434df7b7205e719f61b3a3a31b2bcf9729b8b91fea240f080 ;;
    *) echo "不支持的 Node.js 架构 $arch" >&2; return 1 ;;
  esac
  file="node-v$zerox_cu_node_version-darwin-$arch"
  archive="${ZEROX_CU_NODE_ARCHIVES:-$root}/node-$arch.tar.gz"
  if [[ ! -f "$archive" ]]; then
    archive="$root/node-$arch.tar.gz"
    echo "下载官方 Node.js $zerox_cu_node_version ($arch)…" >&2
    /usr/bin/curl -qfsSL --proto '=https' --proto-redir '=https' --retry 2 --connect-timeout 15 --max-time 300 \
      "https://nodejs.org/dist/v$zerox_cu_node_version/$file.tar.gz" -o "$archive" || return 1
  fi
  if [[ "$(/usr/bin/shasum -a 256 < "$archive" | /usr/bin/awk '{print $1}')" != "$digest" ]]; then
    echo "Node.js $arch 的 SHA-256 校验失败，未解压。" >&2
    return 1
  fi
  /usr/bin/tar -xzf "$archive" -C "$root" || return 1
  echo "$root/$file"
}

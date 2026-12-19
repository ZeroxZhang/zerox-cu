#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
source macos/node.sh

check=false
launch=true
driver=true
custom=false
destination="$HOME/Applications/zerox-cu.app"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --check) check=true ;;
    --no-open) launch=false ;;
    --skip-driver) driver=false ;;
    --app)
      if [[ $# -lt 2 || "$2" != /*.app ]]; then echo '--app 需要以 .app 结尾的绝对路径。' >&2; exit 1; fi
      custom=true
      destination="$2"
      shift ;;
    --help|-h)
      echo 'bash macos/install.sh [--check] [--no-open] [--skip-driver] [--app /absolute/path.app]'
      echo '默认检查依赖、安装缺失的 Cua Driver、构建到 ~/Applications 并打开。--check 只检查，不安装。'
      exit 0 ;;
    *) echo "不支持的参数 $1" >&2; exit 1 ;;
  esac
  shift
done
if [[ "$(uname -s)" != Darwin ]] || (( $(/usr/bin/sw_vers -productVersion | cut -d. -f1) < 14 )); then
  echo '需要 macOS 14 或更高版本。' >&2
  exit 1
fi
case "$(uname -m)" in
  arm64) arch=arm64 ;;
  x86_64) arch=x64 ;;
  *) echo '需要 Apple 芯片或 Intel Mac。' >&2; exit 1 ;;
esac

echo "macOS $(/usr/bin/sw_vers -productVersion) · $(uname -m)"
missing=0
if /usr/bin/xcode-select -p >/dev/null 2>&1 && /usr/bin/xcrun --find swiftc >/dev/null 2>&1; then
  echo 'Swift 工具链已安装。'
else
  echo '缺少 Xcode Command Line Tools。'
  missing=1
  if ! $check; then
    /usr/bin/xcode-select --install || true
    echo '请在 macOS 弹窗中确认安装。完成后重新运行本命令。' >&2
    exit 2
  fi
fi
use_system_node=false
if zerox_cu_has_node; then
  echo "Node.js $(node --version) · npm $(npm --version)"
  use_system_node=true
else
  echo "缺少 Node.js 22.19+ 或 npm，安装时将下载临时 Node.js ${zerox_cu_node_version}。"
  missing=1
fi
if [[ -f package-lock.json && -f package.json && -f macos/resources/Info.plist ]]; then
  echo '项目清单已找到，安装时会按锁文件在临时目录准备 npm 依赖。'
else
  echo '缺少项目文件。请在完整的 zerox-cu 源码中运行。' >&2
  exit 1
fi
if $driver; then
  if [[ -x /Applications/CuaDriver.app/Contents/MacOS/cua-driver || -x "$HOME/Applications/CuaDriver.app/Contents/MacOS/cua-driver" ]]; then
    echo '已找到 Cua Driver，安装时将检查版本和签名。'
  else
    echo '缺少 Cua Driver，安装时将下载、验签并安装到 ~/Applications。'
    missing=1
  fi
fi
if ! $custom && [[ -e /Applications/zerox-cu.app || -L /Applications/zerox-cu.app ]]; then
  destination=/Applications/zerox-cu.app
fi
echo "应用路径 $destination"
if [[ -e "$destination" || -L "$destination" ]]; then
  echo '已有同名应用，未覆盖。可使用 --app 指定其他输出路径。' >&2
  if ! $check; then exit 3; fi
fi
if $check; then
  if (( missing )); then exit 2; fi
  exit 0
fi

temp="$(mktemp -d "${TMPDIR:-/tmp}/zerox-cu-install.XXXXXXXX")"
trap 'rm -rf -- "$temp"' EXIT
if ! $use_system_node; then
  node_root="$(zerox_cu_fetch_node "$arch" "$temp")"
  export PATH="$node_root/bin:$PATH"
  zerox_cu_has_node || { echo '临时 Node.js 无法运行。' >&2; exit 1; }
fi
# 只在临时副本执行 npm ci，不移除用户项目原有的 node_modules。
root="$temp/project"
mkdir -p "$root"
cp package.json package-lock.json LICENSE "$root/"
for directory in bin src macos skills; do
  /usr/bin/ditto --noextattr --norsrc "$directory" "$root/$directory"
done
cd "$root"
npm ci --ignore-scripts --no-fund --no-audit
if $driver; then node bin/zerox-cu.mjs setup; fi
bash macos/build.sh "$destination"
/usr/bin/codesign --verify --deep --strict "$destination"
printf '安装完成。打开应用请运行 open %q\n' "$destination"
if $launch; then /usr/bin/open "$destination"; fi

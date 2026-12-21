#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
source macos/node.sh
universal=false
if [[ "${1:-}" == --universal ]]; then universal=true; shift; fi
if [[ "$(uname -s)" != Darwin || ! -d node_modules/@earendil-works/pi-codemode ]] || ! zerox_cu_has_node; then
  echo '需要 macOS、Node.js 22.19+、npm 和项目依赖。请运行 bash macos/install.sh。' >&2
  exit 1
fi
dest="${1:-$PWD/build/zerox-cu.app}"
if [[ $# -gt 1 || "$dest" != *.app || -e "$dest" || -L "$dest" ]]; then
  echo "请提供未占用的 .app 路径，未覆盖 $dest" >&2
  exit 1
fi
if [[ "$(node -p 'require("./package.json").version')" != "$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - macos/resources/Info.plist)" ]]; then
  echo "应用和引擎版本不一致。" >&2
  exit 1
fi
temp="$(mktemp -d "${TMPDIR:-/tmp}/zerox-cu-build.XXXXXXXX")"
trap 'rm -rf -- "$temp"' EXIT
contents="$temp/zerox-cu.app/Contents"
engine="$contents/Resources/engine"
mkdir -p "$contents/MacOS" "$contents/Helpers" "$engine" "$temp/AppIcon.iconset"
cp macos/resources/Info.plist "$contents/Info.plist"
cp package.json LICENSE "$engine/"
/usr/bin/ditto --noextattr --norsrc skills/zerox-cu "$contents/Resources/skills/zerox-cu"
/usr/bin/ditto --noextattr --norsrc macos/resources/ChromeHover "$contents/Resources/ChromeHover"
/usr/bin/install -m 755 macos/resources/ChromeHoverHost "$contents/Resources/ChromeHoverHost"
for dir in src bin node_modules; do
  /usr/bin/ditto --noextattr --norsrc "$dir" "$engine/$dir"
done

if $universal; then
  architectures=(arm64 x86_64)
  arm="$(zerox_cu_fetch_node arm64 "$temp")"
  intel="$(zerox_cu_fetch_node x64 "$temp")"
  /usr/bin/lipo -create "$arm/bin/node" "$intel/bin/node" -output "$contents/Helpers/node"
  cp "$arm/LICENSE" "$contents/Resources/Node-LICENSE"
else
  architectures=("$(uname -m)")
  node_path="$(node -p process.execPath)"
  node_root="$(dirname "$(dirname "$node_path")")"
  arch=arm64
  if [[ "$(uname -m)" == x86_64 ]]; then arch=x64; fi
  # Homebrew 等安装的 Node 可能链接本机专用的库，不能原样分发。
  if /usr/bin/otool -L "$node_path" | /usr/bin/awk 'NR > 1 && $1 !~ /^\/(usr\/lib|System\/Library)\// {external=1} END {exit !external}' ||
      [[ ! -f "$node_root/LICENSE" || "$(node -p process.arch)" != "$arch" ]]; then
    node_root="$(zerox_cu_fetch_node "$arch" "$temp")"
  fi
  cp "$node_root/bin/node" "$contents/Helpers/node"
  cp "$node_root/LICENSE" "$contents/Resources/Node-LICENSE"
fi

export CLANG_MODULE_CACHE_PATH="${ZEROX_CU_MODULE_CACHE:-$temp/modules}"
xcrun swift -module-cache-path "$CLANG_MODULE_CACHE_PATH" macos/resources/Icon.swift "$temp/AppIcon.iconset"
/usr/bin/iconutil -c icns "$temp/AppIcon.iconset" -o "$contents/Resources/ZeroxMark.icns"

zerox_cu_compile() {
  local dest="$1" arch
  local parts=()
  shift
  for arch in "${architectures[@]}"; do
    local output="$temp/$(basename "$dest")-$arch"
    xcrun swiftc -swift-version 5 -target "$arch-apple-macos14.0" -module-cache-path "$CLANG_MODULE_CACHE_PATH" \
      -O "$@" -o "$output"
    parts+=("$output")
  done
  /usr/bin/lipo -create "${parts[@]}" -output "$dest"
  /usr/bin/codesign --force --sign - "$dest"
}
for helper in BrowserSupport ScreenReader InputCheck BackgroundWeb; do
  zerox_cu_compile "$contents/Helpers/$helper" "macos/resources/$helper.swift"
done
zerox_cu_compile "$contents/MacOS/zerox-cu" -parse-as-library -whole-module-optimization macos/*.swift
/usr/bin/codesign --force --sign - "$temp/zerox-cu.app"
/usr/bin/codesign --verify --strict --deep "$temp/zerox-cu.app"
"$contents/Helpers/node" "$engine/bin/zerox-cu.mjs" --version
mkdir -p "$(dirname "$dest")"
if [[ -e "$dest" || -L "$dest" ]]; then echo "已有同名文件，未覆盖 $dest" >&2; exit 1; fi
mv "$temp/zerox-cu.app" "$dest"
echo "$dest"

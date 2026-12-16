#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "$(uname -s)" != Darwin || ! -d node_modules/@earendil-works/pi-codemode ]]; then
  echo '需要 macOS 和已安装的项目依赖。' >&2
  exit 1
fi
node="$(node -p process.execPath)"
dest="${1:-$PWD/build/zerox-cu.app}"
if [[ -e "$dest" || -L "$dest" ]]; then
  echo "已有同名文件，未覆盖 $dest" >&2
  exit 1
fi
temp="$(mktemp -d "${TMPDIR:-/tmp}/zerox-cu-build.XXXXXXXX")"
trap 'rm -rf -- "$temp"' EXIT
contents="$temp/zerox-cu.app/Contents"
engine="$contents/Resources/engine"
mkdir -p "$contents/MacOS" "$contents/Helpers" "$engine" "$temp/AppIcon.iconset"
cp macos/resources/Info.plist "$contents/Info.plist"
cp "$node" "$contents/Helpers/node"
cp package.json "$engine/"
for dir in src bin node_modules; do
  /usr/bin/ditto --noextattr --norsrc "$dir" "$engine/$dir"
done
export CLANG_MODULE_CACHE_PATH="${ZEROX_CU_MODULE_CACHE:-$temp/modules}"
xcrun swift -module-cache-path "$CLANG_MODULE_CACHE_PATH" macos/resources/Icon.swift "$temp/AppIcon.iconset"
/usr/bin/iconutil -c icns "$temp/AppIcon.iconset" -o "$contents/Resources/ZeroxMark.icns"
xcrun swiftc -swift-version 5 -target "$(uname -m)-apple-macos14.0" -module-cache-path "$CLANG_MODULE_CACHE_PATH" \
  -O macos/resources/BrowserSupport.swift -o "$contents/Helpers/BrowserSupport"
xcrun swiftc -swift-version 5 -target "$(uname -m)-apple-macos14.0" -module-cache-path "$CLANG_MODULE_CACHE_PATH" \
  -O macos/resources/ScreenReader.swift -o "$contents/Helpers/ScreenReader"
xcrun swiftc -swift-version 5 -target "$(uname -m)-apple-macos14.0" -module-cache-path "$CLANG_MODULE_CACHE_PATH" \
  -parse-as-library -O -whole-module-optimization macos/*.swift -o "$contents/MacOS/zerox-cu"
/usr/bin/codesign --force --sign - "$temp/zerox-cu.app"
/usr/bin/codesign --verify --strict "$temp/zerox-cu.app"
mkdir -p "$(dirname "$dest")"
mv "$temp/zerox-cu.app" "$dest"
echo "$dest"

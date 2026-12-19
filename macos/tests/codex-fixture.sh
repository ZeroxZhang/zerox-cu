#!/bin/bash
# 可选的真实 API 验收。仅处理自建测试窗口，--virtual 使用内存模拟。测试入口不会打包进发布版。
set -euo pipefail
cd "$(dirname "$0")/../.."
mode=--fixture
if [[ "${2:-}" == --virtual ]]; then mode=--virtual; set -- "$1"; fi
if [[ $# != 1 || ! -f "$1/Contents/Resources/engine/package.json" ]]; then
  echo '用法 bash macos/tests/codex-fixture.sh /path/to/zerox-cu.app [--virtual]' >&2
  exit 2
fi
/usr/bin/codesign --verify --strict --deep "$1"
mkdir -p build
tmp="$(mktemp -d "$PWD/build/qa.XXXXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT
app="$tmp/Fixture.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Helpers"
/usr/bin/ditto --noextattr --norsrc "$1/Contents/Resources" "$app/Contents/Resources"
/usr/bin/ditto --noextattr --norsrc "$1/Contents/Helpers" "$app/Contents/Helpers"
cp "$1/Contents/Info.plist" "$app/Contents/"
opts=(-swift-version 5 -parse-as-library -target "$(uname -m)-apple-macos14.0" -module-cache-path "${ZEROX_CU_MODULE_CACHE:-$tmp/modules}")
if [[ "$mode" == --virtual ]]; then
  opts+=(-D SIMULATED_DRIVER)
  cp macos/tests/VirtualDriver.mjs "$app/Contents/Resources/engine/src/driver.mjs"
else
  xcrun swiftc "${opts[@]}" macos/tests/InputFixture.swift -o "$app/Contents/Helpers/InputFixture"
fi
xcrun swiftc "${opts[@]}" macos/{AgentInbox,AgentProtocol,AgentTransport,MCPServer,Workspace,Bridge,ModelSettings}.swift \
  macos/tests/FixtureHost.swift -o "$app/Contents/MacOS/zerox-cu"
/usr/bin/codesign --force --sign - "$app"
/usr/bin/codesign --verify --strict --deep "$app"
node macos/tests/codex.mjs "$app" "$mode"

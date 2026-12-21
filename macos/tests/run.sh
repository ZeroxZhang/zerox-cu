#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
temp="$(mktemp -d "${TMPDIR:-/tmp}/zerox-cu-test.XXXXXXXX")"
trap 'rm -rf -- "$temp"' EXIT
export CLANG_MODULE_CACHE_PATH="${ZEROX_CU_MODULE_CACHE:-$temp/modules}"
args=(-swift-version 5 -target "$(uname -m)-apple-macos14.0" -module-cache-path "$CLANG_MODULE_CACHE_PATH" -parse-as-library)
xcrun swiftc "${args[@]}" -typecheck macos/*.swift
for helper in BackgroundWeb BrowserSupport InputCheck; do
  xcrun swiftc -swift-version 5 -typecheck -module-cache-path "$CLANG_MODULE_CACHE_PATH" "macos/resources/$helper.swift"
done
xcrun swiftc "${args[@]}" macos/{AgentInbox,AgentProtocol,AgentTransport,MCPServer,Bridge,Workspace,ModelSettings,ChromeHover}.swift macos/tests/Smoke.swift macos/tests/AgentFlow.swift -o "$temp/Smoke"
"$temp/Smoke"
if [[ "${1:-}" == --background || "${1:-}" == --web ]]; then
  xcrun swiftc "${args[@]}" macos/tests/InputFixture.swift -o "$temp/InputFixture"
  node macos/tests/background.mjs "$temp/InputFixture" "${2:-$PWD}" "$1"
fi

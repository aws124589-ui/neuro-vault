#!/bin/bash
# 以 WebView2 偵錯埠啟動 tauri dev，等到頁面載入完成
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE/../.."
(WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 npm.cmd run tauri dev > "$HERE/tauri-dev.log" 2>&1 &)
for i in $(seq 1 150); do sleep 2; curl -s http://127.0.0.1:9223/json 2>/dev/null | grep -q localhost:1420 && break; done
sleep 2
grep -aE "^error|panicked" "$HERE/tauri-dev.log" | head -5
echo started

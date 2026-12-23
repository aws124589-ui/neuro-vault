#!/bin/bash
# 關掉 start.sh 啟動的程式與開發伺服器（埠 1420）
powershell.exe -NoProfile -Command "Stop-Process -Name neurovault -Confirm:\$false -ErrorAction SilentlyContinue; \$p=(Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue).OwningProcess; if(\$p){ Stop-Process -Id \$p -Confirm:\$false }; 'stopped'"

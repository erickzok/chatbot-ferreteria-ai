#!/usr/bin/env bash
# Reinicia el servidor local de desarrollo (Windows/Git Bash): detiene el proceso que escucha en :3000 y lo vuelve a lanzar.
cd "$(dirname "$0")/../.."
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id \$_.OwningProcess -Force }" >/dev/null 2>&1
sleep 1
nohup node src/server.js > storage/server.log 2>&1 &
for i in $(seq 1 30); do curl -sf localhost:3000/health >/dev/null && { echo "servidor listo"; exit 0; }; sleep 1; done
echo "el servidor no respondió"; tail -20 storage/server.log; exit 1

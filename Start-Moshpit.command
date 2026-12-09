#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "=========================================="
echo "  Moshpit - Portable Host Launcher"
echo "=========================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js was not found in PATH."
  echo "Install Node.js LTS from https://nodejs.org/ (or via 'brew install node') and try again."
  echo ""
  read -r -p "Press Enter to exit..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Installing dependencies..."
  npm install
fi

if [ ! -f "dist/index.html" ] || [ ! -f "dist-server/server/index.js" ]; then
  echo "Building Moshpit..."
  npm run build
fi

echo "Starting Moshpit server on http://localhost:3000 ..."
echo "Press Ctrl+C in this window to stop the server."
echo ""

(sleep 2 && open "http://localhost:3000") &
node dist-server/server/index.js

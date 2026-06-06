#!/bin/bash
# ─── TikTok AI Bridge — Live Test Starter ──────────────────────
# Start all local services for offline live simulation test
# ไม่ต้องใช้ TikTok followers — ทดสอบผ่าน Live Simulator
#
# Usage:
#   bash tools/start-live-test.sh
#
# Prerequisites:
#   - RAG API running (pm2 start tiktok-ai-rag)
#   - Python 3.10+
#   - OBS (optional — เปิด obs-overlay/index.html ใน Browser Source)
# ────────────────────────────────────────────────────────────────

set -e

BASE_DIR="/opt/tiktok-ai-bridge"
LOG_DIR="$BASE_DIR/logs"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)

echo "╔══════════════════════════════════════════╗"
echo "║   TikTok AI Bridge — Live Test           ║"
echo "╚══════════════════════════════════════════╝"
echo ""

# ── 1. Check RAG API ──
echo "[1/4] ตรวจสอบ RAG API..."
if curl -sf http://localhost:8188/health > /dev/null 2>&1; then
    echo "  ✅ RAG API running (port 8188)"
else
    echo "  🔄 กำลัง start RAG API..."
    pm2 start tiktok-ai-rag 2>/dev/null || pm2 restart tiktok-ai-rag 2>/dev/null
    sleep 5
    if curl -sf http://localhost:8188/health > /dev/null 2>&1; then
        echo "  ✅ RAG API started"
    else
        echo "  ❌ RAG API ไม่ทำงาน — ตรวจสอบ pm2 logs"
        exit 1
    fi
fi

# ── 2. Start OBS WebSocket proxy (listener.py ใน sandbox mode) ──
echo "[2/4] เริ่ม OBS WebSocket Server..."
OBS_PID=$(lsof -ti:8190 2>/dev/null || echo "")
if [ -n "$OBS_PID" ]; then
    echo "  ⚠️ Port 8190 ถูกใช้อยู่ — kill เก่า"
    kill $OBS_PID 2>/dev/null || true
    sleep 1
fi

# Start listener.py in sandbox mode (no TikTok, just OBS WS)
source "$BASE_DIR/.env" 2>/dev/null || true
nohup python3 "$BASE_DIR/tiktok-chat/listener.py" --sandbox \
    > "$LOG_DIR/obs-ws-$TIMESTAMP.log" 2>&1 &
OBS_PID=$!
echo "  ✅ OBS WS Server started (PID: $OBS_PID, port 8190)"
sleep 2

# ── 3. Start Live Simulator ──
echo "[3/4] เริ่ม Live Simulator..."
nohup python3 "$BASE_DIR/tools/live_simulator.py" \
    --mode auto --interval 6 \
    > "$LOG_DIR/simulator-$TIMESTAMP.log" 2>&1 &
SIM_PID=$!
echo "  ✅ Live Simulator started (PID: $SIM_PID)"
echo "     ข้อความสุ่มทุก ~6 วินาที"

# ── 4. Show status ──
echo ""
echo "[4/4] ✅ ทุกอย่างพร้อม!"
echo ""
echo "╔══════════════════════════════════════════╗"
echo "║   LIVE TEST RUNNING                      ║"
echo "╠══════════════════════════════════════════╣"
echo "║  📺 OBS Browser Source:                  ║"
echo "║     file://$BASE_DIR/obs-overlay/index.html"
echo "║                                          ║"
echo "║  🖥️  หรือเปิดใน Chrome:                  ║"
echo "║     http://localhost:8888/obs-overlay/   ║"
echo "║                                          ║"
echo "║  🔍 ดู log simulator:                    ║"
echo "║     tail -f $LOG_DIR/simulator-$TIMESTAMP.log"
echo "║                                          ║"
echo "║  ⏹ หยุด: kill $SIM_PID $OBS_PID         ║"
echo "╚══════════════════════════════════════════╝"
echo ""
echo "Log files:"
echo "  Simulator: $LOG_DIR/simulator-$TIMESTAMP.log"
echo "  OBS WS:    $LOG_DIR/obs-ws-$TIMESTAMP.log"
echo ""

# Save PIDs for easy cleanup
echo "$SIM_PID $OBS_PID" > "$LOG_DIR/.live-test-pids-$TIMESTAMP"

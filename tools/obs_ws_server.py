"""
TikTok AI Bridge — OBS WebSocket Server (Standalone)
=====================================================
WebSocket server สำหรับ OBS Overlay — ไม่ต้องพึ่ง TikTokLive
ใช้สำหรับ Live Simulation / Test

Usage:
  python3 tools/obs_ws_server.py [--port 8190]

Receiver mode:
  - OBS overlay เชื่อมต่อเพื่อรับข้อความ
  - Scripts (simulator, หรือ manually) ส่ง JSON เข้ามา
  - Broadcast ไปยัง OBS connections ทั้งหมด
"""

import os, sys, json, asyncio, signal, logging
import websockets

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("obs-ws")

connections = set()
port = int(os.getenv("OBS_WS_PORT", "8190"))
# Manual CLI: python3 obs_ws_server.py [port_number]
if len(sys.argv) > 1 and sys.argv[1].isdigit():
    port = int(sys.argv[1])


async def handler(websocket):
    """Handle WebSocket connections from OBS overlay."""
    connections.add(websocket)
    logger.info(f"🔌 OBS connected ({len(connections)} total)")
    try:
        async for message in websocket:
            # OWS doesn't send messages (just receives)
            pass
    except websockets.exceptions.ConnectionClosed:
        pass
    except Exception as e:
        logger.warning(f"⚠ OBS connection error: {e}")
    finally:
        connections.discard(websocket)
        logger.info(f"🔌 OBS disconnected ({len(connections)} remaining)")


async def main():
    logger.info(f"📺 OBS WebSocket Server — ws://0.0.0.0:{port}")
    logger.info(f"   เชื่อมต่อ OBS Browser Source → ws://YOUR_IP:{port}")
    logger.info("")
    logger.info("   💡 เปิด Live Simulator ในอีก terminal:")
    logger.info(f"   python3 tools/live_simulator.py --mode auto --interval 6")
    logger.info("")

    stop = asyncio.Future()

    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: stop.set_result(True))

    async def health_check():
        while True:
            await asyncio.sleep(30)
            logger.debug(f"📡 Active connections: {len(connections)}")

    server = await websockets.serve(handler, "0.0.0.0", port)
    logger.info(f"✅ Server ready on ws://0.0.0.0:{port}")

    async with server:
        # Wait for stop signal
        await asyncio.create_task(health_check())
        await stop
        logger.info("⏹ Server stopped")


if __name__ == "__main__":
    asyncio.run(main())

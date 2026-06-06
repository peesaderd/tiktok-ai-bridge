"""
TikTok AI Bridge — Live Simulator
==================================
จำลอง TikTok Live Chat เพื่อทดสอบระบบแบบ Offline (Serverless)
ไม่ต้องมี TikTok followers ก็เห็นระบบทำงานได้

Flow:
  1. Simulated viewers ส่งข้อความเข้า WebSocket → OBS Overlay
  2. ข้อความส่งเข้า RAG API → ได้ AI Reply
  3. AI Reply ส่งเข้า WebSocket → OBS Overlay (ฝั่ง Suggestions)
  4. จำลอง Gift / Join / Share Event

Usage:
  python3 live_simulator.py [--mode auto|interactive]
"""

import os, sys, json, asyncio, time, random, argparse
import websockets
import httpx
import logging

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("live-sim")

RAG_API = os.getenv("RAG_API_URL", "http://localhost:8188")
OBS_WS = os.getenv("OBS_WS_URL", "ws://localhost:8190")

# ─── Simulated Viewers & Messages ─────────────────────────────────

VIEWERS = [
    {"name": "มานี",   "avatar": "👩"},
    {"name": "John",   "avatar": "👨‍🦰"},
    {"name": "Sophie", "avatar": "👩‍🦱"},
    {"name": "บาส",    "avatar": "🧑"},
    {"name": "Mary",   "avatar": "👩‍🦳"},
    {"name": "โตโต้",  "avatar": "🧔"},
    {"name": "Linda",  "avatar": "👩‍🦲"},
    {"name": "สมชาย",  "avatar": "👴"},
]

THAI_LESSON_QS = [
    "สวัสดีครับ สอนภาษาไทยหน่อย",
    "อยากเรียนภาษาไทยครับ",
    "สวัสดี แปลว่าอะไร",
    "ขอบคุณ ภาษาไทยพูดยังไง",
    "หนึ่ง สอง สาม ภาษาไทย怎么写",
    "วันจันทร์ วันอังคาร ภาษาอังกฤษพูดว่ายังไง",
    "กินข้าว แปลว่าอะไรครับ",
    "ฉันรักคุณ แปลว่าอะไร",
    "สบายดีไหม แปลว่าอะไร",
    "ช่วยสอนเลขไทยหน่อยครับ",
]

LABOR_LAW_QS = [
    "ค่าแรงขั้นต่ำเดือนละเท่าไหร่",
    "ขอใบอนุญาตทำงานต้องใช้อะไรบ้าง",
    "นายจ้างไม่จ่ายเงินเดือน ทำไงดี",
    "ประกันสังคมจ่ายเดือนละเท่าไหร่",
    "ทำงานล่วงเวลาได้เงินเท่าไหร่",
    "สัญญาจ้างต้องมีอะไรบ้าง",
    "เลิกจ้างไม่เป็นธรรม ร้องเรียนที่ไหน",
    "แรงงานต่างด้าวต้องยื่นภาษีไหม",
    "วันหยุดประจำสัปดาห์กี่วัน",
    "ลาป่วยได้กี่วันต่อปี",
]

GENERAL_QS = [
    "สวัสดีครับ",
    "คุณชื่ออะไร",
    "วันนี้สอนอะไร",
    "ขอบคุณครับ",
    "แล้วเจอกัน",
]

GIFTS = [
    {"type": "gift", "gift_name": "Rose", "diamonds": 1},
    {"type": "gift", "gift_name": "TikTok", "diamonds": 10},
    {"type": "gift", "gift_name": "Lion", "diamonds": 100},
    {"type": "gift", "gift_name": "Galaxy", "diamonds": 500},
    {"type": "gift", "gift_name": "Drama Queen", "diamonds": 50},
]

EVENTS = ["join", "share", "like"]


# ─── Helpers ──────────────────────────────────────────────────────

def pick_viewer():
    v = random.choice(VIEWERS)
    return {"name": v["name"], "avatar": v["avatar"], "user_id": f"sim_{v['name'].lower()}"}

def pick_comment():
    pool = THAI_LESSON_QS + LABOR_LAW_QS + GENERAL_QS
    return random.choice(pool)


# ─── OBS WebSocket ────────────────────────────────────────────────

def _ws_connected(ws):
    """Check if WebSocket is still open (compat with websockets 12+)"""
    if ws is None:
        return False
    try:
        return ws.state == websockets.protocol.State.OPEN
    except AttributeError:
        try:
            return not ws.closed
        except AttributeError:
            return True  # assume connected

async def send_to_obs(data: dict, ws=None):
    """Send JSON message to OBS overlay WebSocket."""
    try:
        if not _ws_connected(ws):
            ws = await websockets.connect(OBS_WS)
        await ws.send(json.dumps(data, ensure_ascii=False))
        return ws
    except Exception as e:
        logger.warning(f"⚠ OBS WS: {e}")
        return ws


# ─── RAG API ──────────────────────────────────────────────────────

async def ask_rag(query: str, tenant: str = "default") -> str:
    """Send query to RAG API and get answer."""
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                f"{RAG_API}/ask",
                json={"query": query, "language": "th", "top_k": 3},
            )
            resp.raise_for_status()
            return resp.json().get("answer", "(no answer)")
    except Exception as e:
        logger.error(f"RAG API error: {e}")
        return f"(RAG error: {e})"


# ─── Simulator Modes ──────────────────────────────────────────────

async def run_auto(interval: float = 8.0):
    """Auto mode: สุ่ม viewer + สุ่มข้อความ ทุก N วินาที"""
    logger.info(f"🚀 LIVE SIMULATOR — Auto Mode (every {interval}s)")
    logger.info(f"   OBS WS: {OBS_WS}")
    logger.info(f"   RAG API: {RAG_API}")
    logger.info("")
    logger.info("   📺 เปิด OBS → Browser Source → obs-overlay/index.html")
    logger.info("")

    ws = None
    tick = 0

    try:
        while True:
            tick += 1
            viewer = pick_viewer()
            comment = pick_comment()

            # ── Random events ──
            is_gift = random.random() < 0.08
            is_like = random.random() < 0.15
            is_join = tick % 7 == 0

            if is_gift:
                gift = random.choice(GIFTS)
                payload = {
                    "type": "gift",
                    "username": viewer["name"],
                    "avatar": viewer["avatar"],
                    "gift_name": gift["gift_name"],
                    "diamonds": gift["diamonds"],
                    "repeat_count": random.randint(1, 3),
                    "timestamp": time.time(),
                }
                ws = await send_to_obs(payload, ws)
                logger.info(f"🎁 {viewer['avatar']} {viewer['name']} ส่ง {gift['gift_name']} ({gift['diamonds']}💎)")
                await asyncio.sleep(random.uniform(1, 3))

            elif is_like:
                payload = {
                    "type": "like",
                    "username": viewer["name"],
                    "avatar": viewer["avatar"],
                    "like_count": random.randint(1, 50),
                    "total_likes": random.randint(100, 5000),
                    "timestamp": time.time(),
                }
                ws = await send_to_obs(payload, ws)
                logger.info(f"❤️ {viewer['avatar']} {viewer['name']} กดไลก์!")
                await asyncio.sleep(random.uniform(1, 2))

            elif is_join:
                payload = {
                    "type": "join",
                    "username": viewer["name"],
                    "avatar": viewer["avatar"],
                    "followers": random.randint(10, 500),
                    "timestamp": time.time(),
                }
                ws = await send_to_obs(payload, ws)
                logger.info(f"👋 {viewer['avatar']} {viewer['name']} เข้ามาดู!")
                await asyncio.sleep(random.uniform(1, 2))

            # ── Send comment ──
            comment_payload = {
                "type": "comment",
                "username": viewer["name"],
                "avatar": viewer["avatar"],
                "comment": comment,
                "user_id": viewer["user_id"],
                "timestamp": time.time(),
            }
            ws = await send_to_obs(comment_payload, ws)
            logger.info(f"💬 {viewer['avatar']} {viewer['name']}: {comment}")

            # ── Ask RAG (async) ──
            answer = await ask_rag(comment)

            reply_payload = {
                "type": "reply",
                "username": viewer["name"],
                "avatar": viewer["avatar"],
                "question": comment,
                "answer": answer,
                "sources": [],
                "timestamp": time.time(),
            }
            ws = await send_to_obs(reply_payload, ws)
            logger.info(f"🤖 → {answer[:80]}...")
            logger.info("")

            # ── Wait for next round ──
            jitter = random.uniform(interval * 0.5, interval * 1.5)
            await asyncio.sleep(jitter)

    except KeyboardInterrupt:
        logger.info("⏹ Simulator stopped.")
    finally:
        if ws and not ws.closed:
            await ws.close()


async def run_interactive():
    """Interactive mode: พิมพ์ข้อความเอง"""
    logger.info("🚀 LIVE SIMULATOR — Interactive Mode")
    logger.info("พิมพ์ข้อความเพื่อทดสอบ RAG + OBS Overlay")
    logger.info("พิมพ์ 'gift', 'join', 'like' สำหรับ event ต่างๆ")
    logger.info("พิมพ์ 'quit' เพื่อออก")
    logger.info("")

    ws = None

    try:
        async with websockets.connect(OBS_WS) as ws:
            while True:
                line = input("💬 คุณ: ").strip()
                if not line:
                    continue
                if line.lower() == "quit":
                    break

                viewer = pick_viewer()

                if line.lower() == "gift":
                    gift = random.choice(GIFTS)
                    payload = {
                        "type": "gift",
                        "username": "Pete",
                        "avatar": "👑",
                        "gift_name": gift["gift_name"],
                        "diamonds": gift["diamonds"],
                        "repeat_count": random.randint(1, 5),
                        "timestamp": time.time(),
                    }
                    await send_to_obs(payload, ws)
                    print(f"  🎁 ส่ง {gift['gift_name']}")
                    continue

                elif line.lower() == "join":
                    payload = {
                        "type": "join",
                        "username": viewer["name"],
                        "avatar": viewer["avatar"],
                        "followers": random.randint(10, 500),
                        "timestamp": time.time(),
                    }
                    await send_to_obs(payload, ws)
                    print(f"  👋 {viewer['name']} เข้ามา")
                    continue

                elif line.lower() == "like":
                    payload = {
                        "type": "like",
                        "username": viewer["name"],
                        "avatar": viewer["avatar"],
                        "like_count": random.randint(1, 50),
                        "total_likes": random.randint(100, 5000),
                        "timestamp": time.time(),
                    }
                    await send_to_obs(payload, ws)
                    print(f"  ❤️ {viewer['name']} กดไลก์!")
                    continue

                # ── Send comment ──
                comment_payload = {
                    "type": "comment",
                    "username": "Pete",
                    "avatar": "👑",
                    "comment": line,
                    "user_id": "sim_pete",
                    "timestamp": time.time(),
                }
                await send_to_obs(comment_payload, ws)

                # ── Ask RAG ──
                print("  🤖 กำลังคิด...")
                answer = await ask_rag(line)

                reply_payload = {
                    "type": "reply",
                    "username": "Pete",
                    "avatar": "👑",
                    "question": line,
                    "answer": answer,
                    "sources": [],
                    "timestamp": time.time(),
                }
                await send_to_obs(reply_payload, ws)
                print(f"  🤖 {answer}")
                print("")

    except KeyboardInterrupt:
        logger.info("⏹ Stopped.")


# ─── Main ─────────────────────────────────────────────────────────

async def main():
    parser = argparse.ArgumentParser(description="TikTok AI Bridge — Live Simulator")
    parser.add_argument("--mode", choices=["auto", "interactive"], default="auto",
                        help="Simulation mode")
    parser.add_argument("--interval", type=float, default=8.0,
                        help="Auto mode: seconds between comments")
    global OBS_WS, RAG_API
    parser.add_argument("--obs-ws", default=OBS_WS, help="OBS WebSocket URL")
    parser.add_argument("--rag-api", default=RAG_API, help="RAG API URL")
    args = parser.parse_args()

    OBS_WS = args.obs_ws
    RAG_API = args.rag_api

    if args.mode == "interactive":
        await run_interactive()
    else:
        await run_auto(args.interval)


if __name__ == "__main__":
    asyncio.run(main())

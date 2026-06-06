"""
TikTok AI Bridge — TikTok Chat Listener
========================================
Real-time TikTok Live chat listener using TikTokLive library.

Architecture (ของจริง):
- TikTokLive WebSocket → receive comments in real-time (< 1s)
- Send comment to RAG API for answer
- Auto-reply via unofficial TikTok API (TikTokApi)
- Broadcast to OBS overlay via WebSocket

⚠️ TikTokLive เป็น unofficial library — เสี่ยงพังถ้า TikTok อัปเดต
⚠️ Auto-reply ผ่าน unofficial API — เสี่ยงโดน rate limit/ban
"""

import os
import json
import asyncio
import logging
import signal
import sys
from datetime import datetime
from typing import Optional, Set

# ─── Logging ──────────────────────────────────────────────────────────

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("tiktok-chat")


# ─── Config ───────────────────────────────────────────────────────────

class Config:
    TIKTOK_USERNAME: str = os.getenv("TIKTOK_USERNAME", "@your_username")
    RAG_API_URL: str = os.getenv("RAG_API_URL", "http://localhost:8188")
    OBS_WS_PORT: int = int(os.getenv("OBS_WS_PORT", "8190"))
    AUTO_REPLY_ENABLED: bool = os.getenv("AUTO_REPLY_ENABLED", "false").lower() == "true"
    AUTO_REPLY_COOLDOWN: int = int(os.getenv("AUTO_REPLY_COOLDOWN", "10"))  # seconds between auto-replies
    RESPOND_TO_KEYWORDS_ONLY: bool = True  # Only auto-reply if question contains keywords


# ─── Auto-Reply Logic ────────────────────────────────────────────────

# Keywords that trigger auto-reply (for Thai labor/teaching topics)
AUTO_REPLY_KEYWORDS = [
    "ค่าแรง", "เงินเดือน", "work permit", "ใบอนุญาต", "วีซ่า", "visa",
    "กฎหมาย", "สิทธิ", "ประกันสังคม", "โรงพยาบาล", "ค่าแรงขั้นต่ำ",
    "เรียนภาษา", "สอนภาษา", "ภาษาไทย", "คำศัพท์", "บทสนทนา",
    "นายจ้าง", "เลิกจ้าง", "สวัสดิการ", "เอกสาร", "ขั้นตอน",
    "ต่ออายุ", "ใบอนุญาตทำงาน", "แรงงานต่างด้าว", "migrant",
    "กะเหรี่ยง", "พม่า", "กัมพูชา", "ลาว", "ต่างด้าว",
    "ขอโทษ", "ขอบคุณ", "สวัสดี", "เท่าไหร่", "ที่ไหน",
]


async def should_auto_reply(comment: str, last_reply_time: dict) -> bool:
    """Check if we should auto-reply to this comment."""
    import time
    
    # Cooldown check
    now = time.time()
    if now - last_reply_time.get("last", 0) < Config.AUTO_REPLY_COOLDOWN:
        return False
    
    comment_lower = comment.lower()
    
    if Config.RESPOND_TO_KEYWORDS_ONLY:
        # Only reply if comment contains keywords
        for kw in AUTO_REPLY_KEYWORDS:
            if kw.lower() in comment_lower:
                last_reply_time["last"] = now
                return True
        return False
    
    # Reply to everything (risky — might get rate limited)
    last_reply_time["last"] = now
    return True


# ─── TikTok Chat Listener ────────────────────────────────────────────

class TikTokChatListener:
    """
    Main TikTok Live chat listener.
    
    Uses TikTokLive library to connect to TikTok Live via WebSocket.
    Receives comments, gifts, joins, shares, likes in real-time.
    """
    
    def __init__(self):
        self.username = Config.TIKTOK_USERNAME
        self.rag_api_url = Config.RAG_API_URL
        self.running = False
        self.client = None
        self.obs_connections: Set = set()
        self.last_reply_time = {"last": 0}
        
        # Statistics
        self.stats = {
            "comments_received": 0,
            "auto_replies": 0,
            "errors": 0,
            "connected_at": None,
        }

    # ─── OBS WebSocket Server ──────────────────────────────────────
    
    async def start_obs_server(self):
        """
        Start WebSocket server for OBS overlay.
        OBS Browser Source จะเชื่อมต่อมาที่นี่เพื่อรับ comment แบบ real-time
        """
        import asyncio
        import websockets
        
        async def handler(websocket):
            self.obs_connections.add(websocket)
            logger.info(f"OBS overlay connected ({len(self.obs_connections)} total)")
            try:
                async for _ in websocket:
                    pass  # Keep connection alive
            except Exception:
                pass
            finally:
                self.obs_connections.discard(websocket)
                logger.info(f"OBS overlay disconnected ({len(self.obs_connections)} remaining)")
        
        server = await websockets.serve(
            handler,
            "0.0.0.0",
            Config.OBS_WS_PORT,
        )
        logger.info(f"📺 OBS WebSocket server on ws://0.0.0.0:{Config.OBS_WS_PORT}")
        return server
    
    async def broadcast_to_obs(self, event_type: str, data: dict):
        """Send event to all connected OBS overlays."""
        if not self.obs_connections:
            return
        
        message = json.dumps({
            "type": event_type,
            "data": data,
            "timestamp": datetime.now().isoformat(),
        }, ensure_ascii=False)
        
        # Send to all connected OBS clients
        stale = set()
        for ws in self.obs_connections:
            try:
                await ws.send(message)
            except Exception:
                stale.add(ws)
        
        self.obs_connections -= stale

    # ─── RAG API Call ──────────────────────────────────────────────
    
    async def ask_rag(self, comment: str) -> Optional[str]:
        """Send comment to RAG API and get answer."""
        import httpx
        
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                response = await client.post(
                    f"{self.rag_api_url}/ask",
                    json={
                        "query": comment,
                        "language": "th",
                        "top_k": 3,
                    },
                )
                if response.status_code == 200:
                    data = response.json()
                    return data.get("answer", "")
                else:
                    logger.warning(f"RAG API error: {response.status_code}")
                    return None
        except Exception as e:
            logger.error(f"RAG API call failed: {e}")
            self.stats["errors"] += 1
            return None

    # ─── TikTok Event Handlers ─────────────────────────────────────
    
    async def on_comment(self, event):
        """Handle incoming comment events."""
        user = event.user.unique_id
        comment = event.comment
        
        self.stats["comments_received"] += 1
        logger.info(f"💬 @{user}: {comment}")
        
        # Broadcast to OBS
        await self.broadcast_to_obs("comment", {
            "user": user,
            "comment": comment,
            "type": "comment",
        })
        
        # Auto-reply logic
        if Config.AUTO_REPLY_ENABLED:
            if await should_auto_reply(comment, self.last_reply_time):
                logger.info(f"  → Auto-reply triggered for @{user}")
                
                # Get answer from RAG
                answer = await self.ask_rag(comment)
                
                if answer:
                    self.stats["auto_replies"] += 1
                    
                    # Broadcast answer to OBS (streamer sees it)
                    await self.broadcast_to_obs("ai_reply", {
                        "user": user,
                        "question": comment,
                        "answer": answer,
                    })
                    
                    # Log the reply (auto-reply via TikTok API would go here)
                    logger.info(f"  ✅ AI Reply to @{user}: {answer[:100]}...")
                    
                    # TODO: 실제 auto-reply via TikTokApi
                    # from TikTokApi import TikTokApi
                    # api = TikTokApi()
                    # await api.comment(text=answer, ...
                    
    async def on_gift(self, event):
        """Handle gift events."""
        user = event.user.unique_id
        gift_name = event.gift.name
        repeat = event.gift.repeat_count or 1
        
        logger.info(f"🎁 @{user} sent {gift_name} x{repeat}")
        await self.broadcast_to_obs("gift", {
            "user": user,
            "gift": gift_name,
            "count": repeat,
        })
    
    async def on_join(self, event):
        """Handle user join events."""
        user = event.user.unique_id
        logger.info(f"👋 @{user} joined")
        await self.broadcast_to_obs("join", {
            "user": user,
        })
    
    async def on_share(self, event):
        """Handle share events."""
        user = event.user.unique_id
        logger.info(f"🔄 @{user} shared the stream")
    
    async def on_like(self, event):
        """Handle like events."""
        user = event.user.unique_id
        count = event.like_count or 1
        # Don't log every like — too noisy

    # ─── Main Loop ─────────────────────────────────────────────────
    
    async def run(self):
        """Start the TikTok listener and OBS WebSocket server."""
        import TikTokLive
        from TikTokLive import TikTokLiveClient
        from TikTokLive.events import (
            CommentEvent, GiftEvent, JoinEvent, ShareEvent, LikeEvent,
        )
        
        self.running = True
        self.stats["connected_at"] = datetime.now().isoformat()
        
        # Start OBS WebSocket server
        await self.start_obs_server()
        
        # Create TikTok client
        client = TikTokLiveClient(
            unique_id=self.username,
            **TikTokLive.client.__dict__ if hasattr(TikTokLive, 'client') else {}
        )
        self.client = client
        
        # Register event handlers
        @client.on(CommentEvent)
        async def _on_comment(event):
            await self.on_comment(event)
        
        @client.on(GiftEvent)
        async def _on_gift(event):
            await self.on_gift(event)
        
        @client.on(JoinEvent)
        async def _on_join(event):
            await self.on_join(event)
        
        @client.on(ShareEvent)
        async def _on_share(event):
            await self.on_share(event)
        
        @client.on(LikeEvent)
        async def _on_like(event):
            await self.on_like(event)
        
        @client.on("connect")
        async def _on_connect(event):
            logger.info(f"✅ Connected to TikTok Live: @{self.username}")
            await self.broadcast_to_obs("system", {
                "message": f"Connected to @{self.username}",
            })
        
        @client.on("disconnect")
        async def _on_disconnect(event):
            logger.warning("❌ Disconnected from TikTok Live")
            self.running = False
        
        logger.info(f"🎥 Connecting to TikTok Live: @{self.username}...")
        logger.info(f"   Auto-reply: {'ON' if Config.AUTO_REPLY_ENABLED else 'OFF'}")
        
        # Start the client (this blocks)
        try:
            await client.start()
        except KeyboardInterrupt:
            logger.info("Shutting down...")
        except Exception as e:
            logger.error(f"Fatal error: {e}")
            self.stats["errors"] += 1
        finally:
            self.running = False
    
    def print_stats(self):
        """Print current statistics."""
        logger.info("📊 Stats:")
        logger.info(f"   Comments: {self.stats['comments_received']}")
        logger.info(f"   Auto-replies: {self.stats['auto_replies']}")
        logger.info(f"   Errors: {self.stats['errors']}")
        logger.info(f"   Connected: {self.stats['connected_at']}")


# ─── Entry Point ──────────────────────────────────────────────────────

def main():
    """Start the TikTok chat listener."""
    listener = TikTokChatListener()
    
    try:
        asyncio.run(listener.run())
    except KeyboardInterrupt:
        logger.info("Shutting down...")
        listener.print_stats()
    except Exception as e:
        logger.error(f"Fatal error: {e}")
        sys.exit(1)


if __name__ == "__main__":
    main()

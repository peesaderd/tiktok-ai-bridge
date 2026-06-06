"""
TikTok AI Bridge — RAG Engine Core (Multi-Tenant)
==================================================
RAG pipeline: query → vector search → context → LLM → answer

Features:
- Multi-tenant: แยก Vector Store + Cache ตาม tenant_id
- Embedding: Mistral API (1024-dim)
- LLM: Mistral API / DeepSeek / OpenAI
- Rate limit retry with backoff
- LRU cache per tenant
"""

import json
import os
import hashlib
import time
import uuid
import numpy as np
from typing import List, Dict, Optional, Tuple
from dataclasses import dataclass, field

# ─── Config ────────────────────────────────────────────────────────────

@dataclass
class RAGConfig:
    embedding_model: str = "mistral-embed"
    embedding_dim: int = 1024
    llm_model: str = "mistral-small-latest"
    llm_provider: str = "mistral"
    temperature: float = 0.3
    max_tokens: int = 512
    top_k: int = 5
    similarity_threshold: float = 0.0
    cache_ttl: int = 3600
    max_cache_size: int = 100

    @classmethod
    def from_env(cls) -> "RAGConfig":
        return cls(
            llm_provider=os.getenv("LLM_PROVIDER", "mistral"),
            llm_model=os.getenv("LLM_MODEL", "mistral-small-latest"),
            temperature=float(os.getenv("LLM_TEMPERATURE", "0.3")),
            max_tokens=int(os.getenv("LLM_MAX_TOKENS", "512")),
            top_k=int(os.getenv("RAG_TOP_K", "5")),
            embedding_model=os.getenv("EMBEDDING_MODEL", "mistral-embed"),
        )

# ─── Document Models ──────────────────────────────────────────────────

@dataclass
class Document:
    id: str
    title: str
    content: str
    category: str = ""
    tags: List[str] = field(default_factory=list)
    metadata: Dict = field(default_factory=dict)
    tenant_id: str = "default"

    def to_dict(self):
        return {
            "id": self.id,
            "title": self.title,
            "content": self.content,
            "category": self.category,
            "tags": self.tags,
            "tenant_id": self.tenant_id,
        }

# ─── Chunk Model ────────────────────────────────────────────────────

@dataclass
class Chunk:
    doc_id: str
    chunk_index: int
    content: str
    embedding: Optional[np.ndarray] = None
    title: str = ""


# ─── Embedding Client ─────────────────────────────────────────────────

class EmbeddingClient:
    """Wrapper for embedding API with rate limit retry."""

    def __init__(self):
        import openai
        self._provider = os.getenv("EMBEDDING_PROVIDER", "mistral")
        self.model = os.getenv("EMBEDDING_MODEL", "mistral-embed")

        if self._provider == "mistral":
            self.client = openai.OpenAI(
                api_key=os.getenv("MISTRAL_API_KEY"),
                base_url="https://api.mistral.ai/v1",
            )
        elif self._provider == "openai":
            self.client = openai.OpenAI(
                api_key=os.getenv("MISTRAL_API_KEY"),
            )
        elif self._provider == "deepseek":
            self.client = openai.OpenAI(
                api_key=os.getenv("MISTRAL_API_KEY") or os.getenv("OPENAI_API_KEY"),
                base_url="https://api.deepseek.com",
            )
        else:
            api_key = os.getenv("MISTRAL_API_KEY") or os.getenv("OPENAI_API_KEY")
            if not api_key:
                raise ValueError("No API key provided for embedding client")
            self.client = openai.OpenAI(
                api_key=api_key,
                base_url=os.getenv("EMBEDDING_API_URL"),
            )

    def _retry_with_backoff(self, fn, max_retries: int = 5):
        """Execute fn with exponential backoff on 429."""
        for attempt in range(max_retries):
            try:
                return fn()
            except Exception as e:
                if "429" in str(e) or "Rate limit" in str(e):
                    wait = min(2 ** attempt * 2, 30)
                    print(f"[embed] Rate limited, waiting {wait}s (attempt {attempt+1})...")
                    time.sleep(wait)
                else:
                    raise
        raise Exception(f"Embedding failed after {max_retries} retries")

    async def embed(self, text: str) -> np.ndarray:
        if not text or not text.strip():
            return np.zeros(self._get_dim())
        return await self._embed_sync(text[:8000])

    async def _embed_sync(self, text: str) -> np.ndarray:
        """Sync wrapper — openai client is sync, but we run in async context."""
        try:
            return self._retry_with_backoff(
                lambda: np.array(
                    self.client.embeddings.create(model=self.model, input=text)
                    .data[0].embedding
                )
            )
        except Exception as e:
            print(f"[embed] Error: {str(e)}")
            return np.zeros(self._get_dim())

    async def embed_batch(self, texts: List[str]) -> List[np.ndarray]:
        if not texts:
            return []
        truncated = [t[:8000] if t else "" for t in texts]
        try:
            return self._retry_with_backoff(
                lambda: [
                    np.array(d.embedding)
                    for d in sorted(
                        self.client.embeddings.create(model=self.model, input=truncated).data,
                        key=lambda x: x.index,
                    )
                ]
            )
        except Exception as e:
            print(f"[embed] Batch error: {str(e)}")
            return [np.zeros(self._get_dim()) for _ in texts]

    def _get_dim(self) -> int:
        return 1024 if "mistral" in self.model else 1536

# ─── Vector Store ─────────────────────────────────────────────────────

class VectorStore:
    """
    In-memory vector store with numpy cosine similarity.
    One instance per tenant.
    """

    def __init__(self, tenant_id: str = "default"):
        self.tenant_id = tenant_id
        self.chunks: List[Chunk] = []
        self._embeddings_matrix: Optional[np.ndarray] = None
        self._dirty: bool = True
        self._doc_index: Dict[str, List[int]] = {}  # doc_id -> chunk indices

    def add_chunks(self, chunks: List[Chunk]):
        for c in chunks:
            idx = len(self.chunks)
            self.chunks.append(c)
            if c.doc_id not in self._doc_index:
                self._doc_index[c.doc_id] = []
            self._doc_index[c.doc_id].append(idx)
        self._dirty = True

    def _rebuild_matrix(self):
        valid = [(i, c) for i, c in enumerate(self.chunks) if c.embedding is not None]
        if valid:
            indices, chunks = zip(*valid)
            self._chunk_indices = list(indices)
            self._chunk_objects = list(chunks)
            self._embeddings_matrix = np.array([c.embedding for c in chunks])
        else:
            self._chunk_indices = []
            self._chunk_objects = []
            self._embeddings_matrix = np.empty((0, 1024))
        self._dirty = False

    def search(self, query_embedding: np.ndarray, top_k: int = 5, threshold: float = 0.0) -> List[Tuple[Chunk, float]]:
        if not self.chunks:
            return []
        if self._dirty:
            self._rebuild_matrix()
        if self._embeddings_matrix is None or self._embeddings_matrix.shape[0] == 0:
            return []

        query_norm = query_embedding / (np.linalg.norm(query_embedding) + 1e-10)
        sims = np.dot(self._embeddings_matrix, query_norm)
        top = np.argsort(sims)[-top_k:][::-1]

        results = []
        for idx in top:
            score = float(sims[idx])
            if score >= threshold:
                chunk_idx = self._chunk_indices[idx]
                results.append((self.chunks[chunk_idx], score))
        return results

    def get_documents(self) -> List[Dict]:
        """List all documents with chunk counts."""
        doc_map = {}
        for c in self.chunks:
            if c.doc_id not in doc_map:
                doc_map[c.doc_id] = {"chunks": 0, "title": c.title}
            doc_map[c.doc_id]["chunks"] += 1
        return [
            {"id": did, "title": info["title"], "chunks_count": info["chunks"]}
            for did, info in doc_map.items()
        ]

    def remove_document(self, doc_id: str) -> int:
        """Remove a document and its chunks. Returns number of chunks removed."""
        if doc_id not in self._doc_index:
            return 0
        indices_to_remove = set(self._doc_index[doc_id])
        self.chunks = [c for i, c in enumerate(self.chunks) if i not in indices_to_remove]
        del self._doc_index[doc_id]
        self._dirty = True
        return len(indices_to_remove)

    def count(self) -> int:
        return len(self.chunks)

# ─── LLM Client ───────────────────────────────────────────────────────

class LLMClient:
    """LLM wrapper — Mistral / DeepSeek / OpenAI."""

    SYSTEM_PROMPT = """คุณเป็นผู้ช่วย AI สำหรับ Live Streaming สอนภาษาและตอบคำถามแรงงานต่างด้าว
คุณต้องตอบอย่างกระชับ ถูกต้อง และเป็นมิตร

กฎ:
1. ตอบภาษาไทยเป็นหลัก
2. ถ้าตอบไม่ได้ หรือไม่มั่นใจ ให้บอกว่า "ขอให้คุณพีทตอบนะคะ"
3. ใช้ข้อมูลจาก Knowledge Base ที่ให้มาเท่านั้น อย่าแต่งเติม
4. ตอบสั้น กระชับ ไม่เกิน 200 คำ
5. ถ้าถามเป็นภาษาอื่น ให้ตอบภาษานั้น"""

    def __init__(self):
        import openai
        provider = os.getenv("LLM_PROVIDER", "mistral")

        if provider == "mistral":
            mistral_key = os.getenv("MISTRAL_API_KEY")
            if not mistral_key:
                raise ValueError("MISTRAL_API_KEY environment variable is required")
            self.client = openai.OpenAI(
                api_key=mistral_key,
                base_url="https://api.mistral.ai/v1",
            )
            self.model = os.getenv("LLM_MODEL", "mistral-small-latest")
        elif provider == "deepseek":
            deepseek_key = os.getenv("MISTRAL_API_KEY") or os.getenv("OPENAI_API_KEY")
            if not deepseek_key:
                raise ValueError("API key required for DeepSeek")
            self.client = openai.OpenAI(
                api_key=deepseek_key,
                base_url="https://api.deepseek.com",
            )
            self.model = os.getenv("LLM_MODEL", "deepseek-chat")
        elif provider == "openai":
            openai_key = os.getenv("MISTRAL_API_KEY")
            if not openai_key:
                raise ValueError("OPENAI_API_KEY environment variable is required")
            self.client = openai.OpenAI(
                api_key=openai_key,
            )
            self.model = os.getenv("LLM_MODEL", "gpt-4o-mini")
        else:
            api_key = os.getenv("MISTRAL_API_KEY") or os.getenv("OPENAI_API_KEY")
            if not api_key:
                raise ValueError("No API key provided for LLM client")
            self.client = openai.OpenAI(
                api_key=api_key,
                base_url=os.getenv("LLM_API_URL"),
            )
            self.model = os.getenv("LLM_MODEL", "mistral-small-latest")

        self.temperature = float(os.getenv("LLM_TEMPERATURE", "0.3"))
        self.max_tokens = int(os.getenv("LLM_MAX_TOKENS", "512"))

    async def ask(self, query: str, context: str = "", language: str = "th") -> str:
        messages = [
            {"role": "system", "content": self.SYSTEM_PROMPT},
        ]
        if context:
            messages.append({
                "role": "system",
                "content": f"ข้อมูลจาก Knowledge Base:\n{context[:3000]}"
            })
        messages.append({
            "role": "user",
            "content": f"ภาษาที่ตอบ: {language}\n\nคำถาม: {query}"
        })

        try:
            resp = self.client.chat.completions.create(
                model=self.model,
                messages=messages,
                temperature=self.temperature,
                max_tokens=self.max_tokens,
            )
            return resp.choices[0].message.content.strip()
        except Exception as e:
            print(f"[LLM] Error: {str(e)}")
            return f"[AI Error] {str(e)}"

# ─── Cache ─────────────────────────────────────────────────────────────

class LRUCache:
    def __init__(self, max_size: int = 100, ttl: int = 3600):
        self.max_size = max_size
        self.ttl = ttl
        self._cache: Dict[str, Tuple[str, float]] = {}

    def get(self, text: str) -> Optional[str]:
        key = hashlib.md5(text.encode()).hexdigest()
        if key in self._cache:
            val, ts = self._cache[key]
            if time.time() - ts < self.ttl:
                return val
            del self._cache[key]
        return None

    def set(self, text: str, value: str):
        key = hashlib.md5(text.encode()).hexdigest()
        self._cache[key] = (value, time.time())
        if len(self._cache) > self.max_size:
            oldest = min(self._cache, key=lambda k: self._cache[k][1])
            del self._cache[oldest]

# ─── RAG Engine ────────────────────────────────────────────────────────

class RAGEngine:
    """
    Multi-tenant RAG Engine.

    Each tenant has:
    - Own VectorStore (separate embeddings)
    - Own LRU cache
    - Own stats
    """

    def __init__(self, config: Optional[RAGConfig] = None):
        self.config = config or RAGConfig.from_env()
        self.embedder = EmbeddingClient()
        self.llm = LLMClient()

        # Multi-tenant stores
        self._stores: Dict[str, VectorStore] = {}
        self._caches: Dict[str, LRUCache] = {}
        self._stats: Dict[str, Dict] = {}

        # Default tenant
        self._get_or_create_store("default")

    def _get_or_create_store(self, tenant_id: str) -> VectorStore:
        if tenant_id not in self._stores:
            self._stores[tenant_id] = VectorStore(tenant_id=tenant_id)
            self._caches[tenant_id] = LRUCache(
                max_size=self.config.max_cache_size,
                ttl=self.config.cache_ttl,
            )
            self._stats[tenant_id] = {
                "total_queries": 0,
                "cache_hits": 0,
                "total_ingested": 0,
            }
        return self._stores[tenant_id]

    def _get_cache(self, tenant_id: str) -> LRUCache:
        if tenant_id not in self._caches:
            self._get_or_create_store(tenant_id)
        return self._caches[tenant_id]

    def _get_stats(self, tenant_id: str) -> Dict:
        if tenant_id not in self._stats:
            self._get_or_create_store(tenant_id)
        return self._stats[tenant_id]

    # ─── Chunking ─────────────────────────────────────────────────

    def _chunk_text(self, text: str, chunk_size: int = 500, overlap: int = 50) -> List[str]:
        if len(text) <= chunk_size:
            return [text]
        chunks = []
        start = 0
        while start < len(text):
            end = min(start + chunk_size, len(text))
            if end >= len(text):
                chunks.append(text[start:])
                break
            chunk = text[start:end]
            for sep in ["\n\n", "\n", ". ", "? "]:
                idx = chunk.rfind(sep)
                if idx > chunk_size // 2:
                    end = start + idx + len(sep)
                    break
            chunks.append(text[start:end])
            start = end - overlap
        return chunks

    # ─── Ingestion ─────────────────────────────────────────────────

    async def ingest_document(self, doc: Document) -> Dict:
        store = self._get_or_create_store(doc.tenant_id)
        chunks_text = self._chunk_text(doc.content)

        embeddings = await self.embedder.embed_batch(chunks_text)

        chunks = []
        for i, (ct, emb) in enumerate(zip(chunks_text, embeddings)):
            chunks.append(Chunk(
                doc_id=doc.id,
                chunk_index=i,
                content=f"[{doc.title}] {ct}",
                embedding=emb,
                title=doc.title,
            ))

        store.add_chunks(chunks)
        self._get_stats(doc.tenant_id)["total_ingested"] += len(chunks)

        return {"doc_id": doc.id, "title": doc.title, "chunks": len(chunks), "status": "ok"}

    async def ingest_jsonl(self, docs: List[Dict], tenant_id: str = "default") -> List[Dict]:
        results = []
        for d in docs:
            doc = Document(
                id=d.get("id", str(uuid.uuid4())[:8]),
                title=d.get("title", d.get("question", "Untitled")),
                content=d.get("content", d.get("answer", "")),
                category=d.get("category", ""),
                tags=d.get("tags", []),
                tenant_id=tenant_id,
            )
            results.append(await self.ingest_document(doc))
        return results

    # ─── Query ─────────────────────────────────────────────────────

    async def query(self, text: str, tenant_id: str = "default", language: str = "th", top_k: Optional[int] = None) -> Dict:
        stats = self._get_stats(tenant_id)
        stats["total_queries"] += 1
        store = self._get_or_create_store(tenant_id)
        cache = self._get_cache(tenant_id)

        # Check cache
        cached = cache.get(text)
        if cached:
            stats["cache_hits"] += 1
            return {"answer": cached, "from_cache": True, "sources": [], "context_used": False, "stats": dict(stats), "tenant_id": tenant_id}

        # Embed query
        query_emb = await self.embedder.embed(text)

        # Search
        top_k = top_k or self.config.top_k
        results = store.search(query_emb, top_k=top_k, threshold=self.config.similarity_threshold)

        # Build context
        context_parts = []
        sources = []
        for chunk, score in results:
            context_parts.append(chunk.content)
            sources.append({"doc_id": chunk.doc_id, "content_preview": chunk.content[:150], "similarity": round(score, 3)})

        context = "\n\n".join(context_parts)

        # LLM
        answer = await self.llm.ask(query=text, context=context, language=language)
        cache.set(text, answer)

        return {"answer": answer, "from_cache": False, "sources": sources, "context_used": bool(context), "stats": dict(stats), "tenant_id": tenant_id}

    async def search_only(self, text: str, tenant_id: str = "default", top_k: Optional[int] = None) -> List[Dict]:
        store = self._get_or_create_store(tenant_id)
        query_emb = await self.embedder.embed(text)
        top_k = top_k or self.config.top_k
        results = store.search(query_emb, top_k=top_k, threshold=0.0)
        return [{"doc_id": c.doc_id, "title": c.title, "content": c.content[:300], "similarity": round(s, 3)} for c, s in results]

    # ─── Tenant Management ─────────────────────────────────────────

    def list_tenants(self) -> List[Dict]:
        return [
            {
                "tenant_id": tid,
                "documents_count": len(set(c.doc_id for c in s.chunks)),
                "chunks_count": s.count(),
                "queries_total": self._stats.get(tid, {}).get("total_queries", 0),
                "cache_hits": self._stats.get(tid, {}).get("cache_hits", 0),
            }
            for tid, s in self._stores.items()
        ]

    def get_documents(self, tenant_id: str = "default") -> List[Dict]:
        store = self._get_or_create_store(tenant_id)
        return store.get_documents()

    def remove_document(self, doc_id: str, tenant_id: str = "default") -> int:
        store = self._get_or_create_store(tenant_id)
        return store.remove_document(doc_id)

    def clear_tenant(self, tenant_id: str):
        if tenant_id in self._stores:
            del self._stores[tenant_id]
        if tenant_id in self._caches:
            del self._caches[tenant_id]
        if tenant_id in self._stats:
            del self._stats[tenant_id]

    # ─── Stats ─────────────────────────────────────────────────────

    def get_global_stats(self) -> Dict:
        total_queries = sum(s.get("total_queries", 0) for s in self._stats.values())
        total_cache = sum(s.get("cache_hits", 0) for s in self._stats.values())
        total_ingested = sum(s.get("total_ingested", 0) for s in self._stats.values())
        total_chunks = sum(s.count() for s in self._stores.values())
        return {
            "tenants": len(self._stores),
            "total_chunks": total_chunks,
            "total_queries": total_queries,
            "cache_hits": total_cache,
            "total_ingested": total_ingested,
        }

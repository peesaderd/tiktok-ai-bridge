"""
TikTok AI Bridge — RAG API (Multi-Tenant Service)
==================================================
Central RAG service for all mini apps.

Endpoints:
  GET    /health                         → Service health
  GET    /v1/tenants                     → List all tenants
  POST   /v1/{tenant}/ask                → RAG query → LLM answer
  POST   /v1/{tenant}/search             → Pure vector search
  POST   /v1/{tenant}/ingest             → Ingest documents
  GET    /v1/{tenant}/documents          → List tenant documents
  DELETE /v1/{tenant}/documents/{doc_id} → Delete a document
  POST   /v1/{tenant}/reload             → Reload from JSON files
  DELETE /v1/{tenant}                    → Clear tenant data

Legacy (default tenant):
  POST   /ask                            → Same as /v1/default/ask
  POST   /search                         → Same as /v1/default/search
  POST   /ingest                         → Same as /v1/default/ingest
"""

import os
import sys
import json
import time
import logging
import uuid
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from rag_engine import RAGEngine, Document
from models import (
    AskRequest, AskResponse,
    IngestRequest, IngestResponse,
    SearchRequest, SearchResponse,
    HealthResponse, ReloadResponse,
    DocumentListResponse, DocumentResponse,
    DeleteResponse, TenantListResponse, TenantInfo,
)
from auth import verify_api_key

# ─── Logging ──────────────────────────────────────────────────────────

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("rag-api")

# ─── Globals ──────────────────────────────────────────────────────────

engine: RAGEngine = None
start_time: float = time.time()
DOCUMENTS_DIR = os.getenv("DOCUMENTS_DIR", "/opt/tiktok-ai-bridge/documents")


# ─── Lifespan ─────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    global engine
    logger.info("🚀 Initializing Multi-Tenant RAG Engine...")
    engine = RAGEngine()
    logger.info(f"✓ Engine created. LLM: {engine.config.llm_model} | Embed: {engine.config.embedding_model}")

    # Auto-load default documents
    try:
        total = await load_json_documents("default")
        logger.info(f"✓ Default tenant: {total} documents loaded")
    except Exception as e:
        logger.warning(f"⚠ Default tenant load: {e}")

    yield
    logger.info("Shutting down RAG API...")


# ─── Document Loader ──────────────────────────────────────────────────

async def load_json_documents(tenant_id: str) -> int:
    """Load JSON files from documents/ into tenant."""
    if not os.path.exists(DOCUMENTS_DIR):
        return 0

    total = 0
    for fname in sorted(os.listdir(DOCUMENTS_DIR)):
        if not fname.endswith(".json"):
            continue
        fpath = os.path.join(DOCUMENTS_DIR, fname)
        with open(fpath, "r", encoding="utf-8") as f:
            docs_data = json.load(f)
        if not isinstance(docs_data, list):
            continue
        try:
            results = await engine.ingest_jsonl(docs_data, tenant_id=tenant_id)
            total += len(results)
            logger.info(f"  {fname}: {len(results)} docs → {tenant_id}")
        except Exception as e:
            logger.warning(f"  {fname}: partial ({e})")
    return total


# ─── App ──────────────────────────────────────────────────────────────

app = FastAPI(
    title="TikTok AI Bridge — Central RAG Service",
    version="0.2.0",
    description="Multi-tenant RAG engine for TikTok Live + Mini Apps",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ─── Helper ──────────────────────────────────────────────────────────

def get_engine() -> RAGEngine:
    if engine is None:
        raise HTTPException(status_code=503, detail="Engine not initialized")
    return engine


# ─── Health ──────────────────────────────────────────────────────────

@app.get("/health", response_model=HealthResponse)
async def health():
    eng = get_engine()
    gs = eng.get_global_stats()
    return HealthResponse(
        status="ok",
        service="tiktok-ai-bridge",
        version="0.2.0",
        tenants=gs.get("tenants", 0),
        total_documents=gs.get("total_ingested", 0),
        total_chunks=gs.get("total_chunks", 0),
        queries_total=gs.get("total_queries", 0),
        cache_hits=gs.get("cache_hits", 0),
        uptime=round(time.time() - start_time, 2),
    )


# ─── Tenants ─────────────────────────────────────────────────────────

@app.get("/v1/tenants", response_model=TenantListResponse)
async def list_tenants():
    eng = get_engine()
    tenants = eng.list_tenants()
    return TenantListResponse(
        tenants=[TenantInfo(**t) for t in tenants],
        total=len(tenants),
    )


@app.delete("/v1/{tenant}")
async def clear_tenant(tenant: str):
    eng = get_engine()
    eng.clear_tenant(tenant)
    return {"status": "ok", "tenant_id": tenant, "message": f"Tenant '{tenant}' cleared"}


# ─── Ask ─────────────────────────────────────────────────────────────

@app.post("/v1/{tenant}/ask", response_model=AskResponse)
@app.post("/ask", response_model=AskResponse)  # Legacy: default tenant
async def ask(
    req: AskRequest,
    tenant: Optional[str] = None,
):
    eng = get_engine()
    tid = tenant or "default"
    logger.info(f"ASK [{tid}]: {req.query[:80]}...")

    result = await eng.query(
        text=req.query,
        tenant_id=tid,
        language=req.language,
        top_k=req.top_k,
    )

    return AskResponse(**result)


# ─── Search ──────────────────────────────────────────────────────────

@app.post("/v1/{tenant}/search", response_model=SearchResponse)
@app.post("/search", response_model=SearchResponse)
async def search(
    req: SearchRequest,
    tenant: Optional[str] = None,
):
    eng = get_engine()
    tid = tenant or "default"
    results = await eng.search_only(text=req.query, tenant_id=tid, top_k=req.top_k)
    return SearchResponse(results=results, total=len(results), tenant_id=tid)


# ─── Ingest ──────────────────────────────────────────────────────────

@app.post("/v1/{tenant}/ingest", response_model=IngestResponse)
@app.post("/ingest", response_model=IngestResponse)
async def ingest(
    req: IngestRequest,
    tenant: Optional[str] = None,
):
    eng = get_engine()
    tid = tenant or "default"

    docs_data = [d.model_dump() for d in req.documents]
    logger.info(f"INGEST [{tid}]: {len(docs_data)} documents")

    results = await eng.ingest_jsonl(docs_data, tenant_id=tid)
    total_chunks = sum(r.get("chunks", 0) for r in results)

    return IngestResponse(
        status="ok",
        tenant_id=tid,
        total_docs=len(docs_data),
        total_chunks=total_chunks,
        results=results,
    )


# ─── Documents ───────────────────────────────────────────────────────

@app.get("/v1/{tenant}/documents", response_model=DocumentListResponse)
async def list_documents(tenant: str):
    eng = get_engine()
    docs = eng.get_documents(tenant_id=tenant)
    return DocumentListResponse(
        tenant_id=tenant,
        documents=[
            DocumentResponse(
                id=d["id"],
                title=d["title"],
                chunks_count=d["chunks_count"],
            )
            for d in docs
        ],
        total=len(docs),
    )


@app.delete("/v1/{tenant}/documents/{doc_id}", response_model=DeleteResponse)
async def delete_document(tenant: str, doc_id: str):
    eng = get_engine()
    removed = eng.remove_document(doc_id=doc_id, tenant_id=tenant)
    if removed == 0:
        raise HTTPException(status_code=404, detail=f"Document '{doc_id}' not found in tenant '{tenant}'")
    return DeleteResponse(
        status="ok",
        tenant_id=tenant,
        document_id=doc_id,
        chunks_removed=removed,
    )


# ─── Reload ──────────────────────────────────────────────────────────

@app.post("/v1/{tenant}/reload", response_model=ReloadResponse)
async def reload_documents(tenant: str):
    eng = get_engine()
    eng.clear_tenant(tenant)
    total = await load_json_documents(tenant)
    return ReloadResponse(
        status="ok",
        tenant_id=tenant,
        documents_loaded=total,
        chunks_created=0,  # We could track this
        files_loaded=sorted(os.listdir(DOCUMENTS_DIR)) if os.path.exists(DOCUMENTS_DIR) else [],
    )


# ─── Stats ───────────────────────────────────────────────────────────

@app.get("/stats")
async def stats():
    eng = get_engine()
    return {
        "global": eng.get_global_stats(),
        "tenants": eng.list_tenants(),
        "uptime": round(time.time() - start_time, 2),
    }


# ─── Main ─────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("RAG_API_PORT", "8188"))
    host = os.getenv("RAG_API_HOST", "0.0.0.0")
    logger.info(f"Starting RAG API on {host}:{port}")
    uvicorn.run("main:app", host=host, port=port, reload=False, log_level="info")

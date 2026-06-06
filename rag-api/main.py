"""
TikTok AI Bridge — RAG API (Multi-Tenant Service)
==================================================
Central RAG service for all mini apps.

Routes:
  GET    /health or /api/rag/health         → Service health
  GET    /v1/tenants or /api/rag/v1/tenants → List tenants
  POST   /v1/{tenant}/ask                   → RAG query
  POST   /v1/{tenant}/search                → Vector search
  POST   /v1/{tenant}/ingest                → Ingest documents
  GET    /v1/{tenant}/documents             → List documents
  DELETE /v1/{tenant}/documents/{doc_id}    → Delete document
  POST   /v1/{tenant}/reload                → Reload from files
  DELETE /v1/{tenant}                       → Clear tenant

Legacy:
  POST /ask, /search, /ingest               → Default tenant
"""

import os
import sys
import json
import time
import logging
import uuid
from contextlib import asynccontextmanager
from typing import Optional
from pathlib import Path

from fastapi import FastAPI, HTTPException, APIRouter
from fastapi.middleware.cors import CORSMiddleware

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rag_engine import RAGEngine
from models import (
    AskRequest, AskResponse, IngestRequest, IngestResponse,
    SearchRequest, SearchResponse, HealthResponse, ReloadResponse,
    DocumentListResponse, DocumentResponse, DeleteResponse,
    TenantListResponse, TenantInfo,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("rag-api")

engine: RAGEngine = None
start_time: float = time.time()
DOCUMENTS_DIR = os.getenv("DOCUMENTS_DIR", "/opt/tiktok-ai-bridge/documents")

# Validate DOCUMENTS_DIR is safe
try:
    documents_path = Path(DOCUMENTS_DIR)
    documents_path.resolve()  # Resolve to absolute path and check for symlinks
    if not documents_path.exists():
        logger.warning(f"DOCUMENTS_DIR does not exist: {DOCUMENTS_DIR}")
    elif not documents_path.is_dir():
        logger.error(f"DOCUMENTS_DIR is not a directory: {DOCUMENTS_DIR}")
        raise ValueError(f"DOCUMENTS_DIR must be a directory: {DOCUMENTS_DIR}")
except Exception as e:
    logger.error(f"Invalid DOCUMENTS_DIR: {e}")
    raise RuntimeError(f"Invalid DOCUMENTS_DIR configuration: {e}")

# ─── Lifespan ─────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    global engine
    logger.info("🚀 Initializing Multi-Tenant RAG Engine...")
    engine = RAGEngine()
    logger.info(f"✓ LLM: {engine.config.llm_model} | Embed: {engine.config.embedding_model}")

    try:
        if os.path.exists(DOCUMENTS_DIR):
            total = 0
            for fname in sorted(os.listdir(DOCUMENTS_DIR)):
                if not fname.endswith(".json"):
                    continue
                fpath = os.path.join(DOCUMENTS_DIR, fname)
                with open(fpath, "r", encoding="utf-8") as f:
                    docs = json.load(f)
                if isinstance(docs, list):
                    r = await engine.ingest_jsonl(docs, tenant_id="default")
                    total += len(r)
            logger.info(f"✓ Default tenant: {total} documents loaded")
    except Exception as e:
        logger.warning(f"⚠ Load error (continuing): {e}")

    yield
    logger.info("Shutting down...")

# ─── Helpers ─────────────────────────────────────────────────────────

def eng():
    if engine is None:
        raise HTTPException(status_code=503, detail="Engine not initialized")
    return engine

def ok(data):
    return data

# ─── Create App + Routers ────────────────────────────────────────────

# We create the app and a sub-router with /api/rag prefix
# Routes are defined on the sub-router, then included in the app
# Direct routes (legacy) are defined separately

app = FastAPI(title="TikTok AI Bridge", version="0.2.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True,
                   allow_methods=["*"], allow_headers=["*"])

# Router for /api/rag/* paths (through nginx + gateway)
api = APIRouter(prefix="/api/rag")

# ─── Register routes ─────────────────────────────────────────────────

# Because we want routes on both app (direct) and api (/api/rag prefix),
# we define handler functions and attach them to both.

def _register(route_cls, path, **kwargs):
    """Register a route on both the main app and /api/rag router."""
    decorator = getattr(app, route_cls)
    api_decorator = getattr(api, route_cls)
    def wrapper(func):
        decorator(path, **kwargs)(func)
        api_decorator(path, **kwargs)(func)
        return func
    return wrapper

# ─── Health ──────────────────────────────────────────────────────────

@_register("get", "/health")
async def health():
    e = eng()
    gs = e.get_global_stats()
    return HealthResponse(status="ok", service="tiktok-ai-bridge", version="0.2.0",
        tenants=gs.get("tenants", 0), total_documents=gs.get("total_ingested", 0),
        total_chunks=gs.get("total_chunks", 0), queries_total=gs.get("total_queries", 0),
        cache_hits=gs.get("cache_hits", 0), uptime=round(time.time() - start_time, 2))

# ─── Tenants ─────────────────────────────────────────────────────────

@_register("get", "/v1/tenants")
async def list_tenants():
    t = eng().list_tenants()
    return TenantListResponse(tenants=[TenantInfo(**x) for x in t], total=len(t))

@_register("delete", "/v1/{tenant}")
async def clear_tenant(tenant: str):
    eng().clear_tenant(tenant)
    return {"status": "ok", "tenant_id": tenant}

# ─── Ask ─────────────────────────────────────────────────────────────

@_register("post", "/ask")
async def ask_legacy(req: AskRequest):
    return await _do_ask("default", req)

@_register("post", "/v1/{tenant}/ask")
async def ask(req: AskRequest, tenant: str):
    return await _do_ask(tenant, req)

async def _do_ask(tenant: str, req: AskRequest):
    logger.info(f"ASK [{tenant}]: {req.query[:60]}...")
    result = await eng().query(text=req.query, tenant_id=tenant,
                                language=req.language, top_k=req.top_k)
    return AskResponse(**result)

# ─── Search ──────────────────────────────────────────────────────────

@_register("post", "/search")
async def search_legacy(req: SearchRequest):
    return await _do_search("default", req)

@_register("post", "/v1/{tenant}/search")
async def search(req: SearchRequest, tenant: str):
    return await _do_search(tenant, req)

async def _do_search(tenant: str, req: SearchRequest):
    results = await eng().search_only(text=req.query, tenant_id=tenant, top_k=req.top_k)
    return SearchResponse(results=results, total=len(results), tenant_id=tenant)

# ─── Ingest ──────────────────────────────────────────────────────────

@_register("post", "/ingest")
async def ingest_legacy(req: IngestRequest):
    return await _do_ingest("default", req)

@_register("post", "/v1/{tenant}/ingest")
async def ingest(req: IngestRequest, tenant: str):
    return await _do_ingest(tenant, req)

async def _do_ingest(tenant: str, req: IngestRequest):
    docs = [d.model_dump() for d in req.documents]
    logger.info(f"INGEST [{tenant}]: {len(docs)} docs")
    results = await eng().ingest_jsonl(docs, tenant_id=tenant)
    tc = sum(r.get("chunks", 0) for r in results)
    return IngestResponse(status="ok", tenant_id=tenant, total_docs=len(docs),
                           total_chunks=tc, results=results)

# ─── Documents ───────────────────────────────────────────────────────

@_register("get", "/v1/{tenant}/documents")
async def list_documents(tenant: str):
    docs = eng().get_documents(tenant_id=tenant)
    return DocumentListResponse(tenant_id=tenant,
        documents=[DocumentResponse(id=d["id"], title=d["title"], chunks_count=d["chunks_count"]) for d in docs],
        total=len(docs))

@_register("delete", "/v1/{tenant}/documents/{doc_id}")
async def delete_document(tenant: str, doc_id: str):
    removed = eng().remove_document(doc_id=doc_id, tenant_id=tenant)
    if removed == 0:
        raise HTTPException(status_code=404, detail=f"Document '{doc_id}' not found")
    return DeleteResponse(status="ok", tenant_id=tenant, document_id=doc_id, chunks_removed=removed)

# ─── Reload ──────────────────────────────────────────────────────────

@_register("post", "/v1/{tenant}/reload")
async def reload_documents(tenant: str):
    eng().clear_tenant(tenant)
    total = 0
    if os.path.exists(DOCUMENTS_DIR):
        for fname in sorted(os.listdir(DOCUMENTS_DIR)):
            if not fname.endswith(".json"):
                continue
            with open(os.path.join(DOCUMENTS_DIR, fname), "r") as f:
                docs = json.load(f)
            if isinstance(docs, list):
                r = await eng().ingest_jsonl(docs, tenant_id=tenant)
                total += len(r)
    return ReloadResponse(status="ok", tenant_id=tenant, documents_loaded=total,
                           files_loaded=sorted(os.listdir(DOCUMENTS_DIR)) if os.path.exists(DOCUMENTS_DIR) else [])

# ─── Stats ───────────────────────────────────────────────────────────

@_register("get", "/stats")
async def stats():
    e = eng()
    return {"global": e.get_global_stats(), "tenants": e.list_tenants(),
            "uptime": round(time.time() - start_time, 2)}

# ─── Include router ─────────────────────────────────────────────────

app.include_router(api)

# ─── Main ─────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("RAG_API_PORT", "8188"))
    host = os.getenv("RAG_API_HOST", "0.0.0.0")
    uvicorn.run("main:app", host=host, port=port, log_level="info")

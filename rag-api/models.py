"""
Pydantic models for RAG API (multi-tenant) request/response schemas.
"""

from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any


# ─── Tenant / Auth ───────────────────────────────────────────────────

class TenantInfo(BaseModel):
    """Tenant information."""
    tenant_id: str
    documents_count: int
    chunks_count: int
    queries_total: int
    cache_hits: int


class TenantListResponse(BaseModel):
    """List of tenants."""
    tenants: List[TenantInfo]
    total: int


# ─── Ask ──────────────────────────────────────────────────────────────

class AskRequest(BaseModel):
    """POST /v1/{tenant_id}/ask"""
    query: str = Field(..., min_length=1, max_length=2000, description="คำถาม")
    language: str = Field("th", description="ภาษา: th, en, my, km, lo")
    top_k: Optional[int] = Field(None, ge=1, le=20)
    stream: Optional[bool] = Field(False, description="Future: streaming response")


class AskResponse(BaseModel):
    """Response from /ask endpoint."""
    answer: str
    tenant_id: str = ""
    from_cache: bool = False
    sources: List[Dict[str, Any]] = Field(default_factory=list)
    context_used: bool = False
    stats: Dict[str, Any] = Field(default_factory=dict)


# ─── Knowledge Base ──────────────────────────────────────────────────

class DocumentItem(BaseModel):
    """A single document item for ingestion."""
    id: Optional[str] = Field(None, description="Auto-generated if not provided")
    title: str = Field(..., min_length=1, max_length=500)
    content: str = Field(..., min_length=1)
    category: str = ""
    tags: List[str] = []
    metadata: Dict[str, Any] = {}


class IngestRequest(BaseModel):
    """POST /v1/{tenant_id}/ingest"""
    documents: List[DocumentItem] = Field(
        ..., min_length=1, max_length=100,
        description="Documents to ingest (max 100 per request)"
    )


class IngestItem(BaseModel):
    """Result of ingesting one document."""
    doc_id: str
    title: str
    chunks: int
    status: str = "ok"


class IngestResponse(BaseModel):
    """Response from /ingest."""
    status: str = "ok"
    tenant_id: str = ""
    total_docs: int = 0
    total_chunks: int = 0
    results: List[Dict[str, Any]] = Field(default_factory=list)


class DocumentResponse(BaseModel):
    """A document as returned by list/detail endpoints."""
    id: str
    title: str
    content_preview: str = ""
    category: str = ""
    tags: List[str] = []
    chunks_count: int = 0


class DocumentListResponse(BaseModel):
    """List of documents in a tenant's KB."""
    tenant_id: str = ""
    documents: List[DocumentResponse]
    total: int


# ─── Search ──────────────────────────────────────────────────────────

class SearchRequest(BaseModel):
    """POST /v1/{tenant_id}/search"""
    query: str = Field(..., min_length=1, max_length=2000)
    top_k: int = Field(5, ge=1, le=20)


class SearchResult(BaseModel):
    """A single search result."""
    doc_id: str
    content: str
    similarity: float
    title: str = ""


class SearchResponse(BaseModel):
    """Response from /search."""
    results: List[SearchResult]
    total: int = 0
    tenant_id: str = ""


# ─── Health ───────────────────────────────────────────────────────────

class HealthResponse(BaseModel):
    """GET /health"""
    status: str = "ok"
    service: str = "tiktok-ai-bridge"
    version: str = "0.2.0"
    tenants: int = 0
    total_documents: int = 0
    total_chunks: int = 0
    queries_total: int = 0
    cache_hits: int = 0
    uptime: float = 0.0


# ─── Reload ──────────────────────────────────────────────────────────

class ReloadResponse(BaseModel):
    """POST /v1/{tenant_id}/reload"""
    status: str = "ok"
    tenant_id: str = ""
    documents_loaded: int = 0
    chunks_created: int = 0
    files_loaded: List[str] = Field(default_factory=list)


# ─── Delete ──────────────────────────────────────────────────────────

class DeleteResponse(BaseModel):
    """DELETE /v1/{tenant_id}/documents/{doc_id}"""
    status: str = "ok"
    tenant_id: str = ""
    document_id: str = ""
    chunks_removed: int = 0

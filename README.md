# TikTok AI Bridge

Multi-tenant RAG Service for AI Live Streaming + Mini Apps.

## Architecture

```
┌─────────────────────────────────────────────┐
│          Business OS Gateway                 │
└──────────────────┬──────────────────────────┘
                   │
    ┌──────────────┼──────────────┐
    │              │              │
┌───▼────┐  ┌─────▼─────┐  ┌────▼────┐
│ TikTok │  │ Mini App  │  │ Mini    │
│ Live   │  │ A         │  │ App B   │
└───┬────┘  └─────┬─────┘  └────┬────┘
    │              │              │
    └──────────────┼──────────────┘
                   │ POST /v1/{tenant}/ask
          ┌────────▼────────┐
          │  RAG API Service │
          │  port 8188       │
          │  Mistral LLM     │
          │  Multi-tenant KB │
          └─────────────────┘
```

## Quick Start

```bash
# Start
pm2 start ecosystem.config.js

# Check health
curl http://localhost:8188/health

# Ask (default tenant)
curl -X POST http://localhost:8188/ask \
  -H "Content-Type: application/json" \
  -d '{"query": "ค่าแรงขั้นต่ำเท่าไหร่", "language": "th"}'

# Ask (specific tenant)
curl -X POST http://localhost:8188/v1/tiktok/ask \
  -H "Content-Type: application/json" \
  -d '{"query": "สวัสดี", "language": "th"}'

# Ingest documents
curl -X POST http://localhost:8188/v1/tiktok/ingest \
  -H "Content-Type: application/json" \
  -d '{"documents": [{"title": "Test", "content": "Hello world"}]}'

# List documents
curl http://localhost:8188/v1/tiktok/documents

# Delete document
curl -X DELETE http://localhost:8188/v1/tiktok/documents/doc-id
```

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Service health |
| GET | `/v1/tenants` | List all tenants |
| POST | `/v1/{tenant}/ask` | RAG query → LLM answer |
| POST | `/v1/{tenant}/search` | Pure vector search |
| POST | `/v1/{tenant}/ingest` | Ingest documents |
| GET | `/v1/{tenant}/documents` | List documents |
| DELETE | `/v1/{tenant}/documents/{id}` | Delete document |
| POST | `/v1/{tenant}/reload` | Reload from JSON files |

## Tech Stack

- **LLM**: Mistral API (`mistral-small-latest`)
- **Embeddings**: Mistral API (`mistral-embed`, 1024-dim)
- **Vector Store**: In-memory numpy cosine similarity
- **Framework**: FastAPI + PM2
- **No GPU needed** — everything via API calls

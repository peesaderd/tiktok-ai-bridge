"""
Auth middleware for RAG API.
Simple API key authentication — keys stored in .env

Usage:
  X-API-Key: <key>  in request header
  Maps to tenant_id automatically
"""

import os
import hmac
from typing import Dict, Optional
from fastapi import HTTPException, Security
from fastapi.security import APIKeyHeader

api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


def load_api_keys() -> Dict[str, str]:
    """
    Load API keys from environment.
    Format: RAG_API_KEYS='{"tenant_a":"key123","tenant_b":"key456"}'
    Or use single master key: RAG_MASTER_KEY='master123'
    """
    keys_str = os.getenv("RAG_API_KEYS", "{}")
    try:
        import json
        keys = json.loads(keys_str)
    except json.JSONDecodeError:
        keys = {}

    # Master key (access all tenants)
    master = os.getenv("RAG_MASTER_KEY", "")
    if master:
        keys["__master__"] = master

    return keys


def get_tenant_from_key(api_key: str) -> Optional[str]:
    """
    Look up tenant_id by API key.
    Returns None if key is invalid.
    """
    if not api_key:
        return None

    keys = load_api_keys()

    # Check if it's the master key
    master = keys.get("__master__")
    if master and hmac.compare_digest(api_key, master):
        return "__master__"

    # Look up in tenant keys
    for tenant_id, key in keys.items():
        if tenant_id != "__master__" and hmac.compare_digest(api_key, key):
            return tenant_id

    return None


def find_tenant_by_name(name: str) -> Optional[str]:
    """Find tenant_id by name or return as-is if it exists."""
    keys = load_api_keys()
    for tenant_id in keys:
        if tenant_id == name or tenant_id == "__master__":
            return tenant_id
    return name  # Allow any tenant name if no keys configured


async def verify_api_key(
    api_key: str = Security(api_key_header),
) -> str:
    """
    Dependency: verify API key and return tenant_id.
    If no keys configured, allows all requests.
    """
    keys = load_api_keys()

    # No keys configured = open access
    if not keys or keys == {"__master__": ""}:
        return "__open__"

    if not api_key:
        raise HTTPException(status_code=401, detail="Missing X-API-Key header")

    tenant = get_tenant_from_key(api_key)
    if tenant is None:
        raise HTTPException(status_code=403, detail="Invalid API key")

    return tenant

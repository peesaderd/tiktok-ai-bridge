#!/bin/bash
set -a
source /opt/tiktok-ai-bridge/.env
set +a
cd /opt/tiktok-ai-bridge/rag-api
exec /opt/tiktok-ai-bridge/venv/bin/python3 main.py

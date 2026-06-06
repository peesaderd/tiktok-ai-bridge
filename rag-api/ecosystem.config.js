// RAG API — PM2 Ecosystem Config
const path = require('path');
const BASE = '/opt/tiktok-ai-bridge';

module.exports = {
  apps: [{
    name: 'tiktok-ai-rag',
    script: BASE + '/rag-api/main.py',
    interpreter: BASE + '/venv/bin/python3',
    env: {
      RAG_API_PORT: '8188',
      RAG_API_HOST: '0.0.0.0',
      LLM_PROVIDER: 'deepseek',
      LLM_MODEL: 'deepseek-chat',
      LLM_TEMPERATURE: '0.3',
      LLM_MAX_TOKENS: '512',
      EMBEDDING_PROVIDER: 'openai',
      EMBEDDING_MODEL: 'text-embedding-3-small',
      RAG_TOP_K: '5',
      DOCUMENTS_DIR: BASE + '/documents',
    },
    max_memory_restart: '512M',
    autorestart: true,
    error_file: BASE + '/logs/rag-error.log',
    out_file: BASE + '/logs/rag-out.log',
    merge_logs: true,
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    watch: false,
    restart_delay: 3000,
    max_restarts: 10,
  }]
};

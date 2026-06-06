// TikTok AI Bridge — Global PM2 Ecosystem
// Run: pm2 start ecosystem.config.js
const BASE = '/opt/tiktok-ai-bridge';

module.exports = {
  apps: [
    {
      name: 'tiktok-ai-rag',
      script: BASE + '/rag-api/main.py',
      interpreter: BASE + '/venv/bin/python3',
      env: {
        RAG_API_PORT: '8188',
        RAG_API_HOST: '0.0.0.0',
        LLM_PROVIDER: 'mistral',
        LLM_MODEL: 'mistral-small-latest',
        EMBEDDING_PROVIDER: 'mistral',
        EMBEDDING_MODEL: 'mistral-embed',
        DOCUMENTS_DIR: BASE + '/documents',
      },
      max_memory_restart: '512M',
      autorestart: true,
      error_file: BASE + '/logs/rag-error.log',
      out_file: BASE + '/logs/rag-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      watch: false,
      restart_delay: 3000,
      max_restarts: 10,
    },
    {
      name: 'tiktok-ai-chat',
      script: BASE + '/tiktok-chat/listener.py',
      interpreter: BASE + '/venv/bin/python3',
      env: {
        TIKTOK_USERNAME: '@your_username',
        RAG_API_URL: 'http://localhost:8188',
        OBS_WS_PORT: '8190',
        AUTO_REPLY_ENABLED: 'false',
      },
      max_memory_restart: '256M',
      autorestart: true,
      error_file: BASE + '/logs/chat-error.log',
      out_file: BASE + '/logs/chat-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      watch: false,
      restart_delay: 5000,
      max_restarts: 10,
    },
  ]
};

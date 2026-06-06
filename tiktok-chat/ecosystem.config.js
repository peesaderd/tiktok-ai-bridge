// TikTok Chat Listener — PM2 Ecosystem Config
const BASE = '/opt/tiktok-ai-bridge';

module.exports = {
  apps: [{
    name: 'tiktok-ai-chat',
    script: BASE + '/tiktok-chat/listener.py',
    interpreter: BASE + '/venv/bin/python3',
    env: {
      TIKTOK_USERNAME: '@your_username',
      RAG_API_URL: 'http://localhost:8188',
      OBS_WS_PORT: '8190',
      AUTO_REPLY_ENABLED: 'false',
      AUTO_REPLY_COOLDOWN: '10',
    },
    max_memory_restart: '256M',
    autorestart: true,
    error_file: BASE + '/logs/chat-error.log',
    out_file: BASE + '/logs/chat-out.log',
    merge_logs: true,
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    watch: false,
    restart_delay: 5000,
    max_restarts: 10,
  }]
};

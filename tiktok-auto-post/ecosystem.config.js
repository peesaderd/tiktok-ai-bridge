{
  "apps": [
    {
      "name": "tiktok-auto-post",
      "script": "server.js",
      "cwd": "/opt/tiktok-ai-bridge/tiktok-auto-post",
      "env": {
        "PORT": 8192,
        "NODE_ENV": "production"
      },
      "max_restarts": 5,
      "restart_delay": 5000
    }
  ]
}

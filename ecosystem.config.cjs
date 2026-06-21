// PM2 生产进程管理器配置
// 安装: npm install -g pm2
// 启动: pm2 start ecosystem.config.js
// 保存: pm2 save && pm2 startup

module.exports = {
  apps: [{
    name: 'hhoyu',
    script: 'server/index.js',
    cwd: __dirname,
    instances: 1,                    // 单实例 (SQLite 不支持多进程写入)
    exec_mode: 'fork',
    autorestart: true,
    watch: false,
    max_memory_restart: '512M',
    env: {
      NODE_ENV: 'production',
      PORT: 3000,
      CORS_ORIGIN: 'https://www.hhoyu.com,https://hhoyu.com',
      BASE_URL: 'https://www.hhoyu.com',
      // GPU 云服务器可改为 'h264_nvenc'；失败时后台会自动回退 libx264
      MEDIA_VIDEO_ENCODER: 'libx264',
      MEDIA_VIDEO_TIMEOUT_MS: '1800000',
      AI_TEXT_PROVIDER: 'openai',
      AI_IMAGE_PROVIDER: 'volcengine',
      AI_PROVIDER_TIMEOUT_MS: '45000'
      // Provider API keys must be injected by the deployment environment.
    },
    error_file: 'logs/pm2-error.log',
    out_file: 'logs/pm2-out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    merge_logs: true,
    // 优雅关闭: 先发 SIGTERM，10 秒后强制 SIGKILL
    kill_timeout: 10000,
    wait_ready: false,
    listen_timeout: 5000
  }]
}

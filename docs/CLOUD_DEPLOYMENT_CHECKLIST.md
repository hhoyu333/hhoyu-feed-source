# HHOYU Cloud Deployment Checklist

Use this checklist before and after updating `www.hhoyu.com`.

## Before Deploy

- Build locally: `npm run build`
- Check backend syntax:
  - `node -c server/index.js`
  - `node -c server/routes/im.js`
  - `node -c server/routes/imaging.js`
- Confirm browser medical imaging scope:
  - Browser page only prompts users to download the desktop client.
  - Heavy DICOM / CBCT viewing stays in Electron desktop.
- Do not commit or copy secrets into notes, logs, or reports.
- Never deploy local runtime data to the cloud:
  - `server/data.db`
  - `server/data.db-wal`
  - `server/data.db-shm`
  - `server/uploads/`
  - `server/private-uploads/`
  - `.env`

## Cloud Backup

Create a timestamped backup before replacing files:

```bash
cd /home/agentuser/twitter-feed
mkdir -p /home/agentuser/backups
tar -czf /home/agentuser/backups/hhoyu-predeploy-$(date +%Y%m%d-%H%M%S).tgz \
  dist src server package.json package-lock.json ecosystem.config.cjs .env
```

## Deploy

- Sync `dist` and matching source files together.
- Keep cloud `src` aligned with the deployed `dist`; do not leave old source behind after replacing the runtime bundle.
- Deploy server code only. Do not copy local SQLite databases or upload directories over cloud production data.
- Recommended package command:

```bash
tar -czf hhoyu-cloud-deploy.tgz \
  --exclude='server/data.db' \
  --exclude='server/data.db-wal' \
  --exclude='server/data.db-shm' \
  --exclude='server/uploads' \
  --exclude='server/private-uploads' \
  --exclude='.env' \
  dist src server docs public package.json package-lock.json ecosystem.config.cjs .env.example vite.config.js index.html
```

- If backend files changed, restart PM2:

```bash
sudo -u agentuser PM2_HOME=/home/agentuser/.pm2 pm2 restart hhoyu --update-env
```

## After Deploy

- Check permissions:
  - `.env` must be `600`.
- Check service health:
  - `curl -fsS -I http://127.0.0.1:3000/`
  - `curl -fsS -I https://www.hhoyu.com/`
- Check PM2:
  - `sudo -u agentuser PM2_HOME=/home/agentuser/.pm2 pm2 list`
  - `sudo -u agentuser PM2_HOME=/home/agentuser/.pm2 pm2 logs hhoyu --lines 80 --nostream`
- Check that browser `/dicom` only shows the desktop download prompt.
- Check IM:
  - Send a text message.
  - Send a material card or STL/file attachment.
  - Confirm private attachment URLs cannot be opened by unrelated users.

## Production Notes

- Keep `PUSH_NOTIFICATIONS_ENABLED=false` unless valid VAPID keys are configured.
- Keep old direct medical-case-to-DM routes disabled; medical screenshots and STL files should flow through the material library first.

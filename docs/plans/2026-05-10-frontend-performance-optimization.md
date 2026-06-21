# Frontend Performance Optimization Plan

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Reduce SPA load time on mobile by splitting vendor code, enabling Brotli on Caddy, and eliminating unnecessary code from the main bundle.

**Architecture:** Three independent workstreams: (1) Vite manualChunks to extract react/react-dom + browser-image-compression into separate vendor files, (2) Brotli encoding in Caddy for better compression than zstd, (3) remove server-side caching duplication in express.static.

**Bundle Targets (before → after):**
| File | Before | After (estimated) |
|---|---|---|
| Main JS (index-*.js) | 203 KB → ~130 KB (React extracted) | |
| Vendor (react, react-dom, react-hook-form) | 0 KB (embedded) → ~70 KB (separate, immutable cache) | |
| browser-image-compression | 52 KB (separate chunk, OK) → stays separate | |
| CSS | 43 KB → unchanged | |

**Tech Stack:** Vite (build), Tailwind (CSS), React 18, Node.js (server), Caddy (reverse proxy)

---

### Task 1: Vite config — add manualChunks for vendor splitting

**Objective:** Split React and large third-party deps out of the main bundle into a stable vendor chunk that gets cached forever.

**Files:**
- Modify: `~/twitter-feed/vite.config.js` (full rewrite)

**What to do:**

Read current `~/twitter-feed/vite.config.js`, then rewrite it to add:

```js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          // React runtime — rarely changes, great for long-term cache
          vendor: ['react', 'react-dom', 'react-hook-form'],
          // Browser image compression — only needed on post creation, not feed
          compression: ['browser-image-compression'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/uploads': 'http://localhost:3000',
      '/socket.io': {
        target: 'ws://localhost:3000',
        ws: true,
      },
    },
    allowedHosts: ['.loca.lt'],
  },
})
```

**Verification:**
```bash
cd ~/twitter-feed && npm run build 2>&1
```
After build, check that these files exist in `dist/assets/`:
- `vendor-*.js` (should be ~70 KB)
- `index-*.js` (should be ~130 KB, down from 203 KB)
- `compression-*.js` (should be ~52 KB)

Run: `ls -lh dist/assets/ | grep -E 'vendor|index|compression' | head -5`

---

### Task 2: Install brotli package for Caddy and add brotli encoding

**Objective:** Enable Brotli compression in Caddy for better compression ratios than zstd. Brotli typically achieves 20-25% better compression on JS/CSS than gzip/zstd.

**Files:**
- Modify: `/etc/caddy/Caddyfile`

**Steps:**

1. Check if brotli is available:
```bash
sudo caddy list-modules | grep brotli
```

2. If brotli is NOT listed as a module, install a Caddy build with brotli support:
```bash
# Install xcaddy
go install github.com/caddyserver/xcaddy/cmd/xcaddy@latest
# Build Caddy with brotli
~/go/bin/xcaddy build --with github.com/caddyserver/ngbrotli
# Replace system Caddy
sudo systemctl stop caddy
sudo cp ./caddy /usr/bin/caddy
sudo systemctl start caddy
```

3. Read current `/etc/caddy/Caddyfile`, change the encode directive:
```
# Before:
encode zstd gzip

# After:
encode brotli zstd gzip
```

4. Verify:
```bash
curl -sI -H "Accept-Encoding: br" https://hhoyu.com/assets/index-*.js | grep -i content-encoding
# Expected: content-encoding: br
```

---

### Task 3: Remove duplicate cache-control headers from Express static middleware

**Objective:** Caddy already sets `Cache-Control: public, max-age=31536000, immutable` for static assets. The Express server's `express.static` also adds its own `Cache-Control: public, max-age=0` header, creating a duplicate. Clean this up.

**Files:**
- Read: `~/twitter-feed/server/index.js` lines around 1613
- Modify: `~/twitter-feed/server/index.js`

**What to do:**

Find and read `app.use(express.static(...))` at line 1613 of `~/twitter-feed/server/index.js`.

Change the static middleware call to suppress the default max-age=0 from Express:

```js
app.use(express.static(path.join(__dirname, '..', 'dist'), {
  index: false,
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  },
}))
```

**Verification:**
```bash
curl -sI https://hhoyu.com/assets/index-Di5v1_0D.js | grep -i cache-control
# Expected: only ONE Cache-Control header with max-age=31536000
```

Note: The exact hash will have changed after the rebuild in Task 1. Use the actual hash from the new build.

---

### Task 4: Build, deploy, and verify

**Objective:** Rebuild the frontend, restart the server, and verify everything works end-to-end.

**Steps:**

1. Rebuild:
```bash
cd ~/twitter-feed && npm run build 2>&1
```

2. Verify the new build files:
```bash
ls -lh dist/assets/ | grep -E 'vendor|index|compression'
```

3. Restart the server (find PID and restart):
```bash
# Find the server process
ps aux | grep "server/index.js" | grep -v grep

# Kill and restart
pkill -f "node /home/agentuser/twitter-feed/server/index.js" || true
cd ~/twitter-feed && node server/index.js &
```

Wait 2 seconds, then verify:
```bash
curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/
curl -s -o /dev/null -w "%{http_code}" https://hhoyu.com/assets/vendor-*.js
curl -s -o /dev/null -w "%{http_code}" https://hhoyu.com/
```

4. Final bundle size check:
```bash
cd ~/twitter-feed && find dist/assets/ -name '*.js' -exec ls -lh {} \; | awk '{print $5, $9}'
```

Expected result:
- `vendor-*.js`: ~70 KB
- `index-*.js`: ~130 KB (down from 203 KB!)
- `compression-*.js`: ~52 KB (unchanged)
- Total main-thread JS: 130 KB + 70 KB = 200 KB (same total, but vendor is cacheable separately)
- With Brotli compression: combined ~60-70 KB over the wire

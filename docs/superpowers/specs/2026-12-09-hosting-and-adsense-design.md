# Moshpit Free Hosting & AdSense Monetization Design

**Date:** 2026-12-09
**Status:** Approved

## 1. Hosting (`Dockerfile`, `.dockerignore`, `render.yaml`)
- `Dockerfile`: `node:22-slim` with `python3`, `ffmpeg`, `ca-certificates`, `curl`, and `yt-dlp` installed; builds client + server (`npm run build`) and runs `npm start` on `PORT` (default `3000`).
- `render.yaml`: Render free-tier Docker web service blueprint with `/api/health` check and `VITE_ADSENSE_*` / `ALLOWED_ORIGIN` env vars.

## 2. Server Origin & Proxy (`server/index.ts`)
- Enable `app.set('trust proxy', 1)` for Render/Koyeb reverse proxies.
- Allow same-host `Origin` headers (matching `req.headers.host` or `process.env.ALLOWED_ORIGIN`) in addition to localhost/LAN origins for both CORS and `WebSocketServer` `verifyClient`.

## 3. Google AdSense (`src/components/AdBanner.tsx`, `public/ads.txt`, `App.tsx`, `RoomWorkspace.tsx`)
- `AdBanner`: Loads `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=...` once when `VITE_ADSENSE_CLIENT` and `slot` are configured; renders a subtle, non-intrusive placeholder in unconfigured/dev mode.
- Placements: Landing page (`App.tsx`) below the Create/Join card, and inside the `Up Next / Discover` window in `RoomWorkspace.tsx`.

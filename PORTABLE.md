# Moshpit — Portable Host & Standalone App Guide

Moshpit runs as a single self-contained Node.js server that serves the web app, WebSocket clock synchronization, QR room invites, and local YouTube audio caching over your WiFi / LAN.

---

## Prerequisites

- **Node.js (v18+ / LTS)** — [https://nodejs.org/](https://nodejs.org/)
- **Optional (for YouTube search & audio download):**
  - `yt-dlp`
  - `ffmpeg`

---

## Running the Portable Host

### Windows
1. Double-click **`Start-Moshpit.bat`** in the `lan-Moshpit` folder.
2. On first run, it installs dependencies (if needed) and builds `dist/` and `dist-server/`.
3. Your default browser will open **`http://localhost:3000`** automatically.
4. The terminal prints your **Primary LAN URL** (e.g., `http://192.168.1.42:3000`) — share this or scan the in-app **Invite WiFi/LAN** QR code from other devices.

> **Windows Firewall:** When prompted by Windows Defender Firewall, allow Node.js on **Private networks** so phones and other computers on the same WiFi can connect.

### macOS
1. First time only, make the launcher executable in Terminal:
   ```bash
   chmod +x Start-Moshpit.command
   ```
2. Double-click **`Start-Moshpit.command`** (if macOS Gatekeeper warns about an unidentified developer, **Right-click → Open**).
3. Your default browser will open **`http://localhost:3000`** automatically.

> **macOS Firewall:** If **System Settings → Network → Firewall** is enabled, allow incoming connections for `node`.

### Custom Port
By default, the server listens on port `3000`. To use another port:
- **Windows (PowerShell):** `$env:PORT=4000; npm start`
- **macOS / Linux:** `PORT=4000 npm start`

---

## Installing as a Standalone App (PWA)

Once the host is running, any device on your WiFi can install Moshpit as a standalone app (no browser address bar):

### iOS (iPhone / iPad)
1. Open the LAN URL in **Safari** (must be Safari, not an in-app browser).
2. Tap the **Share** button (square with upward arrow).
3. Scroll down and tap **Add to Home Screen**.
4. Tap **Add** — launch **Moshpit** from your Home Screen.

### Android
1. Open the LAN URL in **Chrome**.
2. Click the **Install** button inside Moshpit (or open Chrome's **`⋮`** menu → **Install app** / **Add to Home screen**).
3. Confirm **Install**.

### macOS
- **Safari:** Open the URL in Safari → menu bar **File → Add to Dock...**
- **Chrome / Edge:** Click the **Install** button inside Moshpit (or the install icon in the right side of the address bar).

### Windows
- **Microsoft Edge / Google Chrome:** Open `http://localhost:3000` (or the LAN URL) → click the **Install** button inside Moshpit (or the install icon in the address bar) → **Install**.

---

## Troubleshooting

- **Other devices cannot connect:** Ensure all devices are on the same WiFi/LAN (not a guest network with client isolation) and port `3000` is allowed through the host's firewall.
- **No sound on iPhone/iPad:** Tap the **Tap to Enable Audio** / play button after joining, and check that the physical Silent/Ring switch or volume is not muted.
- **YouTube playback fails:** Verify `yt-dlp` and `ffmpeg` are installed and available in your system `PATH` (the server prints their status on startup).

# Moshpit Apple Spatial & Reactive UI Design

**Date:** 2026-12-09
**Status:** Approved

## Overview
Unify Moshpit on an Apple Music / VisionOS-inspired dark obsidian glass aesthetic (`#050507` / `#09090b` + `#fa243c` crimson) with:
1. **60fps Audio-Reactive Mesh Canvas (`ReactiveMeshCanvas.tsx`):** Smooth radial gradient orbs driven by `getFrequencyBins` when playing.
2. **3D Perspective Artwork:** Mouse-reactive `perspective(800px) rotateY/rotateX` album art in the Now Playing window.
3. **Movable, Resizable & Resettable Windows (`FloatingWindow.tsx`):**
   - Clean, aligned default layout on desktop (`lg+`).
   - Every window can be dragged by its header handle and resized from its bottom-right corner handle, with `{ x, y, w, h }` persisted in `localStorage`.
   - **Reset Layout** button in the top bar restores default positions and sizes.
   - Mobile (`< lg`) renders a clean, scrollable stacked layout.
4. **Apple Music Sing-Style `LiveLyricsPanel.tsx`:** Dark translucent glass with glowing active lyric line and softly dimmed inactive lines.

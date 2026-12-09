# Moshpit Discover Page Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the static, livestream-broken Discover tab with a queue-reactive, instant-play-capable Discover experience.

**Architecture:** Share `DiscoverResponse` and `autoPlay` types in `shared/protocol.ts`; index `.cache/audio/index.json` and fetch YouTube Mix/Radio (`RD<seedId>`) in `server/youtube.ts`; support `autoPlay` in `server/roomManager.ts` and query params in `server/index.ts`; and rebuild `DiscoverTab.tsx` + `RoomWorkspace.tsx` + `useLanRoom.ts` with "Because You're Playing", "Instant Play (Cached)", Mood/Trending shelves, and 1-click Play Now / + Queue.

**Tech Stack:** TypeScript, React 19, Tailwind CSS v4, Express, WebSocket (`ws`), `yt-dlp`.

---

### Task 1: Shared Protocol Updates
**Files:**
- Modify: `shared/protocol.ts`

- [ ] Add `isCached?: boolean` to `YouTubeSearchResult`.
- [ ] Add `autoPlay?: boolean` to `ADD_YOUTUBE` in `ClientMessage`.
- [ ] Export `DiscoverCategory`, `DISCOVER_CATEGORIES`, and `DiscoverResponse` from `shared/protocol.ts`.

### Task 2: Cached Track Index & Queue-Aware Radio in `server/youtube.ts`
**Files:**
- Modify: `server/youtube.ts`

- [ ] Load/save `.cache/audio/index.json` (`recordCachedTrack`, `getCachedDiscoverTracks`, sync with `pruneAudioCacheIfNeeded`).
- [ ] Remove 24/7 livestreams (`jfKfPfyJRdk`, `5yx6BWlEVcY`, `DWcJFNfaw9c`, `4xDzrJKXOOY`) from curated fallbacks and remove `CURATED_MIXES`.
- [ ] Implement `fetchRelatedForTrack(seedId, seedTitle, seedArtist, excludeIds)` using `https://www.youtube.com/playlist?list=RD${seedId}` with `ytsearch10` fallback, filtering out `durationSeconds <= 0` and `excludeIds`, cached for 5 minutes.
- [ ] Update `getDiscoverSuggestions(options)` to return `{ category, seedTitle, relatedSongs, cachedSongs, songs, source, cachedAt }` with `isCached` tags.

### Task 3: Server Endpoint & `autoPlay` Support
**Files:**
- Modify: `server/index.ts`
- Modify: `server/roomManager.ts`

- [ ] Update `GET /api/discover` in `server/index.ts` to pass `category`, `seedId`, `seedTitle`, `seedArtist`, and `exclude` to `getDiscoverSuggestions`.
- [ ] Update `ADD_YOUTUBE` in `server/roomManager.ts` to call `this.scheduleTrackPlay(room, source.id, 0)` when `msg.autoPlay === true`.

### Task 4: Frontend `useLanRoom`, `RoomWorkspace`, and `DiscoverTab`
**Files:**
- Modify: `src/features/sync/hooks/useLanRoom.ts`
- Modify: `src/features/sync/components/RoomWorkspace.tsx`
- Modify: `src/features/sync/components/DiscoverTab.tsx`

- [ ] Update `addYouTube(queryOrUrl, metadataHint?, autoPlay?)` in `useLanRoom.ts`.
- [ ] Pass `activeTrack`, `queuedTrackIds`, `onAddTrack`, and `onPlayNow` from `RoomWorkspace.tsx` to `DiscoverTab`.
- [ ] Rebuild `DiscoverTab.tsx` with `For You` / Mood pills, "Because You're Playing \<Track\>" cards, "Instant Play (Ready on Host)" shelf, Mood/Trending list, `⚡ Instant` badges, 1-click **Play Now** + **+ Queue** buttons, and skeleton loaders.

### Task 5: Verify & Restart Server
- [ ] Run `npm run typecheck` and `npm run build`.
- [ ] Restart the running Moshpit server on port 3000 with the new build.

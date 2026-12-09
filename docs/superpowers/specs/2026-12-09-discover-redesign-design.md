# Moshpit Discover Page Redesign

**Date:** 2026-12-09
**Status:** Approved

## Goal
Replace the static, livestream-broken Discover tab with a queue-reactive, instant-play-capable Discover experience inspired by Apple Music.

## Architecture & Data Flow

### 1. Shared Protocol (`shared/protocol.ts`)
- Extend `YouTubeSearchResult` with optional `isCached?: boolean`.
- Extend `ADD_YOUTUBE` client message with optional `autoPlay?: boolean`.
- Define `DiscoverResponse` (shared between server and client):
  - `category`: `DiscoverCategory` (`'all' | 'lofi' | 'party' | 'focus' | 'workout' | 'hindi' | 'indie'`)
  - `seedTitle?: string`
  - `relatedSongs: YouTubeSearchResult[]`
  - `cachedSongs: YouTubeSearchResult[]`
  - `songs: YouTubeSearchResult[]`
  - `source: 'youtube' | 'curated'`
  - `cachedAt: number`

### 2. Backend (`server/youtube.ts`, `server/roomManager.ts`, `server/index.ts`)
- **Cached Track Index (`.cache/audio/index.json`):**
  - Store metadata (`youtubeId`, `title`, `artist`, `durationSeconds`, `thumbnailUrl`, `cachedAt`) whenever `downloadYouTubeAudio` downloads or serves a cached track.
  - Load on startup and prune alongside `pruneAudioCacheIfNeeded()`.
  - `getCachedDiscoverTracks(excludeIds)` returns cached tracks whose audio files exist on disk, sorted by `cachedAt` descending, excluding any IDs in `excludeIds`, tagged with `isCached: true`.
- **Queue-Aware Radio (`fetchRelatedForTrack`):**
  - Accepts `seedId`, `seedTitle`, `seedArtist`, `excludeIds`.
  - Queries YouTube Mix/Radio `https://www.youtube.com/playlist?list=RD${seedId}` with `yt-dlp --flat-playlist --dump-json --no-warnings --playlist-end 15`, filtering out livestreams (`durationSeconds <= 0`) and `excludeIds`.
  - Falls back to `ytsearch10:${seedArtist} ${seedTitle} mix` if the Mix playlist yields fewer than 4 playable tracks.
  - Caches results per `seedId` for 5 minutes.
- **Livestream Removal:**
  - Remove 24/7 livestreams (`jfKfPfyJRdk`, `5yx6BWlEVcY`, `4xDzrJKXOOY`) from curated data so every playable item is finite-duration.
- **Auto-Play Support (`roomManager.ts`):**
  - When `ADD_YOUTUBE` includes `autoPlay: true`, call `this.scheduleTrackPlay(room, source.id, 0)` immediately after adding `source` to `room.audioSources`.
- **Endpoint (`server/index.ts`):**
  - `GET /api/discover` parses `category`, `seedId`, `seedTitle`, `seedArtist`, and `exclude` (comma-separated YouTube IDs) and returns `DiscoverResponse`.

### 3. Frontend (`src/features/sync/components/DiscoverTab.tsx`, `RoomWorkspace.tsx`, `useLanRoom.ts`)
- **`useLanRoom.ts`:** Update `addYouTube(queryOrUrl, metadataHint?, autoPlay?)`.
- **`RoomWorkspace.tsx`:** Pass `activeTrack`, `queuedTrackIds` (memoized `string[]`), `onAddTrack={room.addYouTube}`, and `onPlayNow` (calls `room.addYouTube(url, hint, true)` or `room.playTrack(hint.youtubeId, 0)` if already queued) to `DiscoverTab`.
- **`DiscoverTab.tsx`:**
  - Category pills: `For You` (`all`), `Party`, `Lofi`, `Focus`, `Workout`, `Hindi`, `Indie`.
  - **Section 1 — "Because You're Playing \<Track\>"** (shown when `relatedSongs.length > 0`): 2-column glass cards with artwork, artist, duration, `⚡ Instant` badge when `isCached`, **Play Now**, and **+ Queue** buttons.
  - **Section 2 — "Instant Play (Ready on Host)"** (shown when `cachedSongs.length > 0`): compact horizontal/grid shelf of locally cached tracks for 0ms start.
  - **Section 3 — Mood / Trending Picks**: clean track rows with `⚡ Instant` badge when cached, **Play Now**, and **+ Queue** buttons, plus skeleton loading placeholders.

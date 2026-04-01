const express = require('express');
const router = express.Router();
const claudeDj = require('../services/claude-dj');
const spotify = require('../services/spotify-client');

// POST /api/dj - Get DJ recommendations and resolve to Spotify tracks
router.post('/', async (req, res) => {
  try {
    const { workContext, mood, sessionDuration, recentTracks } = req.body;

    if (!workContext) {
      return res.status(400).json({ error: 'Tell me what you\'re working on' });
    }

    // Detect if user is requesting a specific song — skip dedup for first track
    const directRequest = /\b(play|put on|queue|i want to hear|listen to)\b/i.test(workContext);

    // Determine time of day
    const hour = new Date().getHours();
    let timeOfDay;
    if (hour < 6) timeOfDay = 'late night';
    else if (hour < 10) timeOfDay = 'early morning';
    else if (hour < 12) timeOfDay = 'morning';
    else if (hour < 14) timeOfDay = 'early afternoon';
    else if (hour < 17) timeOfDay = 'afternoon';
    else if (hour < 20) timeOfDay = 'evening';
    else timeOfDay = 'night';

    // Get recommendations from Claude
    const recs = await claudeDj.getRecommendations({
      workContext,
      mood: mood || 'unknown',
      timeOfDay,
      sessionDuration,
      recentTracks: recentTracks || [],
    });

    // Build a set of recently played for server-side dedup
    const recentSet = new Set(
      (recentTracks || []).map(t => `${t.artist}|||${t.title}`.toLowerCase())
    );

    // Resolve each track on Spotify, skipping repeats
    const resolved = [];
    for (let i = 0; i < recs.playlist.length; i++) {
      const track = recs.playlist[i];
      try {
        // Try exact search first
        let query = `track:${track.title} artist:${track.artist}`;
        let data = await spotify.searchTracks(query, 1);
        let found = data.tracks?.items?.[0];

        // Fallback: broader search without field filters
        if (!found) {
          query = `${track.title} ${track.artist}`;
          data = await spotify.searchTracks(query, 1);
          found = data.tracks?.items?.[0];
        }

        if (found) {
          // Server-side dedup: skip if this resolved track is in recent history
          // But never skip the first track if the user explicitly requested a song
          const resolvedKey = `${found.artists[0]?.name || track.artist}|||${found.name}`.toLowerCase();
          if (recentSet.has(resolvedKey) && !(directRequest && i === 0)) {
            console.warn(`Skipping repeat: ${found.artists[0]?.name} - ${found.name}`);
            continue;
          }
          resolved.push({
            uri: found.uri,
            name: found.name,
            artist: found.artists[0]?.name || track.artist,
            album: found.album?.name,
            albumArt: found.album?.images?.[0]?.url,
            duration: found.duration_ms,
            reason: track.reason,
          });
        } else {
          console.warn(`Could not find on Spotify: ${track.artist} - ${track.title}`);
        }
      } catch (err) {
        console.warn(`Spotify search error for ${track.artist} - ${track.title}:`, err.message);
      }
    }

    res.json({
      tracks: resolved,
      djNote: recs.djNote,
      requested: recs.playlist.length,
      found: resolved.length,
    });
  } catch (err) {
    console.error('DJ error:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

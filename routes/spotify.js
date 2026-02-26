const express = require('express');
const router = express.Router();
const spotify = require('../services/spotify-client');
const state = require('../state');

// POST /api/spotify/token - Exchange auth code for tokens
router.post('/token', async (req, res) => {
  try {
    const { code, code_verifier, redirect_uri } = req.body;
    if (!code || !code_verifier || !redirect_uri) {
      return res.status(400).json({ error: 'Missing code, code_verifier, or redirect_uri' });
    }
    const data = await spotify.exchangeCode(code, code_verifier, redirect_uri);
    res.json({ access_token: data.access_token, expires_in: data.expires_in });
  } catch (err) {
    console.error('Token exchange error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/spotify/refresh - Refresh the access token
router.post('/refresh', async (req, res) => {
  try {
    const data = await spotify.refreshAccessToken();
    res.json({ access_token: data.access_token, expires_in: data.expires_in });
  } catch (err) {
    console.error('Token refresh error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/spotify/token - Get current token for SDK (frontend calls this for getOAuthToken)
router.get('/token', async (req, res) => {
  try {
    const token = await spotify.getValidToken();
    res.json({ access_token: token });
  } catch (err) {
    res.status(401).json({ error: 'Not authenticated' });
  }
});

// GET /api/spotify/search - Search tracks
router.get('/search', async (req, res) => {
  try {
    const { q, limit } = req.query;
    if (!q) return res.status(400).json({ error: 'Missing query parameter q' });
    const data = await spotify.searchTracks(q, limit ? parseInt(limit) : 5);
    res.json(data);
  } catch (err) {
    console.error('Search error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

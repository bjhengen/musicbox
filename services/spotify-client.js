const state = require('../state');

const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_BASE = 'https://api.spotify.com/v1';

async function exchangeCode(code, codeVerifier, redirectUri) {
  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: process.env.SPOTIFY_CLIENT_ID,
    code_verifier: codeVerifier,
  });

  const res = await fetch(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Token exchange failed: ${res.status} ${err}`);
  }

  const data = await res.json();
  state.accessToken = data.access_token;
  state.refreshToken = data.refresh_token;
  state.expiresAt = Date.now() + data.expires_in * 1000;
  return data;
}

async function refreshAccessToken() {
  // Promise lock: if a refresh is already in flight, wait for it
  if (state.refreshPromise) return state.refreshPromise;

  state.refreshPromise = (async () => {
    try {
      const params = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: state.refreshToken,
        client_id: process.env.SPOTIFY_CLIENT_ID,
      });

      const res = await fetch(SPOTIFY_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });

      if (!res.ok) {
        const err = await res.text();
        throw new Error(`Token refresh failed: ${res.status} ${err}`);
      }

      const data = await res.json();
      state.accessToken = data.access_token;
      if (data.refresh_token) state.refreshToken = data.refresh_token;
      state.expiresAt = Date.now() + data.expires_in * 1000;
      return data;
    } finally {
      state.refreshPromise = null;
    }
  })();

  return state.refreshPromise;
}

async function getValidToken() {
  if (!state.accessToken) throw new Error('Not authenticated');
  // Refresh if expiring within 60s
  if (state.expiresAt && Date.now() > state.expiresAt - 60000) {
    await refreshAccessToken();
  }
  return state.accessToken;
}

async function searchTracks(query, limit = 5) {
  const token = await getValidToken();
  const params = new URLSearchParams({ q: query, type: 'track', limit: String(limit) });
  const res = await fetch(`${SPOTIFY_API_BASE}/search?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    if (res.status === 401) {
      await refreshAccessToken();
      return searchTracks(query, limit);
    }
    throw new Error(`Spotify search failed: ${res.status}`);
  }

  return res.json();
}

module.exports = { exchangeCode, refreshAccessToken, getValidToken, searchTracks };

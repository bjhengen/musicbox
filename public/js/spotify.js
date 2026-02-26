// Spotify PKCE Auth + Web Playback SDK

const SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
].join(' ');

const REDIRECT_URI = `${window.location.origin}/callback`;

// PKCE helpers
function generateRandomString(length) {
  const array = new Uint8Array(length);
  crypto.getRandomValues(array);
  return Array.from(array, b => b.toString(16).padStart(2, '0')).join('').slice(0, length);
}

async function generateCodeChallenge(verifier) {
  const encoder = new TextEncoder();
  const data = encoder.encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

// Start PKCE auth flow
export async function startAuth(clientId) {
  const verifier = generateRandomString(128);
  const challenge = await generateCodeChallenge(verifier);
  sessionStorage.setItem('pkce_verifier', verifier);

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });

  window.location.href = `https://accounts.spotify.com/authorize?${params}`;
}

// Handle callback - exchange code for token
export async function handleCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const error = params.get('error');

  if (error) throw new Error(`Spotify auth error: ${error}`);
  if (!code) return false;

  const verifier = sessionStorage.getItem('pkce_verifier');
  if (!verifier) throw new Error('Missing PKCE verifier');

  const res = await fetch('/api/spotify/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: verifier, redirect_uri: REDIRECT_URI }),
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || 'Token exchange failed');
  }

  sessionStorage.removeItem('pkce_verifier');
  // Clean URL
  window.history.replaceState({}, '', '/');
  return true;
}

// Check if we have a valid session (backend has tokens)
export async function checkAuth() {
  try {
    const res = await fetch('/api/spotify/token');
    return res.ok;
  } catch {
    return false;
  }
}

// Initialize Web Playback SDK
export function initPlayer(onReady, onStateChange, onError) {
  return new Promise((resolve) => {
    window.onSpotifyWebPlaybackSDKReady = () => {
      const player = new Spotify.Player({
        name: 'MusicBox',
        getOAuthToken: async (cb) => {
          try {
            const res = await fetch('/api/spotify/token');
            const data = await res.json();
            cb(data.access_token);
          } catch (err) {
            console.error('Failed to get token for SDK:', err);
            cb('');
          }
        },
        volume: 0.5,
      });

      player.addListener('ready', ({ device_id }) => {
        console.log('Spotify player ready, device:', device_id);
        onReady(device_id);
        resolve({ player, deviceId: device_id });
      });

      player.addListener('not_ready', ({ device_id }) => {
        console.warn('Player not ready, device:', device_id);
      });

      player.addListener('player_state_changed', (state) => {
        if (state) onStateChange(state);
      });

      player.addListener('initialization_error', ({ message }) => {
        console.error('Init error:', message);
        onError('initialization', message);
      });

      player.addListener('authentication_error', ({ message }) => {
        console.error('Auth error:', message);
        onError('authentication', message);
      });

      player.addListener('account_error', ({ message }) => {
        console.error('Account error:', message);
        onError('account', 'Spotify Premium is required for playback');
      });

      player.connect();
    };

    // Load SDK script
    if (!document.getElementById('spotify-sdk')) {
      const script = document.createElement('script');
      script.id = 'spotify-sdk';
      script.src = 'https://sdk.scdn.co/spotify-player.js';
      document.body.appendChild(script);
    }
  });
}

// Play a track or list of track URIs
export async function play(deviceId, uris, offset = 0) {
  const token = (await (await fetch('/api/spotify/token')).json()).access_token;
  const body = { uris };
  if (offset > 0) body.offset = { position: offset };

  const res = await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${deviceId}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok && res.status !== 204) {
    const err = await res.text();
    throw new Error(`Play failed: ${res.status} ${err}`);
  }
}

// Queue a single track
export async function queueTrack(deviceId, uri) {
  const token = (await (await fetch('/api/spotify/token')).json()).access_token;
  const params = new URLSearchParams({ uri, device_id: deviceId });
  const res = await fetch(`https://api.spotify.com/v1/me/player/queue?${params}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok && res.status !== 204) {
    throw new Error(`Queue failed: ${res.status}`);
  }
}

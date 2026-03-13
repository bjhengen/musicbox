// MusicBox - Main orchestration

import { startAuth, handleCallback, checkAuth, initPlayer, play, queueTrack } from './spotify.js';
import { initMood, stopMood, isRunning as isMoodRunning } from './mood.js';
import * as ui from './ui.js';

const CLIENT_ID = document.querySelector('meta[name="spotify-client-id"]')?.content;

// App state
let player = null;
let deviceId = null;
let isPlaying = false;
let currentTrack = null;
let recentTracks = []; // Last 50 played (sent to Claude to prevent repeats)
let sessionStart = Date.now();
let progressInterval = null;
let sessionTimerInterval = null;
let currentMood = 'unknown';
let lastWorkContext = null;
let autoRefillInFlight = false;
let songsPlayedSinceFill = 0;
let lastRefillTime = 0;
let lastTrackChangeTime = 0;
const REFILL_COOLDOWN_MS = 5 * 60 * 1000; // 5 min minimum between auto-refills
const TRACK_CHANGE_DEBOUNCE_MS = 2000;     // ignore URI flicker within 2s

async function boot() {
  console.log('MusicBox booting...');

  // Handle callback if returning from Spotify auth
  const params = new URLSearchParams(window.location.search);
  if (params.has('code')) {
    try {
      await handleCallback();
    } catch (err) {
      console.error('Auth callback failed:', err);
      ui.showError(err.message);
      ui.showLogin();
      return;
    }
  }

  // Check if authenticated
  const authed = await checkAuth();
  if (!authed) {
    ui.showLogin();
    return;
  }

  // Show app, init player
  ui.showApp();

  try {
    const result = await initPlayer(onPlayerReady, onPlayerStateChanged, onPlayerError);
    player = result.player;
    deviceId = result.deviceId;
  } catch (err) {
    console.error('Player init failed:', err);
    ui.showError('Failed to initialize Spotify player');
    return;
  }

  // Init mood detection based on saved preference
  const camEnabled = localStorage.getItem('musicbox-cam') !== 'off';
  if (camEnabled) {
    startCamera();
  }
  updateCamButton();

  // Listen for mood events
  document.addEventListener('moodUpdate', (e) => {
    currentMood = e.detail.mood;
    ui.updateMood(e.detail.mood, e.detail.color);
  });

  // Camera toggle
  document.getElementById('cam-toggle').addEventListener('click', toggleCamera);

  // Start session timer
  sessionTimerInterval = setInterval(() => ui.updateSessionTimer(sessionStart), 10000);
  ui.updateSessionTimer(sessionStart);

  // Wire controls
  wireControls();
  wireKeyboard();
}

function onPlayerReady(id) {
  deviceId = id;
  console.log('Player ready:', deviceId);
}

function onPlayerStateChanged(state) {
  if (!state) return;

  const track = state.track_window?.current_track;
  isPlaying = !state.paused;
  ui.updatePlayButton(isPlaying);

  if (track) {
    const trackData = {
      name: track.name,
      artist: track.artists.map(a => a.name).join(', '),
      albumArt: track.album?.images?.[0]?.url,
      uri: track.uri,
    };

    // Track changed (debounce SDK flicker — ignore changes within 2s)
    if (!currentTrack || currentTrack.uri !== track.uri) {
      const now = Date.now();
      if (now - lastTrackChangeTime < TRACK_CHANGE_DEBOUNCE_MS) return;
      lastTrackChangeTime = now;

      currentTrack = trackData;
      ui.updateNowPlaying(trackData);
      addToRecent(trackData);
      songsPlayedSinceFill++;

      // After 2 of 3 songs, queue the next batch so playback is seamless
      if (songsPlayedSinceFill >= 2 && lastWorkContext) {
        autoRefill();
      }
    }

    // Update progress
    ui.updateProgress(state.position, state.duration);
  }

  // Start/stop progress polling
  if (isPlaying && !progressInterval) {
    startProgressPolling();
  } else if (!isPlaying && progressInterval) {
    clearInterval(progressInterval);
    progressInterval = null;
  }
}

function onPlayerError(type, message) {
  console.error(`Player error [${type}]:`, message);
  if (type === 'account') {
    ui.showError('Spotify Premium is required for MusicBox playback.');
  } else {
    ui.showError(message);
  }
}

function startProgressPolling() {
  progressInterval = setInterval(async () => {
    if (!player) return;
    const state = await player.getCurrentState();
    if (state) {
      ui.updateProgress(state.position, state.duration);
    }
  }, 1000);
}

function addToRecent(track) {
  recentTracks.push({ artist: track.artist, title: track.name });
  if (recentTracks.length > 50) recentTracks.shift();
}

async function autoRefill() {
  const now = Date.now();
  if (autoRefillInFlight || !lastWorkContext) return;
  if (now - lastRefillTime < REFILL_COOLDOWN_MS) return;
  autoRefillInFlight = true;
  lastRefillTime = now;
  songsPlayedSinceFill = 0;
  try {
    const moodMsg = currentMood !== 'unknown'
      ? `Mood: ${currentMood} — picking more tracks...`
      : 'Picking more tracks to keep you going...';
    ui.showDjNote(moodMsg);
    await requestDj(lastWorkContext, true);
  } finally {
    autoRefillInFlight = false;
  }
}

// Camera toggle
function startCamera() {
  initMood().then((ok) => {
    if (ok) updateCamButton();
  });
}

function toggleCamera() {
  if (isMoodRunning()) {
    stopMood();
    localStorage.setItem('musicbox-cam', 'off');
  } else {
    startCamera();
    localStorage.setItem('musicbox-cam', 'on');
  }
  updateCamButton();
}

function updateCamButton() {
  const btn = document.getElementById('cam-toggle');
  const running = isMoodRunning();
  btn.classList.toggle('active', running);
  btn.title = running ? 'Camera on (click to disable)' : 'Camera off (click to enable)';
}

// DJ request
async function requestDj(workContext, silent = false) {
  if (!workContext.trim()) return;

  lastWorkContext = workContext;
  if (!silent) ui.showLoading(true);
  try {
    const res = await fetch('/api/dj', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workContext,
        mood: currentMood,
        recentTracks,
      }),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'DJ request failed');
    }

    const data = await res.json();

    if (data.tracks.length === 0) {
      ui.showError('No tracks found - try a different description');
      return;
    }

    // Show DJ note
    if (data.djNote) ui.showDjNote(data.djNote);

    // Queue tracks
    const uris = data.tracks.map(t => t.uri);
    songsPlayedSinceFill = 0;

    // Play immediately if nothing is currently playing
    if (!isPlaying) {
      await play(deviceId, uris);
    } else {
      // Queue each track behind current playback
      for (const uri of uris) {
        await queueTrack(deviceId, uri);
      }
    }
  } catch (err) {
    console.error('DJ request error:', err);
    ui.showError(err.message);
  } finally {
    if (!silent) ui.showLoading(false);
  }
}

// Wire up controls
function wireControls() {
  // Play/pause
  document.getElementById('btn-play').addEventListener('click', () => {
    player?.togglePlay();
  });

  // Previous
  document.getElementById('btn-prev').addEventListener('click', () => {
    player?.previousTrack();
  });

  // Next
  document.getElementById('btn-next').addEventListener('click', () => {
    player?.nextTrack();
  });

  // Volume
  document.getElementById('volume-slider').addEventListener('input', (e) => {
    const vol = parseInt(e.target.value) / 100;
    player?.setVolume(vol);
  });

  // Progress bar seek
  document.getElementById('progress-bar').addEventListener('click', async (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    const state = await player?.getCurrentState();
    if (state) {
      player?.seek(pct * state.duration);
    }
  });

  // Chat input
  const chatInput = document.getElementById('chat-input');
  const chatSend = document.getElementById('chat-send');

  chatSend.addEventListener('click', () => {
    requestDj(chatInput.value);
    chatInput.value = '';
  });

  chatInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      requestDj(chatInput.value);
      chatInput.value = '';
    }
  });
}

// Keyboard shortcuts
function wireKeyboard() {
  document.addEventListener('keydown', (e) => {
    // Don't capture when typing in input
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    switch (e.code) {
      case 'Space':
        e.preventDefault();
        player?.togglePlay();
        break;
      case 'ArrowRight':
        e.preventDefault();
        player?.nextTrack();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        player?.previousTrack();
        break;
    }
  });
}

// Login button
document.getElementById('login-btn')?.addEventListener('click', () => {
  if (CLIENT_ID) startAuth(CLIENT_ID);
  else ui.showError('Spotify Client ID not configured');
});

// Boot
boot();

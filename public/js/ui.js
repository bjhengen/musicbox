// Pure DOM update functions - no state, no side effects

const $ = (id) => document.getElementById(id);

export function updateNowPlaying(track) {
  if (!track) {
    $('track-name').textContent = 'No track playing';
    $('artist-name').textContent = '';
    $('album-art').src = '';
    $('album-art').style.background = '#333';
    return;
  }

  $('track-name').textContent = track.name;
  $('artist-name').textContent = track.artist;
  if (track.albumArt) {
    $('album-art').src = track.albumArt;
    $('album-art').style.background = 'transparent';
  }
}

export function updateProgress(positionMs, durationMs) {
  const pct = durationMs > 0 ? (positionMs / durationMs) * 100 : 0;
  $('progress-fill').style.width = `${pct}%`;
  $('progress-time').textContent = formatTime(durationMs - positionMs);
}

export function updatePlayButton(isPlaying) {
  $('btn-play').innerHTML = isPlaying ? '&#9646;&#9646;' : '&#9654;';
}

export function updateMood(mood, color) {
  $('mood-dot').style.background = color;
  $('mood-label').textContent = mood;
}

export function updateSessionTimer(startTime) {
  const elapsed = Date.now() - startTime;
  const hours = Math.floor(elapsed / 3600000);
  const minutes = Math.floor((elapsed % 3600000) / 60000);
  $('session-timer').textContent = `${hours}h ${minutes}m`;
}

export function updateQueueCount(count) {
  $('queue-count').textContent = count > 0 ? `${count} in queue` : '';
}

let djNoteTimeout = null;

export function showDjNote(note) {
  if (!note) return;
  const el = $('dj-note');
  el.textContent = note;
  el.classList.add('visible');

  if (djNoteTimeout) clearTimeout(djNoteTimeout);
  djNoteTimeout = setTimeout(() => {
    el.classList.remove('visible');
  }, 8000);
}

export function showLoading(show) {
  $('loading').style.display = show ? 'flex' : 'none';
}

export function showError(msg) {
  const el = $('error-message');
  if (el) {
    el.textContent = msg;
    el.style.display = 'block';
    setTimeout(() => { el.style.display = 'none'; }, 5000);
  }
}

export function showLogin() {
  $('login-overlay').style.display = 'flex';
  $('app').style.display = 'none';
}

export function showApp() {
  $('login-overlay').style.display = 'none';
  $('app').style.display = 'flex';
}

function formatTime(ms) {
  if (ms < 0) ms = 0;
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

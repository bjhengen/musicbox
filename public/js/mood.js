// MediaPipe Face Landmarker → mood categories
// Runs in background at ~2fps, dispatches 'moodUpdate' CustomEvent

const MOODS = {
  focused: { color: '#4FC3F7', label: 'focused' },
  happy: { color: '#A5D6A7', label: 'happy' },
  stressed: { color: '#EF9A9A', label: 'stressed' },
  tired: { color: '#CE93D8', label: 'tired' },
  unknown: { color: '#666', label: 'unknown' },
};

// Blendshape → mood weight mappings
// MediaPipe outputs 52 blendshapes - we map the key ones to mood signals
const BLENDSHAPE_WEIGHTS = {
  // Happy signals
  mouthSmileLeft: { mood: 'happy', weight: 0.5 },
  mouthSmileRight: { mood: 'happy', weight: 0.5 },
  cheekSquintLeft: { mood: 'happy', weight: 0.3 },
  cheekSquintRight: { mood: 'happy', weight: 0.3 },

  // Stressed signals
  browInnerUp: { mood: 'stressed', weight: 0.4 },
  browDownLeft: { mood: 'stressed', weight: 0.5 },
  browDownRight: { mood: 'stressed', weight: 0.5 },
  mouthFrownLeft: { mood: 'stressed', weight: 0.3 },
  mouthFrownRight: { mood: 'stressed', weight: 0.3 },
  jawClench: { mood: 'stressed', weight: 0.4 },

  // Focused signals (squinting, concentrated gaze)
  eyeSquintLeft: { mood: 'focused', weight: 0.4 },
  eyeSquintRight: { mood: 'focused', weight: 0.4 },
  browOuterUpLeft: { mood: 'focused', weight: -0.3 }, // NOT raised = focused
  browOuterUpRight: { mood: 'focused', weight: -0.3 },

  // Tired signals
  eyeBlinkLeft: { mood: 'tired', weight: 0.2 },
  eyeBlinkRight: { mood: 'tired', weight: 0.2 },
  eyeLookDownLeft: { mood: 'tired', weight: 0.3 },
  eyeLookDownRight: { mood: 'tired', weight: 0.3 },
  jawOpen: { mood: 'tired', weight: 0.2 }, // yawning
};

const ROLLING_WINDOW = 30;
const history = [];

let faceLandmarker = null;
let video = null;
let running = false;
let animFrameId = null;

function computeMood(blendshapes) {
  const scores = { focused: 0.2, happy: 0, stressed: 0, tired: 0 }; // slight focus bias

  for (const shape of blendshapes) {
    const mapping = BLENDSHAPE_WEIGHTS[shape.categoryName];
    if (mapping) {
      scores[mapping.mood] += shape.score * mapping.weight;
    }
  }

  // Normalize
  const max = Math.max(...Object.values(scores));
  if (max < 0.05) return 'focused'; // default to focused if no strong signals

  return Object.entries(scores).sort((a, b) => b[1] - a[1])[0][0];
}

function rollingMood(currentMood) {
  history.push(currentMood);
  if (history.length > ROLLING_WINDOW) history.shift();

  // Count occurrences
  const counts = {};
  for (const m of history) {
    counts[m] = (counts[m] || 0) + 1;
  }

  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

function dispatch(mood) {
  document.dispatchEvent(new CustomEvent('moodUpdate', {
    detail: { mood, ...MOODS[mood] },
  }));
}

let lastDetect = 0;
const DETECT_INTERVAL = 500; // ~2fps

function detectLoop(timestamp) {
  if (!running || !faceLandmarker || !video || video.readyState < 2) {
    animFrameId = requestAnimationFrame(detectLoop);
    return;
  }

  if (timestamp - lastDetect < DETECT_INTERVAL) {
    animFrameId = requestAnimationFrame(detectLoop);
    return;
  }
  lastDetect = timestamp;

  try {
    const result = faceLandmarker.detectForVideo(video, timestamp);
    if (result?.faceBlendshapes?.[0]?.categories) {
      const raw = computeMood(result.faceBlendshapes[0].categories);
      const smoothed = rollingMood(raw);
      dispatch(smoothed);
    }
  } catch {
    // Silently skip detection errors
  }

  animFrameId = requestAnimationFrame(detectLoop);
}

export async function initMood() {
  try {
    // Dynamic import MediaPipe
    const vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/vision_bundle.mjs');
    const { FaceLandmarker, FilesetResolver } = vision;

    const filesetResolver = await FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm'
    );

    faceLandmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
      baseOptions: {
        modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
        delegate: 'GPU',
      },
      runningMode: 'VIDEO',
      outputFaceBlendshapes: true,
      numFaces: 1,
    });

    // Set up video
    video = document.createElement('video');
    video.id = 'mood-video';
    video.setAttribute('playsinline', '');
    video.style.display = 'none';
    document.body.appendChild(video);

    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 320, height: 240, facingMode: 'user' },
    });
    video.srcObject = stream;
    await video.play();

    running = true;
    animFrameId = requestAnimationFrame(detectLoop);
    console.log('Mood detection initialized');
    return true;
  } catch (err) {
    console.warn('Mood detection unavailable:', err.message);
    dispatch('unknown');
    return false;
  }
}

export function stopMood() {
  running = false;
  if (animFrameId) cancelAnimationFrame(animFrameId);
  animFrameId = null;
  if (video?.srcObject) {
    video.srcObject.getTracks().forEach(t => t.stop());
    video.srcObject = null;
  }
  dispatch('unknown');
}

export function isRunning() {
  return running;
}

export { MOODS };

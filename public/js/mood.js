// MediaPipe Face Landmarker → mood categories
// Runs in background at ~2fps, dispatches 'moodUpdate' CustomEvent

const MOODS = {
  focused: { color: '#4FC3F7', label: 'focused' },
  happy: { color: '#A5D6A7', label: 'happy' },
  stressed: { color: '#EF9A9A', label: 'stressed' },
  tired: { color: '#CE93D8', label: 'tired' },
  energetic: { color: '#FFD54F', label: 'energetic' },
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

  // Tired signals (reduced — removed jawOpen and eyeBlink as too noisy)
  eyeLookDownLeft: { mood: 'tired', weight: 0.2 },
  eyeLookDownRight: { mood: 'tired', weight: 0.2 },

  // Anti-tired: wide eyes indicate alertness
  eyeWideLeft: { mood: 'tired', weight: -0.3 },
  eyeWideRight: { mood: 'tired', weight: -0.3 },
};

// Blendshapes tracked for variance (expression animation detection)
const VARIANCE_SHAPES = ['mouthSmileLeft', 'mouthSmileRight', 'jawOpen', 'mouthFrownLeft', 'mouthFrownRight'];

const ROLLING_WINDOW = 30;
const MOTION_WINDOW = 15;
const history = [];

let faceLandmarker = null;
let video = null;
let running = false;
let animFrameId = null;

// Motion tracking state
let prevNosePos = null;
const motionDeltas = [];

// Variance tracking state
let prevVarianceValues = null;
const varianceDeltas = [];

function getSmileScore(blendshapes) {
  let score = 0;
  for (const shape of blendshapes) {
    if (shape.categoryName === 'mouthSmileLeft' || shape.categoryName === 'mouthSmileRight') {
      score += shape.score;
    }
  }
  return score / 2;
}

function getJawOpen(blendshapes) {
  for (const shape of blendshapes) {
    if (shape.categoryName === 'jawOpen') return shape.score;
  }
  return 0;
}

function updateMotion(landmarks) {
  if (!landmarks?.[0]) return 0;

  const nose = landmarks[0][1]; // nose tip landmark
  if (!nose) return 0;

  if (prevNosePos) {
    const dx = nose.x - prevNosePos.x;
    const dy = nose.y - prevNosePos.y;
    const delta = Math.sqrt(dx * dx + dy * dy);
    motionDeltas.push(delta);
    if (motionDeltas.length > MOTION_WINDOW) motionDeltas.shift();
  }
  prevNosePos = { x: nose.x, y: nose.y };

  if (motionDeltas.length === 0) return 0;
  return motionDeltas.reduce((a, b) => a + b, 0) / motionDeltas.length;
}

function updateVariance(blendshapes) {
  const current = {};
  for (const shape of blendshapes) {
    if (VARIANCE_SHAPES.includes(shape.categoryName)) {
      current[shape.categoryName] = shape.score;
    }
  }

  if (prevVarianceValues) {
    let totalDelta = 0;
    for (const name of VARIANCE_SHAPES) {
      const diff = Math.abs((current[name] || 0) - (prevVarianceValues[name] || 0));
      totalDelta += diff;
    }
    varianceDeltas.push(totalDelta);
    if (varianceDeltas.length > MOTION_WINDOW) varianceDeltas.shift();
  }
  prevVarianceValues = current;

  if (varianceDeltas.length === 0) return 0;
  return varianceDeltas.reduce((a, b) => a + b, 0) / varianceDeltas.length;
}

function computeMood(blendshapes, landmarks) {
  const scores = { focused: 0, happy: 0, stressed: 0, tired: 0, energetic: 0 };

  // Apply blendshape weights
  for (const shape of blendshapes) {
    const mapping = BLENDSHAPE_WEIGHTS[shape.categoryName];
    if (mapping) {
      scores[mapping.mood] += shape.score * mapping.weight;
    }
  }

  // Motion and variance analysis
  const motion = updateMotion(landmarks);
  const variance = updateVariance(blendshapes);
  const smile = getSmileScore(blendshapes);
  const jawOpen = getJawOpen(blendshapes);

  // Contextual jawOpen gating
  if (jawOpen > 0.15) {
    if (smile > 0.3) {
      // Open mouth + smile = singing/laughing → energetic
      scores.energetic += jawOpen * 0.4;
    } else if (motion < 0.005 && smile < 0.1) {
      // Open mouth + still + no smile = yawning → tired
      scores.tired += jawOpen * 0.3;
    }
    // Otherwise ambiguous — ignore
  }

  // Motion and variance boost energetic (requires positive valence)
  const positiveValence = smile > 0.15 || scores.happy > 0.1;
  if (positiveValence) {
    if (motion > 0.008) scores.energetic += motion * 8;
    if (variance > 0.05) scores.energetic += variance * 3;
  }

  // Small focused stillness bonus — only when genuinely still and neutral
  if (motion < 0.003 && variance < 0.02 && smile < 0.2 && jawOpen < 0.1) {
    scores.focused += 0.08;
  }

  // Find winner
  const max = Math.max(...Object.values(scores));
  if (max < 0.03) return 'focused'; // default to focused if no signals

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
      const raw = computeMood(result.faceBlendshapes[0].categories, result.faceLandmarks);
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
  // Reset motion/variance state
  prevNosePos = null;
  motionDeltas.length = 0;
  prevVarianceValues = null;
  varianceDeltas.length = 0;
  dispatch('unknown');
}

export function isRunning() {
  return running;
}

export { MOODS };

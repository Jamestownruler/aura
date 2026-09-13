/**
 * AURA appendixes — web mirror of the capture GUI.
 * Camera + GUI only: no recognition models, no attendance logging.
 * Screen flow mirrors src/app/index.tsx (home -> capture) and
 * src/screens/CaptureScreen.tsx (header, intro, camera stage, status box).
 */

// ------------------------------------------------------------------ state
const screens = {
  home: document.getElementById('screen-home'),
  capture: document.getElementById('screen-capture'),
};

const els = {
  back: document.getElementById('back-button'),
  title: document.getElementById('capture-title'),
  avatar: document.getElementById('capture-avatar'),
  hint: document.getElementById('capture-hint'),
  video: document.getElementById('camera'),
  guide: document.getElementById('guide'),
  stageStatus: document.getElementById('stage-status'),
  statusText: document.getElementById('status-text'),
};

const HINTS = {
  face: 'Position your face inside the camera area.',
  palm: 'Hold your palm inside the camera area.',
};

let currentBiometric = 'face';
let stream = null;

// ------------------------------------------------------------ navigation
function showScreen(name) {
  for (const [key, el] of Object.entries(screens)) {
    el.classList.toggle('is-active', key === name);
  }
}

document.querySelectorAll('.choice-card').forEach((card) => {
  card.addEventListener('click', () => openCapture(card.dataset.biometric));
});

els.back.addEventListener('click', closeCapture);

async function openCapture(biometric) {
  currentBiometric = biometric;
  els.title.textContent = biometric === 'face' ? 'Face attendance' : 'Palm attendance';
  els.hint.textContent = HINTS[biometric];
  els.avatar.textContent = biometric === 'face' ? 'FA' : 'PA';
  els.statusText.textContent = 'Waiting for camera…';
  els.stageStatus.textContent = 'Starting camera…';
  showScreen('capture');
  await startCamera();
}

async function closeCapture() {
  stopCamera();
  showScreen('home');
}

// ---------------------------------------------------------------- camera
async function startCamera() {
  stopCamera();
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false,
    });
    els.video.srcObject = stream;
    els.statusText.textContent = 'Camera ready — no recognition in this build.';
    els.stageStatus.textContent = 'CAMERA LIVE';
    startMotionMeter();
  } catch (error) {
    console.error('Camera error:', error);
    els.statusText.textContent =
      error && error.name === 'NotAllowedError'
        ? 'Camera permission denied — allow camera access and try again.'
        : 'Camera unavailable: ' + (error && error.message ? error.message : error);
    els.stageStatus.textContent = 'NO CAMERA';
  }
}

function stopCamera() {
  stopMotionMeter();
  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
  }
  els.video.srcObject = null;
}

// ------------------------------------------------- motion meter (GUI only)
// Frame differencing, purely cosmetic — stands in for the native live
// tracking overlay. No detection, no models, nothing is recorded.
const motion = { canvas: null, ctx: null, prev: null, timer: null };

function startMotionMeter() {
  motion.canvas = document.createElement('canvas');
  motion.canvas.width = 64;
  motion.canvas.height = 48;
  motion.ctx = motion.canvas.getContext('2d', { willReadFrequently: true });
  motion.prev = null;
  motion.timer = setInterval(sampleMotion, 250);
}

function stopMotionMeter() {
  if (motion.timer) clearInterval(motion.timer);
  motion.timer = null;
  motion.canvas = null;
  motion.ctx = null;
  motion.prev = null;
}

function sampleMotion() {
  if (!stream || !motion.ctx || els.video.readyState < 2) return;
  const { ctx, canvas } = motion;
  try {
    ctx.drawImage(els.video, 0, 0, canvas.width, canvas.height);
  } catch {
    return;
  }
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

  if (motion.prev) {
    let diff = 0;
    for (let i = 0; i < frame.length; i += 16) {
      diff += Math.abs(frame[i] - motion.prev[i]);
    }
    const score = diff / (frame.length / 16);
    els.stageStatus.textContent =
      score > 3 ? 'MOTION DETECTED — HOLD STEADY' : 'CAMERA LIVE — SHOW YOUR ' + currentBiometric.toUpperCase();
  }
  motion.prev = frame;
}

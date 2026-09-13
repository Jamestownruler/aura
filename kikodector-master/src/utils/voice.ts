import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import * as Speech from 'expo-speech';

/**
 * Voice feedback system.
 *
 * Fixed phrases: pre-generated ElevenLabs clips (assets/audio/*.mp3).
 * Personalized lines: on-device TTS (expo-speech) — e.g. greeting the
 * student by name, which no static clip can do.
 */

const CLIPS = {
  welcome: require('../../assets/audio/welcome.mp3'),
  move_closer: require('../../assets/audio/move_closer.mp3'),
  move_back: require('../../assets/audio/move_back.mp3'),
  center: require('../../assets/audio/center.mp3'),
  no_face: require('../../assets/audio/no_face.mp3'),
  multiple: require('../../assets/audio/multiple.mp3'),
  no_palm: require('../../assets/audio/no_palm.mp3'),
  rejected: require('../../assets/audio/rejected.mp3'),
  export_done: require('../../assets/audio/export_done.mp3'),
} as const;

export type VoiceClip = keyof typeof CLIPS;

let enabled = true;
let currentPlayer: ReturnType<typeof createAudioPlayer> | null = null;

let audioModeReady = false;
async function ensureAudioMode() {
  if (audioModeReady) return;
  try {
    await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'doNotMix' });
    audioModeReady = true;
  } catch {
    // non-fatal — playback may still work with defaults
  }
}

/** Play a fixed phrase clip. Cancels any currently playing clip/TTS. */
export function playVoice(clip: VoiceClip): void {
  if (!enabled) return;
  try {
    currentPlayer?.pause();
    currentPlayer?.release();
  } catch {}
  try {
    currentPlayer = createAudioPlayer(CLIPS[clip]);
    currentPlayer.play();
  } catch (error) {
    console.warn('voice playback failed:', error);
  }
  Speech.stop();
}

/** Personalized TTS line (student name etc.). Cancels clip playback.
 *  Tuned feminine/calm: slower rate, slightly raised pitch. */
export function speakPersonal(text: string): void {
  if (!enabled) return;
  try {
    currentPlayer?.pause();
  } catch {}
  Speech.stop();
  Speech.speak(text, { language: 'en-US', rate: 0.88, pitch: 1.12 });
}

export function setVoiceEnabled(value: boolean): void {
  enabled = value;
  if (!value) {
    try {
      currentPlayer?.pause();
    } catch {}
    Speech.stop();
  }
}

export function isVoiceEnabled(): boolean {
  return enabled;
}

export function warmUpVoice(): void {
  ensureAudioMode();
}

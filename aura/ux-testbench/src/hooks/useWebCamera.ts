import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Real getUserMedia camera + SIMULATED live tracking (the nitro frame
 * detector is a native module — the bench replaces it with frame-difference
 * motion presence on a 32×24 canvas sample, driving the same lock meter,
 * status messages, and TrackingOverlay geometry as the device build).
 */

export interface TrackingBox {
  x: number; // 0..1 fractions of container
  y: number;
  w: number;
  h: number;
}

export interface TrackingSimState {
  /** 0 = searching, 1 = tracking, 2 = locked. Same codes as useLiveTracking. */
  status: 0 | 1 | 2;
  /** Lock meter progress 0..1. */
  progress: number;
  box: TrackingBox;
}

export type Facing = 'front' | 'back';

export function useWebCamera(facing: Facing) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [permission, setPermission] = useState<'idle' | 'requesting' | 'granted' | 'denied' | 'unavailable'>('idle');

  const request = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setPermission('unavailable');
      return;
    }
    setPermission('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing }, // falls back to the only camera on laptops
        audio: false,
      });
      setPermission('granted');
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      } else {
        stream.getTracks().forEach((t) => t.stop());
      }
    } catch {
      setPermission('denied');
    }
  }, [facing]);

  // (Re)start on mount/facing change; stop tracks on unmount.
  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setPermission('unavailable');
        return;
      }
      setPermission('requesting');
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        setPermission('granted');
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch {
        if (!cancelled) setPermission('denied');
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing]);

  /** Freeze-frame capture from the live video (dataURL for the still overlay). */
  const grabFrame = useCallback((): string | null => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = Math.round((video.videoHeight / video.videoWidth) * 480);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // Front preview is mirrored — freeze what the student saw.
    if (facing === 'front') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  }, [facing]);

  return { videoRef, permission, request, grabFrame };
}

const SAMPLE_MS = 250;

/**
 * Motion-presence tracker standing in for the nitro detector: presence =
 * frame-difference above threshold; lock progress rises only while present
 * (5 good frames for face, 3 for palm — same goodFramesToCapture).
 */
export function useTrackingSim(
  videoRef: React.RefObject<HTMLVideoElement>,
  active: boolean,
  biometric: 'face' | 'palm'
): TrackingSimState & { reset: () => void } {
  const [state, setState] = useState<TrackingSimState>({ status: 0, progress: 0, box: { x: 0.3, y: 0.24, w: 0.4, h: 0.46 } });
  const progressRef = useRef(0);
  const boxRef = useRef<TrackingBox>({ x: 0.3, y: 0.24, w: 0.4, h: 0.46 });
  const prevPixels = useRef<Uint8ClampedArray | null>(null);
  const presenceStreak = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const reset = useCallback(() => {
    progressRef.current = 0;
    setState((s) => ({ ...s, status: 0, progress: 0 }));
  }, []);

  useEffect(() => {
    if (!active) return;
    const goodFramesNeeded = biometric === 'face' ? 5 : 3;
    const id = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) {
        setState((s) => ({ ...s, status: 0 }));
        return;
      }
      if (!canvasRef.current) {
        canvasRef.current = document.createElement('canvas');
        canvasRef.current.width = 32;
        canvasRef.current.height = 24;
      }
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, 32, 24);
      const pixels = ctx.getImageData(0, 0, 32, 24).data;
      let diff = 0;
      if (prevPixels.current) {
        let sum = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          sum += Math.abs(pixels[i] - prevPixels.current[i]);
        }
        diff = sum / (pixels.length / 4);
      }
      prevPixels.current = new Uint8ClampedArray(pixels);

      const present = diff > 4.5;
      presenceStreak.current = present ? Math.min(presenceStreak.current + 1, 3) : Math.max(presenceStreak.current - 1, -2);
      const stable = presenceStreak.current >= 1;

      if (stable) {
        // Box breathes with the motion — gives the ring something to follow.
        const jitter = Math.min(diff / 220, 0.05);
        const w = biometric === 'face' ? 0.36 + jitter * 1.4 : 0.56 + jitter;
        const h = biometric === 'face' ? 0.5 + jitter : 0.42 + jitter * 0.5;
        boxRef.current = {
          x: Math.min(Math.max(0.5 - w / 2 + (Math.random() - 0.5) * jitter, 0.05), 0.6),
          y: biometric === 'face' ? Math.min(Math.max(0.22 + (Math.random() - 0.5) * jitter, 0.05), 0.45) : 0.3,
          w,
          h,
        };
        progressRef.current = Math.min(1, progressRef.current + SAMPLE_MS / (goodFramesNeeded * SAMPLE_MS));
      } else {
        progressRef.current = Math.max(0, progressRef.current - 0.35);
      }

      const status: 0 | 1 | 2 =
        progressRef.current >= 1 ? 2 : presenceStreak.current > 0 ? 1 : 0;
      setState({
        status,
        progress: progressRef.current,
        box: boxRef.current,
      });
    }, SAMPLE_MS);
    return () => window.clearInterval(id);
  }, [active, biometric, videoRef]);

  return { ...state, reset };
}

import { useMemo, useRef, useState } from 'react';
import { haptic } from '../data/utils';
import { resetBenchData } from '../data/db';
import {
  BIOMETRIC_THRESHOLDS, DEMO_FACE_RANGE, DEMO_PALM_RANGE,
  demoThresholdsDirty, snapCosine,
} from '../theme/tokens';
import type { RidgeFusionMode } from '../theme/tokens';
import { loadScanOutcome, saveScanOutcome } from '../sim/recognition';
import type { ScanOutcome } from '../sim/recognition';
import { Button, SegmentedControl, Sheet } from './ui';

/**
 * Port of components/demo/DemoThresholdSheet.tsx — plus one BENCH-only block
 * (clearly labeled): the scan outcome control that forces the simulated
 * recognition result, and a bench data reset.
 */
export function DemoThresholdSheet({
  visible, faceMatch, palmMatch, ridgeMode, ridgeView, onChangeFace, onChangePalm,
  onChangeRidgeMode, onChangeRidgeView, onReset, onClose, onDataChange,
}: {
  visible: boolean;
  faceMatch: number;
  palmMatch: number;
  ridgeMode: RidgeFusionMode;
  ridgeView: boolean;
  onChangeFace: (value: number) => void;
  onChangePalm: (value: number) => void;
  onChangeRidgeMode: (value: RidgeFusionMode) => void;
  onChangeRidgeView: (value: boolean) => void;
  onReset: () => void;
  onClose: () => void;
  /** Notifies the shell to rebuild after a bench data reset. */
  onDataChange: () => void;
}) {
  const dirty = demoThresholdsDirty(faceMatch, palmMatch);
  const [outcome, setOutcome] = useState<ScanOutcome>(() => loadScanOutcome());

  if (!visible) return null;

  return (
    <div className="demo-overlay" role="dialog" aria-label="Demo thresholds">
      <button
        type="button"
        style={{ position: 'absolute', inset: 0, cursor: 'default' }}
        aria-label="Close demo thresholds"
        onClick={onClose}
      />
      <Sheet className="demo-sheet">
        <div className="demo-handle" />
        <div className="demo-title">Demo thresholds</div>
        <div className="demo-lede">Lower bars accept more easily. Student records never change.</div>

        <CosineSlider
          label="Face"
          value={faceMatch}
          min={DEMO_FACE_RANGE.min}
          max={DEMO_FACE_RANGE.max}
          calibrated={BIOMETRIC_THRESHOLDS.FACE_MATCH}
          onChange={onChangeFace}
        />
        <CosineSlider
          label="Palm"
          value={palmMatch}
          min={DEMO_PALM_RANGE.min}
          max={DEMO_PALM_RANGE.max}
          calibrated={BIOMETRIC_THRESHOLDS.PALM_MATCH}
          onChange={onChangePalm}
        />

        <div className="ridge-block">
          <div className="ridge-kicker">Palm second opinion</div>
          <div className="ridge-row">
            <div className="ridge-info">
              <div className="ridge-label">Fusion mode</div>
              <div className="ridge-hint">
                Demo mode: palm ridges can only confirm a match. General mode: they can also reject one.
              </div>
            </div>
            <SegmentedControl
              ariaLabel="Ridge fusion mode"
              value={ridgeMode}
              onChange={onChangeRidgeMode}
              options={[
                { value: 'demo', label: 'Demo' },
                { value: 'general', label: 'General' },
              ]}
              className="ridge-seg"
            />
          </div>
          <button
            type="button"
            className="ridge-row"
            style={{ width: '100%', textAlign: 'left' }}
            onClick={() => { haptic.select(); onChangeRidgeView(!ridgeView); }}
            aria-label="Toggle ridge debug view"
          >
            <div className="ridge-info">
              <div className="ridge-label">Ridge view</div>
              <div className="ridge-hint">Show the green ridge picture from the last close call.</div>
            </div>
            <div className={`ridge-switch ${ridgeView ? 'on' : ''}`}>
              <div className="ridge-knob" />
            </div>
          </button>
        </div>

        <div className="bench-block">
          <div className="bench-kicker">Test bench: simulated biometrics</div>
          <div className="ridge-row">
            <div className="ridge-info">
              <div className="ridge-label">Next scan result</div>
              <div className="ridge-hint">
                Random mimics a real device day. Pass/Fail force the outcome so every result screen is reachable.
              </div>
            </div>
            <SegmentedControl
              ariaLabel="Next scan result"
              value={outcome}
              onChange={(option) => { setOutcome(option); saveScanOutcome(option); }}
              options={[
                { value: 'random', label: 'Random' },
                { value: 'pass', label: 'Pass' },
                { value: 'fail', label: 'Fail' },
              ]}
              className="bench-outcome"
            />
          </div>
          <Button
            variant="danger"
            className="demo-reset"
            onClick={() => {
              haptic.error();
              resetBenchData();
              setOutcome('random');
              saveScanOutcome('random');
              onDataChange();
            }}
          >
            Reset bench data (rosters, attendance, PIN)
          </Button>
        </div>

        <Button
          variant="secondary"
          className="demo-reset"
          disabled={!dirty}
          onClick={onReset}
          aria-label="Reset thresholds to defaults"
        >
          Reset to defaults
        </Button>
        <Button className="demo-reset" onClick={onClose} aria-label="Close demo thresholds">
          Done
        </Button>
      </Sheet>
    </div>
  );
}

function CosineSlider({ label, value, min, max, calibrated, onChange }: {
  label: string;
  value: number;
  min: number;
  max: number;
  calibrated: number;
  onChange: (value: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);

  const applyClientX = (clientX: number) => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    onChange(snapCosine(min + ratio * (max - min), min, max));
  };

  const span = max - min;
  const ratio = span <= 0 ? 0 : (value - min) / span;
  const calibratedRatio = span <= 0 ? 0 : (calibrated - min) / span;

  return (
    <div className="slider-block">
      <div className="slider-header">
        <span className="slider-label">{label}</span>
        <span className="slider-value">{value.toFixed(2)}</span>
      </div>
      <div
        ref={trackRef}
        className="slider-track-hit"
        role="slider"
        tabIndex={0}
        aria-label={`${label} match threshold`}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={value.toFixed(2)}
        onKeyDown={(e) => {
          const step = span / 100;
          let next = value;
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(max, value + step);
          else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(min, value - step);
          else if (e.key === 'Home') next = min;
          else if (e.key === 'End') next = max;
          else return;
          e.preventDefault();
          haptic.select();
          onChange(snapCosine(next, min, max));
        }}
        onPointerDown={(e) => {
          haptic.select();
          dragging.current = true;
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          applyClientX(e.clientX);
        }}
        onPointerMove={(e) => { if (dragging.current) applyClientX(e.clientX); }}
        onPointerUp={() => { dragging.current = false; }}
      >
        <div className="slider-track">
          <div className="slider-fill" style={{ width: `${Math.max(0, ratio * 100)}%` }} />
          <div className="slider-tick" style={{ left: `calc(${calibratedRatio * 100}% - 1px)` }} />
          <div className="slider-thumb" style={{ left: `calc(${ratio * 100}% - 12px)` }} />
        </div>
      </div>
      <div className="slider-axis">
        <span className="slider-axis-label">easier {min.toFixed(2)}</span>
        <span className="slider-axis-hint">default {calibrated.toFixed(2)}</span>
        <span className="slider-axis-label">{max.toFixed(2)} harder</span>
      </div>
    </div>
  );
}

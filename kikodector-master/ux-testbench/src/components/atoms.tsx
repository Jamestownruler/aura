import { CSSProperties, ReactNode } from 'react';
import { ChevronLeft, Fingerprint } from 'lucide-react';
import { haptic } from '../data/utils';
import type { CheckInMethod } from '../theme/tokens';

/** Shared bench student/check-in types (web mirror of types/attendance.ts). */
export type Biometric = 'face' | 'palm';

export interface Student {
  name: string;
  id: string;
  lrn?: string;
  initials: string;
  avatar: string;
  avatarText: string;
  gender?: 'M' | 'F';
  hasFace?: boolean;
  hasPalm?: boolean;
}

export interface CheckIn extends Student {
  time: string;
  /** 'qr' = verified with the student's phone, not a biometric match. */
  biometric: CheckInMethod;
  timestamp?: string;
  confidence?: number;
  verified?: boolean;
}

export interface RecognitionResult {
  matched: boolean;
  confidence: number;
  student: Student | null;
  templateAvailable?: boolean;
  verdict?: 'match' | 'not_enrolled' | 'no_match';
}

/**
 * Tactile — press wrapper (highlight on pointer-down, scale 0.97 in 100ms).
 * Variants carry radius and role so styling stays explicit:
 * primary (main CTA), quiet (text-like), row (list rows), card (grids).
 * Haptic fires on commit (click), never on pointer-down. Targets are 44px min.
 */
export type TactileVariant = 'primary' | 'quiet' | 'row' | 'card' | 'plain';
export function Tactile({
  children, onClick, disabled, className, variant = 'plain', style, ariaLabel, ariaSelected, hapticOn = true,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
  variant?: TactileVariant;
  style?: CSSProperties;
  ariaLabel?: string;
  ariaSelected?: boolean;
  hapticOn?: boolean;
}) {
  return (
    <button
      type="button"
      className={`tactile tactile-${variant} ${className ?? ''}`}
      style={style}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={ariaSelected}
      onClick={onClick ? () => { if (hapticOn) haptic.select(); onClick(); } : undefined}
    >
      <span className="tactile-inner">{children}</span>
    </button>
  );
}

/**
 * Glass — restricted to floating surfaces over scrolled content
 * (roster container, sheets, overlays). Receipts and tips use plain
 * surface plus hairline (result-receipt, result-tips) so translucency
 * never stacks. Has a solid fallback under reduced transparency.
 */
export function Glass({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={`glass ${className ?? ''}`} style={style}>
      {children}
    </div>
  );
}

export function Avatar({ student, small }: { student: { initials: string; avatar: string; avatarText: string }; small?: boolean }) {
  return (
    <div className={`avatar ${small ? 'small' : ''}`} style={{ background: student.avatar }}>
      <span className="avatar-text" style={{ color: student.avatarText }}>{student.initials}</span>
    </div>
  );
}

export function BackButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      className="back-button"
      onClick={onClick}
      disabled={disabled}
      aria-label="Go back"
    >
      <ChevronLeft size={23} />
    </button>
  );
}

export function Brand({ scheme = 'aurora' }: { scheme?: 'aurora' | 'light' }) {
  return (
    <div className="brand">
      <div className={`brand-icon ${scheme === 'light' ? 'light' : ''}`}>
        <Fingerprint size={20} />
      </div>
      <span className={`brand-text ${scheme === 'light' ? 'light' : ''}`}>AuRA</span>
    </div>
  );
}

export function CaptureHeader({ title, onBack, backDisabled, right }: {
  title: string;
  onBack?: () => void;
  backDisabled?: boolean;
  right?: ReactNode;
}) {
  return (
    <div className="capture-header">
      {onBack ? <BackButton onClick={onBack} disabled={backDisabled} /> : <div style={{ width: 44 }} />}
      <span className="capture-header-title">{title}</span>
      <div className="header-spacer">{right}</div>
    </div>
  );
}

import { FileSpreadsheet, Fingerprint } from 'lucide-react';
import { Tactile } from '../components/atoms';
import { haptic } from '../data/utils';
import { loadSettings, saveSettings } from '../data/db';

type MarkShape = 'square' | 'circle' | 'triangle';

/**
 * Feature marks are Bauhaus primitives (square, circle, triangle), not stock
 * icons: the title and description carry the meaning, so the mark only has to
 * be structural.
 */
const FEATURES: { shape: MarkShape; title: string; desc: string }[] = [
  {
    shape: 'square',
    title: 'Your face or palm is your ID',
    desc: 'Check in with a look or a hand scan.',
  },
  {
    shape: 'circle',
    title: 'Lists stay on this device',
    desc: 'Import the E-Class Record once, check in offline after that.',
  },
  {
    shape: 'triangle',
    title: 'SF2 file when you need it',
    desc: 'Export the attendance sheet for the class you picked.',
  },
];

/**
 * WelcomeScreen — first touch for AuRA.
 * Structure polish (`.welcome--polish`): squared geometry and geometric
 * feature marks instead of stock icons. Palette stays the original Aurora
 * system.
 */
export function WelcomeScreen({
  onContinue,
  onSettings,
}: {
  onContinue: () => void;
  onSettings?: () => void;
}) {
  const handleContinue = () => {
    // Mark welcome as shown so first-time users skip it on relaunch.
    const settings = loadSettings();
    saveSettings({ ...settings, welcomeShown: true });
    haptic.select();
    onContinue();
  };

  return (
    <div className="screen welcome--polish" style={{ padding: 0 }}>
      <div className="welcome-scroll">
        <div className="welcome-inner">
          <div className="welcome-hero">
            <div className="welcome-logo">
              <Fingerprint size={48} strokeWidth={1.5} />
            </div>
            <h1 className="welcome-title">AuRA</h1>
            <p className="welcome-subtitle">
              Face or palm check-in for your DepEd class.
            </p>
            <p className="welcome-steps">Pick your class, find your name, scan.</p>
          </div>

          <div className="welcome-features">
            {FEATURES.map((feature) => (
              <div key={feature.title} className="feature-row">
                <div className="feature-mark" data-shape={feature.shape} aria-hidden />
                <div className="feature-copy">
                  <div className="feature-title">{feature.title}</div>
                  <div className="feature-desc">{feature.desc}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="welcome-note">
            <FileSpreadsheet size={16} strokeWidth={1.75} />
            <span>Demo build. Records stay on this device.</span>
          </div>

          <div className="welcome-ctas">
            <Tactile
              variant="primary"
              className="welcome-primary-btn"
              ariaLabel="Continue to class selection"
              onClick={handleContinue}
            >
              <span className="btn-label">Get started</span>
            </Tactile>

            {onSettings && (
              <button
                type="button"
                className="link-quiet"
                aria-label="Open settings"
                onClick={() => {
                  haptic.select();
                  onSettings();
                }}
              >
                Settings
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

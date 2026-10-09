import { Check, FileSpreadsheet, Fingerprint, Shield, Users } from 'lucide-react';
import { Tactile } from '../components/atoms';
import { haptic } from '../data/utils';
import { loadSettings, saveSettings } from '../data/db';

const FEATURES = [
  {
    icon: <Shield size={20} strokeWidth={1.75} />,
    title: 'Your face or palm is your ID',
    desc: 'Check in with a look or a hand scan.',
  },
  {
    icon: <Users size={20} strokeWidth={1.75} />,
    title: 'Lists stay on this device',
    desc: 'Import the E-Class Record once, check in offline after that.',
  },
  {
    icon: <Check size={20} strokeWidth={1.75} />,
    title: 'SF2 file when you need it',
    desc: 'Export the attendance sheet for the class you picked.',
  },
];

/**
 * WelcomeScreen — first touch for AuRA.
 * Left-aligned narrow column. Hero holds 4 elements max:
 * mark, headline, subtext, one CTA. Feature block uses hairline
 * dividers (no tinted tiles competing with the brand mark).
 * No entrance stagger. Motion: none on this screen.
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
    <div className="screen" style={{ padding: 0 }}>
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
                <div className="feature-icon">{feature.icon}</div>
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

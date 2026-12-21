import { ChevronLeft, Download, Fingerprint, Hand, KeyRound, Moon, ScanFace, Settings, Smartphone, Sun, Trash2, Wifi } from 'lucide-react';
import { useAppLayout, useThemeMode } from '../theme/ThemeContext';
import {
  Button,
  Card,
  Chip,
  Dialog,
  IconButton,
  ListRow,
  ListStack,
  ScreenHeader,
  SegmentedControl,
  Sheet,
  StatusPill,
  TextField,
} from '../components/ui';

/**
 * Bench-only component gallery (?kit=1). Every control variant and state in
 * one place so consistency is inspectable instead of implied. Not linked from
 * the kiosk flow.
 */
export function KitGalleryScreen() {
  const { mode, toggle } = useThemeMode();
  const { layout, setLayout } = useAppLayout();

  return (
    <div className="screen kit-gallery">
      <ScreenHeader title="Component kit" right={<IconButton icon={<Settings size={20} />} label="Settings" variant="ghost" />} />

      <div className="kit-intro">
        <h1 className="kit-title">Class Record kit</h1>
        <p className="kit-lede">
          One hierarchy: primary, secondary, quiet, danger. Tint means selected. Color is state. Toggle the theme
          and the layout to see every state.
        </p>
        <div className="kit-toggles">
          <Button variant="secondary" full={false} icon={mode === 'dark' ? <Sun size={17} /> : <Moon size={17} />} onClick={toggle}>
            {mode === 'dark' ? 'Light mode' : 'Dark mode'}
          </Button>
          <SegmentedControl
            ariaLabel="Layout"
            value={layout}
            onChange={setLayout}
            options={[
              { value: 'phone', label: 'Phone' },
              { value: 'tablet', label: 'Tablet' },
            ]}
          />
        </div>
      </div>

      <section className="kit-section">
        <h2 className="kit-heading">Buttons</h2>
        <div className="kit-grid">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="quiet">Quiet action</Button>
          <Button variant="danger" icon={<Trash2 size={17} />}>Erase data</Button>
          <Button disabled>Disabled</Button>
          <Button variant="secondary" disabled>Disabled secondary</Button>
        </div>
        <div className="kit-stack">
          <Button size="lg" icon={<ScanFace size={20} />} title="Select biometric" subtitle="Check in with face or palm" />
          <Button variant="secondary" size="lg" icon={<Download size={20} />} title="Export attendance" subtitle="Save the attendance file (SF2)" />
        </div>
      </section>

      <section className="kit-section">
        <h2 className="kit-heading">Icon buttons</h2>
        <div className="kit-row">
          <IconButton icon={<ChevronLeft size={22} />} label="Back" />
          <IconButton icon={<Settings size={20} />} label="Settings" variant="ghost" />
          <IconButton icon={<Hand size={20} />} label="Flip camera" />
          <IconButton icon={<KeyRound size={20} />} label="Lock" />
        </div>
        <div className="kit-hero-strip">
          <IconButton icon={<Moon size={18} />} label="Theme" variant="hero" />
          <IconButton icon={<Settings size={18} />} label="Settings" variant="hero" />
          <span className="kit-hero-chip">10-Betelgeuse</span>
        </div>
      </section>

      <section className="kit-section">
        <h2 className="kit-heading">Segmented</h2>
        <SegmentedControl
          ariaLabel="Export format"
          value="monthly"
          onChange={() => {}}
          options={[
            { value: 'monthly', label: 'Monthly (official)' },
            { value: 'daily', label: 'Daily (demo)' },
          ]}
        />
      </section>

      <section className="kit-section">
        <h2 className="kit-heading">List rows</h2>
        <ListStack>
          <ListRow
            leading={<span className="kit-avatar">AS</span>}
            title="A. Santos"
            subtitle="LRN 1000 0000 0001"
            trailing={<span className="kit-check">✓</span>}
            selected
            onClick={() => {}}
          />
          <ListRow
            leading={<span className="kit-avatar">MR</span>}
            title="M. Reyes"
            subtitle="LRN 1000 0000 0002"
            trailing={<StatusPill tone="neutral">Logged</StatusPill>}
            logged
            onClick={() => {}}
          />
          <ListRow
            leading={<span className="kit-avatar">JC</span>}
            title="J. Cruz"
            subtitle="LRN 1000 0000 0003"
            trailing={<Wifi size={16} />}
            onClick={() => {}}
          />
          <ListRow
            leading={<span className="kit-avatar kit-avatar--danger"><Trash2 size={17} /></span>}
            title="Delete ALL data"
            subtitle="Erase every enrollment and attendance record"
            danger
            onClick={() => {}}
          />
        </ListStack>
      </section>

      <section className="kit-section">
        <h2 className="kit-heading">Chips and status</h2>
        <div className="kit-row kit-row--wrap">
          <Chip selected>Selected</Chip>
          <Chip>Resting</Chip>
          <StatusPill tone="success">On time</StatusPill>
          <StatusPill tone="late">Late</StatusPill>
          <StatusPill tone="danger">Failed</StatusPill>
          <StatusPill tone="primary">Next up</StatusPill>
          <StatusPill tone="neutral">Preview</StatusPill>
        </div>
      </section>

      <section className="kit-section">
        <h2 className="kit-heading">Fields</h2>
        <div className="kit-stack">
          <TextField label="PIN" inputMode="numeric" placeholder="Enter PIN" hint="4 digits" />
          <TextField label="Auto-clear date" type="date" error="Pick a date after today." />
        </div>
      </section>

      <section className="kit-section">
        <h2 className="kit-heading">Surfaces</h2>
        <Card>
          <div className="kit-card-title">Resting card</div>
          <p className="kit-card-text">Hairline border, no shadow. This is the default for every panel and receipt.</p>
        </Card>
        <div className="kit-overlay-sample">
          <Dialog ariaLabel="Dialog example">
            <div className="kit-dialog-title">Remove A's phone?</div>
            <p className="kit-dialog-text">The phone will stop working straight away.</p>
            <div className="kit-dialog-actions">
              <Button variant="secondary">Keep it</Button>
              <Button variant="danger">Remove</Button>
            </div>
          </Dialog>
        </div>
        <Sheet>
          <div className="kit-sheet-handle" />
          <div className="kit-card-title">Sheet surface</div>
          <p className="kit-card-text">The only floating surface a screen may have.</p>
          <div className="kit-row kit-row--wrap" style={{ marginTop: 12 }}>
            <Chip><Fingerprint size={12} /> Face</Chip>
            <Chip><Hand size={12} /> Palm</Chip>
            <Chip><Smartphone size={12} /> QR</Chip>
          </div>
        </Sheet>
      </section>
    </div>
  );
}

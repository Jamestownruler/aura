import { useEffect, useMemo, useState } from 'react';
import {
  AlarmClock, CalendarDays, Check, FileSpreadsheet, KeyRound, Moon, ScanLine, Smartphone, Sun, Tablet, Trash2, UserMinus,
} from 'lucide-react';
import { PinGateScreen, hasPin } from '../components/PinGate';
import { useAlert } from '../components/Alert';
import type { AlertButton } from '../components/Alert';
import {
  clearAllAttendance, deleteAllStudents, deleteRecordsByLRN, deleteStudent,
  getAllStudents, loadSettings, saveSettings,
} from '../data/db';
import type { AppSettings } from '../data/db';
import { haptic } from '../data/utils';
import { useAppLayout, useThemeMode } from '../theme/ThemeContext';
import { Button, Card, ListRow, ListStack, ScreenHeader, SegmentedControl, TextField } from '../components/ui';

/** Port of src/screens/SettingsScreen.tsx - gate -> menu -> change/delete/date. */
type Stage = 'gate' | 'menu' | 'change-pin' | 'delete' | 'date';

export function SettingsScreen({ onBack, onEnrolPhones }: {
  onBack: () => void;
  /** Opens the one-time phone setup (QR factor) - teacher-only, behind the PIN. */
  onEnrolPhones: () => void;
}) {
  const [settings, setSettings] = useState<AppSettings>({});
  const [stage, setStage] = useState<Stage>('gate');
  const alert = useAlert();

  useEffect(() => {
    setSettings(loadSettings());
  }, []);

  const persistSettings = (next: AppSettings) => {
    saveSettings(next);
    setSettings(next);
  };

  const confirmDeleteAll = () => {
    alert('Delete ALL data?',
      'This permanently deletes every enrollment and all attendance records on this device, then signs you back out of Settings.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Erase everything',
          style: 'destructive',
          onPress: () => {
            haptic.error();
            try {
              deleteAllStudents();
              clearAllAttendance();
              saveSettings({});
              setSettings({});
              setStage('gate');
            } catch (error) {
              console.error('Failed to wipe all data:', error);
              alert('Wipe Failed', 'Something went wrong while erasing data. Try again.');
            }
          },
        },
      ]);
  };

  const handleHeaderBack = () => {
    if (stage === 'delete' || stage === 'date') {
      setStage('menu');
      return;
    }
    onBack();
  };

  const pinExists = hasPin(settings);

  return (
    <div className="screen settings">
      {stage === 'gate' && (
        <div className="settings-fill">
          <PinGateScreen
            context="settings"
            title="Settings"
            onUnlocked={() => setStage('menu')}
            onExit={onBack}
          />
        </div>
      )}

      {stage === 'change-pin' && (
        <div className="settings-fill">
          <PinGateScreen
            context="settings"
            title="Change PIN"
            initialMode={pinExists ? 'change-verify' : 'create-pin'}
            onUnlocked={() => setStage('menu')}
            onAdminDone={() => setStage('menu')}
            onExit={() => setStage('menu')}
          />
        </div>
      )}

      {stage !== 'gate' && stage !== 'change-pin' && (
        <ScreenHeader title="Settings" onBack={handleHeaderBack} />
      )}

      {stage === 'menu' && (
        <MenuStage
          settings={settings}
          onChangePin={() => setStage('change-pin')}
          onDeleteStudent={() => setStage('delete')}
          onDeleteAll={confirmDeleteAll}
          onSetDate={() => setStage('date')}
          onEnrolPhones={onEnrolPhones}
          onSetExportFormat={(format) => persistSettings({ ...settings, sf2ExportFormat: format })}
        />
      )}

      {stage === 'delete' && <DeleteStage onBack={() => setStage('menu')} alert={alert} />}

      {stage === 'date' && (
        <DateStage settings={settings} setSettings={setSettings} onBack={() => setStage('menu')} />
      )}
    </div>
  );
}

function MenuStage({ settings, onChangePin, onDeleteStudent, onDeleteAll, onSetDate, onEnrolPhones, onSetExportFormat }: {
  settings: AppSettings;
  onChangePin: () => void;
  onDeleteStudent: () => void;
  onDeleteAll: () => void;
  onSetDate: () => void;
  onEnrolPhones: () => void;
  onSetExportFormat: (format: 'daily' | 'monthly') => void;
}) {
  const { mode: themeMode, setMode: setThemeMode } = useThemeMode();
  const { layout: layoutMode, setLayout } = useAppLayout();

  return (
    <div className="menu-scroll">
      <div className="menu-intro">
        <div className="menu-headline">Manage what AuRA stores on this device.</div>
      </div>

      <ListStack className="menu-list">
        <ListRow
          leading={<span className="menu-icon"><KeyRound size={20} /></span>}
          title="Change PIN"
          subtitle="Enter the current PIN, then choose a new 4-digit PIN"
          ariaLabel="Change PIN"
          onClick={onChangePin}
        />
        <ListRow
          leading={<span className="menu-icon"><ScanLine size={20} /></span>}
          title="Phone check-in"
          subtitle="Set up a student's phone as a second way to check in"
          ariaLabel="Phone check-in setup"
          onClick={onEnrolPhones}
        />
        <ListRow
          leading={<span className="menu-icon"><UserMinus size={20} /></span>}
          title="Delete student data"
          subtitle="Remove one student's records (e.g. transfer out)"
          ariaLabel="Delete student data"
          onClick={onDeleteStudent}
        />
        <ListRow
          leading={<span className="menu-icon menu-icon--danger"><Trash2 size={20} /></span>}
          title="Delete ALL data"
          subtitle="Erase every enrollment and attendance record"
          danger
          ariaLabel="Delete ALL data"
          onClick={onDeleteAll}
        />
        <ListRow
          leading={<span className="menu-icon menu-icon--late"><AlarmClock size={20} /></span>}
          title="Auto-clear date"
          subtitle={settings.autoClearDate ? `Set: ${settings.autoClearDate}` : 'No date set. Device data is kept until cleared'}
          ariaLabel="Auto-clear date"
          onClick={onSetDate}
        />
      </ListStack>

      <Card className="menu-card">
        <div className="menu-card-head">
          <span className="menu-icon"><FileSpreadsheet size={20} /></span>
          <div className="menu-copy">
            <div className="menu-title">SF2 export format</div>
            <div className="menu-subtitle">Monthly is the official form. Daily is a single-day log for demos.</div>
          </div>
        </div>
        <SegmentedControl
          ariaLabel="SF2 export format"
          value={settings.sf2ExportFormat === 'daily' ? 'daily' : 'monthly'}
          onChange={onSetExportFormat}
          options={[
            { value: 'monthly', label: <><CalendarDays size={15} /> Monthly (official)</> },
            { value: 'daily', label: <><Check size={15} /> Daily (demo)</> },
          ]}
        />
      </Card>

      <Card className="menu-card">
        <div className="menu-card-head">
          <span className="menu-icon">{themeMode === 'dark' ? <Moon size={20} /> : <Sun size={20} />}</span>
          <div className="menu-copy">
            <div className="menu-title">Appearance</div>
            <div className="menu-subtitle">Light for bright rooms, dark for dim halls.</div>
          </div>
        </div>
        <SegmentedControl
          ariaLabel="Appearance"
          value={themeMode}
          onChange={setThemeMode}
          options={[
            { value: 'light', label: <><Sun size={15} /> Light</> },
            { value: 'dark', label: <><Moon size={15} /> Dark</> },
          ]}
        />
      </Card>

      <Card className="menu-card">
        <div className="menu-card-head">
          <span className="menu-icon"><Tablet size={20} /></span>
          <div className="menu-copy">
            <div className="menu-title">Device</div>
            <div className="menu-subtitle">Reflow the interface for tablets or keep the phone layout.</div>
          </div>
        </div>
        <SegmentedControl
          ariaLabel="Device layout"
          value={layoutMode}
          onChange={setLayout}
          options={[
            { value: 'phone', label: <><Smartphone size={15} /> Phone</> },
            { value: 'tablet', label: <><Tablet size={15} /> Tablet</> },
          ]}
        />
      </Card>

      <Card className="privacy-card">
        <div className="privacy-title">Privacy note</div>
        <div className="privacy-text">
          AuRA stores a biometric template and attendance history on this device only. Nothing leaves the device
          until you export the SF2 file. Deleting a student removes their local template and history; deleting all
          data wipes every enrollment, attendance record, and this PIN.
        </div>
      </Card>
    </div>
  );
}

function DeleteStage({ onBack, alert }: {
  onBack: () => void;
  alert: (title: string, message?: string, buttons?: AlertButton[]) => void;
}) {
  const [candidates, setCandidates] = useState<{ name: string; lrn: string }[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const list = getAllStudents()
      .map((s) => ({ name: s.name, lrn: s.lrn }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
    setCandidates(list);
  }, []);

  const toggle = (lrn: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(lrn)) next.delete(lrn);
      else next.add(lrn);
      return next;
    });
  };

  const removeSelected = async () => {
    if (selected.size === 0 || busy) return;
    setBusy(true);
    try {
      for (const lrn of selected) {
        deleteStudent(lrn);
        deleteRecordsByLRN(lrn);
      }
      haptic.success();
      setCandidates((current) => current.filter((s) => !selected.has(s.lrn)));
      setSelected(new Set());
    } catch (error) {
      console.error('Failed to delete students:', error);
      haptic.error();
      alert('Delete Failed', 'Something went wrong while deleting. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="delete-wrap">
      <div className="delete-scroll">
        <div className="menu-intro">
          <div className="menu-headline">Select a student to remove their records.</div>
        </div>

        <div className="settings-roster">
          <div className="roster-scroll">
            {candidates.length === 0 ? (
              <div className="empty-state"><div className="empty-text">No enrolled students on this device.</div></div>
            ) : (
              candidates.map((student) => {
                const isSelected = selected.has(student.lrn);
                return (
                  <ListRow
                    key={student.lrn}
                    title={student.name}
                    subtitle={<>LRN <span className="mono">{student.lrn}</span></>}
                    trailing={
                      <span className={`check-box ${isSelected ? 'on' : ''}`}>
                        {isSelected && <Check size={13} strokeWidth={3} />}
                      </span>
                    }
                    selected={isSelected}
                    ariaLabel={`Select ${student.name}`}
                    onClick={() => toggle(student.lrn)}
                  />
                );
              })
            )}
          </div>
        </div>

        <Button
          size="lg"
          variant="danger"
          disabled={selected.size === 0 || busy}
          onClick={removeSelected}
          aria-label="Delete selected student data"
        >
          {busy ? 'Deleting…' : `Delete ${selected.size > 0 ? `(${selected.size})` : ''}`}
        </Button>
        <Button variant="secondary" onClick={onBack} aria-label="Back to settings">Back</Button>
      </div>
    </div>
  );
}

function DateStage({ settings, setSettings, onBack }: {
  settings: AppSettings;
  setSettings: (s: AppSettings) => void;
  onBack: () => void;
}) {
  const [value, setValue] = useState(settings.autoClearDate ?? '');
  const [saved, setSaved] = useState(false);

  // Fix-plan.md P2.12: require a real calendar date (UTC round-trip).
  const valid = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split('-').map(Number);
    if (m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }, [value]);

  const save = () => {
    if (!valid) return;
    haptic.success();
    const updated = { ...settings, autoClearDate: value };
    saveSettings(updated);
    setSettings(updated);
    setSaved(true);
  };

  const clear = () => {
    haptic.select();
    const updated: AppSettings = { ...settings, autoClearDate: undefined };
    saveSettings(updated);
    setSettings(updated);
    setValue('');
    setSaved(false);
  };

  return (
    <div className="menu-scroll">
      <div className="menu-intro">
        <div className="menu-headline">Auto-clear this device at the end of the school year.</div>
      </div>

      <Card className="date-card">
        <TextField
          label="Date (YYYY-MM-DD)"
          value={value}
          onChange={(e) => { setValue(e.target.value); setSaved(false); }}
          placeholder="e.g. 2027-03-31"
          autoCapitalize="none"
          inputMode="numeric"
          error={value.length > 0 && !valid ? 'Enter a real calendar date in YYYY-MM-DD form.' : undefined}
          hint={
            value.length > 0 && valid
              ? 'On this date, all enrollments and attendance are wiped the next time the app opens.'
              : undefined
          }
        />
        {saved && valid && <div className="date-answer-hint date-answer-hint--saved">Saved.</div>}
        <Button size="lg" className="date-save" disabled={!valid} onClick={save} aria-label="Save auto-clear date">
          Save date
        </Button>
        {settings.autoClearDate && (
          <Button variant="secondary" onClick={clear} aria-label="Remove auto-clear date">Remove date</Button>
        )}
        <Button variant="quiet" onClick={onBack} aria-label="Back to settings">Back</Button>
      </Card>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import {
  AlarmClock, CalendarDays, Check, FileSpreadsheet, KeyRound, Moon, ScanLine, Smartphone, Sun, Tablet, Trash2, UserMinus,
} from 'lucide-react';
import { BackButton, Glass, Tactile } from '../components/atoms';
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

/** Port of src/screens/SettingsScreen.tsx — gate → menu → change/delete/date. */
type Stage = 'gate' | 'menu' | 'change-pin' | 'delete' | 'date';

export function SettingsScreen({ onBack, onEnrolPhones }: {
  onBack: () => void;
  /** Opens the one-time phone setup (QR factor) — teacher-only, behind the PIN. */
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
    <div className="screen settings--polish">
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
        <div className="capture-header">
          <BackButton onClick={handleHeaderBack} />
          <span className="capture-header-title">Settings</span>
          <div className="header-spacer" />
        </div>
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

      <div className="menu-list">
        <Tactile className="menu-press" onClick={onChangePin} ariaLabel="Change PIN">
          <div className="menu-row">
            <div className="menu-icon" style={{ background: 'var(--primary-tint)' }}><KeyRound size={21} color="var(--primary)" /></div>
            <div className="menu-copy">
              <div className="menu-title">Change PIN</div>
              <div className="menu-subtitle">Enter the current PIN, then choose a new 4-digit PIN</div>
            </div>
          </div>
        </Tactile>

        <Tactile className="menu-press" onClick={onEnrolPhones} ariaLabel="Phone check-in setup">
          <div className="menu-row">
            <div className="menu-icon" style={{ background: 'var(--primary-tint)' }}><ScanLine size={21} color="var(--primary)" /></div>
            <div className="menu-copy">
              <div className="menu-title">Phone check-in</div>
              <div className="menu-subtitle">Set up a student's phone as a second way to check in</div>
            </div>
          </div>
        </Tactile>

        <Tactile className="menu-press" onClick={onDeleteStudent} ariaLabel="Delete student data">
          <div className="menu-row">
            <div className="menu-icon" style={{ background: 'var(--primary-tint)' }}><UserMinus size={21} color="var(--primary)" /></div>
            <div className="menu-copy">
              <div className="menu-title">Delete student data</div>
              <div className="menu-subtitle">Remove one student's records (e.g. transfer out)</div>
            </div>
          </div>
        </Tactile>

        <Tactile className="menu-press" onClick={onDeleteAll} ariaLabel="Delete ALL data">
          <div className="menu-row">
            <div className="menu-icon" style={{ background: 'var(--danger-tint)' }}><Trash2 size={21} color="var(--danger)" /></div>
            <div className="menu-copy">
              <div className="menu-title">Delete ALL data</div>
              <div className="menu-subtitle">Erase every enrollment and attendance record</div>
            </div>
          </div>
        </Tactile>

        <Tactile className="menu-press" onClick={onSetDate} ariaLabel="Auto-clear date">
          <div className="menu-row">
            <div className="menu-icon" style={{ background: 'var(--late-tint)' }}><AlarmClock size={21} color="var(--late)" /></div>
            <div className="menu-copy">
              <div className="menu-title">Auto-clear date</div>
              <div className="menu-subtitle">
                {settings.autoClearDate
                  ? `Set: ${settings.autoClearDate}`
                  : 'No date set. Device data is kept until cleared'}
              </div>
            </div>
          </div>
        </Tactile>

        <div className="menu-press format-card">
          <div className="menu-row menu-row--plain">
            <div className="menu-icon" style={{ background: 'var(--primary-tint)' }}><FileSpreadsheet size={21} color="var(--primary)" /></div>
            <div className="menu-copy">
              <div className="menu-title">SF2 export format</div>
              <div className="menu-subtitle">Monthly is the official form. Daily is a single-day log for demos.</div>
            </div>
          </div>
          <div className="format-row">
            <button
              type="button"
              className={`format-option ${settings.sf2ExportFormat !== 'daily' ? 'on' : ''}`}
              onClick={() => { haptic.select(); onSetExportFormat('monthly'); }}
              aria-pressed={settings.sf2ExportFormat !== 'daily'}
            >
              <CalendarDays size={17} />
              Monthly (official)
            </button>
            <button
              type="button"
              className={`format-option ${settings.sf2ExportFormat === 'daily' ? 'on' : ''}`}
              onClick={() => { haptic.select(); onSetExportFormat('daily'); }}
              aria-pressed={settings.sf2ExportFormat === 'daily'}
            >
              <Check size={17} />
              Daily (demo)
            </button>
          </div>
        </div>

        <div className="menu-press format-card">
          <div className="menu-row menu-row--plain">
            <div className="menu-icon" style={{ background: 'var(--primary-tint)' }}>
              {themeMode === 'dark' ? <Moon size={21} color="var(--primary)" /> : <Sun size={21} color="var(--primary)" />}
            </div>
            <div className="menu-copy">
              <div className="menu-title">Appearance</div>
              <div className="menu-subtitle">Light for bright rooms, dark for dim halls.</div>
            </div>
          </div>
          <div className="format-row">
            <button type="button" className={`format-option ${themeMode === 'light' ? 'on' : ''}`}
              onClick={() => { haptic.select(); setThemeMode('light'); }} aria-pressed={themeMode === 'light'}>
              <Sun size={17} /> Light
            </button>
            <button type="button" className={`format-option ${themeMode === 'dark' ? 'on' : ''}`}
              onClick={() => { haptic.select(); setThemeMode('dark'); }} aria-pressed={themeMode === 'dark'}>
              <Moon size={17} /> Dark
            </button>
          </div>
        </div>

        <div className="menu-press format-card">
          <div className="menu-row menu-row--plain">
            <div className="menu-icon" style={{ background: 'var(--primary-tint)' }}><Tablet size={21} color="var(--primary)" /></div>
            <div className="menu-copy">
              <div className="menu-title">Device</div>
              <div className="menu-subtitle">Reflow the interface for tablets or keep the phone layout.</div>
            </div>
          </div>
          <div className="format-row">
            <button type="button" className={`format-option ${layoutMode === 'phone' ? 'on' : ''}`}
              onClick={() => { haptic.select(); setLayout('phone'); }} aria-pressed={layoutMode === 'phone'}>
              <Smartphone size={17} /> Phone
            </button>
            <button type="button" className={`format-option ${layoutMode === 'tablet' ? 'on' : ''}`}
              onClick={() => { haptic.select(); setLayout('tablet'); }} aria-pressed={layoutMode === 'tablet'}>
              <Tablet size={17} /> Tablet
            </button>
          </div>
        </div>
      </div>

      <div>
        <Glass className="privacy-card">
          <div className="privacy-title">Privacy note</div>
          <div className="privacy-text">
            AuRA stores a biometric template and attendance history on this device only. Nothing leaves the device
            until you export the SF2 file. Deleting a student removes their local template and history; deleting all
            data wipes every enrollment, attendance record, and this PIN.
          </div>
        </Glass>
      </div>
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
    haptic.select();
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

        <Glass className="settings-roster-glass">
          <div className="roster-scroll">
            <div className="roster-content">
              {candidates.length === 0 ? (
                <div className="empty-state"><div className="empty-text">No enrolled students on this device.</div></div>
              ) : (
                candidates.map((student) => {
                  const isSelected = selected.has(student.lrn);
                  return (
                    <Tactile
                      key={student.lrn}
                      className={`student-row ${isSelected ? 'selected' : ''}`}
                      onClick={() => toggle(student.lrn)}
                      ariaLabel={`Select ${student.name}`}
                      ariaSelected={isSelected}
                    >
                      <div className="row-inner">
                        <div className="student-copy">
                          <div className="student-name">{student.name}</div>
                          <div className="student-id">LRN {student.lrn}</div>
                        </div>
                        <div className={`check-box ${isSelected ? 'on' : ''}`}>
                          {isSelected && <Check size={14} strokeWidth={3} />}
                        </div>
                      </div>
                    </Tactile>
                  );
                })
              )}
            </div>
          </div>
        </Glass>

        <button
          type="button"
          className="big-button"
          disabled={selected.size === 0 || busy}
          onClick={removeSelected}
          aria-label="Delete selected student data"
        >
          {busy ? 'Deleting…' : `Delete ${selected.size > 0 ? `(${selected.size})` : ''}`}
        </button>
        <button type="button" className="secondary-button" onClick={onBack} aria-label="Back to settings">Back</button>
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

      <Glass className="date-card">
        <div className="date-label">Date (YYYY-MM-DD)</div>
        <input
          className="text-input date-input"
          value={value}
          onChange={(e) => { setValue(e.target.value); setSaved(false); }}
          placeholder="e.g. 2027-03-31"
          autoCapitalize="none"
          inputMode="numeric"
        />
        {value.length > 0 && !valid && (
          <div className="date-hint">Enter a real calendar date in YYYY-MM-DD form.</div>
        )}
        {value.length > 0 && valid && (
          <div className="date-answer-hint date-answer-hint--spaced">
            On this date, all enrollments and attendance are wiped the next time the app opens.
          </div>
        )}
        {saved && valid && <div className="date-answer-hint date-answer-hint--saved">Saved.</div>}
        <button type="button" className="primary-button date-save" disabled={!valid} onClick={save} aria-label="Save auto-clear date">
          Save date
        </button>
        {settings.autoClearDate && (
          <button type="button" className="secondary-button" onClick={clear} aria-label="Remove auto-clear date">Remove date</button>
        )}
        <button type="button" className="secondary-button" onClick={onBack} aria-label="Back to settings">Back</button>
      </Glass>
    </div>
  );
}

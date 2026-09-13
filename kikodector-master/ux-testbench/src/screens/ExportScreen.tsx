import { useEffect, useRef, useState } from 'react';
import { Bluetooth, Download, HardDrive, Upload } from 'lucide-react';
import { Glass } from '../components/atoms';
import { useAlert } from '../components/Alert';
import { excelService } from '../services/excelService';
import * as syncService from '../services/syncService';
import { getAttendanceByDate, getAttendanceByMonth, getStudentsForSection, loadSettings } from '../data/db';
import type { SectionId } from '../data/db';
import { toLocalDateKey, playVoice } from '../data/utils';
import { getSection } from '../config/sections';

/** Port of src/screens/ExportScreen.tsx — same cards/copy, browser save/share. */
export function ExportScreen({ onBack, section }: { onBack: () => void; section: SectionId }) {
  const activeSection = getSection(section);
  const selectedDate = toLocalDateKey(new Date());
  const [records, setRecords] = useState<ReturnType<typeof getAttendanceByDate>>([]);
  const [roster, setRoster] = useState<{ lrn: string; name: string; gender: 'M' | 'F' }[]>([]);
  const [exporting, setExporting] = useState<null | 'bluetooth' | 'otg'>(null);
  const [format, setFormat] = useState<'daily' | 'monthly'>('monthly');
  const monthKey = selectedDate.slice(0, 7);
  const alert = useAlert();
  // Sync outbox: pending rows waiting to leave the device.
  const [pending, setPending] = useState<{ attendance: number; students: number } | null>(null);
  const [syncing, setSyncing] = useState<null | 'push' | 'pull'>(null);
  const pullInputRef = useRef<HTMLInputElement | null>(null);

  const refreshPending = () => {
    setPending(syncService.getPendingCounts());
  };
  useEffect(() => {
    refreshPending();
  }, []);

  useEffect(() => {
    setRecords(getAttendanceByDate(selectedDate, section));
    setRoster(getStudentsForSection(section).map((s) => ({ lrn: s.lrn, name: s.name, gender: s.gender })));
    const settings = loadSettings();
    if (settings.sf2ExportFormat === 'daily' || settings.sf2ExportFormat === 'monthly') {
      setFormat(settings.sf2ExportFormat);
    }
  }, [selectedDate, section]);

  const handleExport = async (method: 'bluetooth' | 'otg') => {
    setExporting(method);
    try {
      const exportRoster = roster.length > 0 ? roster : [];
      let workbook;
      let filename;
      if (format === 'monthly') {
        const monthRecords = getAttendanceByMonth(monthKey, section);
        if (monthRecords.length === 0) {
          alert('No Records', `No attendance records found for ${monthKey} — ${activeSection.name}`);
          return;
        }
        workbook = excelService.generateSF2Monthly(monthRecords, monthKey, exportRoster, activeSection.name);
        filename = excelService.generateMonthlyFilename(monthKey, activeSection.name);
      } else {
        const dateRecords = getAttendanceByDate(selectedDate, section);
        if (dateRecords.length === 0) {
          alert('No Records', 'No attendance records found for this date');
          return;
        }
        workbook = excelService.generateSF2Attendance(dateRecords, selectedDate, exportRoster, activeSection?.name);
        filename = excelService.generateFilename(selectedDate, activeSection.name);
      }

      if (method === 'bluetooth' && typeof navigator.share === 'function') {
        // Share sheet parity: hand the real file to the browser share menu.
        const data = await workbookBlob(workbook);
        const file = new File([data], filename, { type: XLSX_MIME });
        try {
          await navigator.share({ files: [file], title: filename });
          return;
        } catch (e) {
          // user cancelled or share unsupported for files — fall through to download
          if ((e as Error)?.name === 'AbortError') return;
        }
      }

      excelService.downloadWorkbook(workbook, filename);
      playVoice('export_done');
      alert('File Saved', `Saved as ${filename} to your downloads.`);
    } catch (error) {
      console.error('Export failed:', error);
      alert('Export Failed', 'Failed to export attendance file');
    } finally {
      setExporting(null);
    }
  };

  const uniqueRecords = Array.from(new Map(records.map((r) => [r.lrn, r])).values());
  const presentCount = uniqueRecords.filter((r) => r.status === 'ON TIME').length;
  const lateCount = uniqueRecords.filter((r) => r.status === 'LATE').length;
  const totalStudents = roster.length;
  const absentCount = Math.max(totalStudents - uniqueRecords.length, 0);

  return (
    <div className="screen" style={{ maxWidth: 592, margin: '0 auto', width: '100%' }}>
      <div className="capture-header">
        <button type="button" className="back-button" onClick={onBack} aria-label="Go back">←</button>
        <span className="capture-header-title">Export Attendance</span>
        <div className="header-spacer" />
      </div>

      <div className="export-scroll">
        <Glass className="export-card">
          <div className="export-label">Today</div>
          <div className="export-date">{selectedDate}</div>
          <div className="export-label">
            Export format: {format === 'monthly' ? `Monthly SF2 (${monthKey})` : 'Daily log'} — change in Settings
          </div>
        </Glass>

        <Glass className="export-card">
          <div className="export-summary-title">Attendance Summary</div>
          <div className="export-row"><span className="export-row-label">Present (On Time)</span><span className="export-row-value">{presentCount}</span></div>
          <div className="export-row"><span className="export-row-label">Late</span><span className="export-row-value">{lateCount}</span></div>
          <div className="export-row"><span className="export-row-label">Absent</span><span className="export-row-value">{absentCount}</span></div>
          <div className="export-row"><span className="export-row-label">Total</span><span className="export-row-value">{totalStudents}</span></div>
        </Glass>

        {uniqueRecords.length === 0 && (
          <div className="empty-hint">No check-ins yet today — records appear here after students check in.</div>
        )}

        <button
          type="button"
          className="export-press"
          disabled={exporting !== null}
          onClick={() => handleExport('bluetooth')}
          aria-label="Share attendance file"
        >
          <div className="export-button">
            <div className="export-icon">
              {exporting === 'bluetooth' ? <div className="spinner" /> : <Bluetooth size={23} />}
            </div>
            <div style={{ flex: 1, textAlign: 'left' }}>
              <div className="export-title">Share file</div>
              <div className="export-subtitle">Send via share menu (Bluetooth, Nearby Share, apps)</div>
            </div>
          </div>
        </button>

        <Glass className="export-card">
          <div className="export-summary-title">Backup</div>
          <div className="export-row-label" style={{ marginBottom: 8 }}>
            {pending
              ? `${pending.attendance + pending.students} record${pending.attendance + pending.students === 1 ? '' : 's'} waiting to leave this device`
              : 'Checking…'}
          </div>
          <div className="export-row-label">
            Push saves a backup file you keep; Pull restores one onto this tablet.
            Biometrics never leave the device.
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
            <button
              type="button"
              className="format-option"
              style={syncing === 'push' ? { background: 'var(--primary)', borderColor: 'var(--primary)', color: '#fff' } : undefined}
              disabled={syncing !== null}
              onClick={() => { setSyncing('push'); try {
                const bundle = syncService.buildBundle();
                if (bundle.rowKeys.attendance.length === 0 && bundle.rowKeys.students.length === 0) {
                  alert('Nothing to back up', 'Every record has already left this device.');
                } else {
                  const blob = new Blob([bundle.json], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `AURA_SYNC_${syncService.getDeviceId()}_${selectedDate.replace(/-/g, '')}.json`;
                  document.body.appendChild(a);
                  a.click();
                  a.remove();
                  setTimeout(() => URL.revokeObjectURL(url), 4000);
                  // The file is on disk — only now may the outbox clear.
                  syncService.markPushed(bundle.rowKeys, bundle.generatedAt);
                  refreshPending();
                }
              } finally { setSyncing(null); } }}
              aria-label="Push backup file"
            >
              <Download size={17} /> Push backup
            </button>
            <button
              type="button"
              className="format-option"
              disabled={syncing !== null}
              onClick={() => { pullInputRef.current?.click(); }}
              aria-label="Pull backup file"
            >
              <Upload size={17} /> Pull backup
            </button>
            <input
              ref={pullInputRef}
              type="file"
              accept=".json,application/json,application/octet-stream"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file || syncing) return;
                setSyncing('pull');
                try {
                  const result = syncService.applyBundle(JSON.parse(await file.text()));
                  alert('Backup merged',
                    `Check-ins: ${result.attendanceApplied} added, ${result.attendanceSkipped} already newer.
` +
                    `Learners: ${result.studentsApplied} added or updated, ${result.studentsSkipped} already newer.`);
                } catch (error) {
                  console.error('Sync pull failed:', error);
                  alert('Merge failed', 'That file could not be read as an AuRA backup.');
                } finally {
                  setSyncing(null);
                  refreshPending();
                }
              }}
            />
          </div>
        </Glass>

        <button
          type="button"
          className="export-press"
          disabled={exporting !== null}
          onClick={() => handleExport('otg')}
          aria-label="Save attendance file to a folder"
        >
          <div className="export-button">
            <div className="export-icon">
              {exporting === 'otg' ? <div className="spinner" /> : <HardDrive size={23} />}
            </div>
            <div style={{ flex: 1, textAlign: 'left' }}>
              <div className="export-title">Save to folder</div>
              <div className="export-subtitle">Pick a folder — find it over USB later</div>
            </div>
          </div>
        </button>

        <Glass className="export-card" style={{ marginBottom: 0 }}>
          <div className="instructions-title">How to Export</div>
          <div className="instructions-section">Share file</div>
          <div className="step-row"><span className="step-number">1.</span><span className="step-text">Tap Share file to generate the Excel file</span></div>
          <div className="step-row"><span className="step-number">2.</span><span className="step-text">Pick a target (Bluetooth, Nearby Share, or an app) from the share menu</span></div>
          <div className="step-row"><span className="step-number">3.</span><span className="step-text">Accept the transfer on the receiving device</span></div>
          <div className="instructions-section">Save to folder</div>
          <div className="step-row"><span className="step-number">1.</span><span className="step-text">Tap Save to folder and choose where the file goes</span></div>
          <div className="step-row"><span className="step-number">2.</span><span className="step-text">Connect this device to a computer with a USB cable</span></div>
          <div className="step-row"><span className="step-number">3.</span><span className="step-text">Allow file transfer on the device, then open the folder you picked</span></div>
          <div className="step-row"><span className="step-number">4.</span><span className="step-text">Copy the {format === 'monthly' ? `SF2_Monthly_${monthKey}` : `SF2_Attendance_${selectedDate}`} file to the computer</span></div>
          <div className="note-text">Note: the exported file is in SF2 format with all {totalStudents} students, their attendance status, time, and check-in method.</div>
        </Glass>
      </div>
    </div>
  );
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function workbookBlob(workbook: Parameters<typeof excelService.downloadWorkbook>[0]): Promise<Blob> {
  const data = await import('xlsx').then((XLSX) => XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }));
  return new Blob([data], { type: XLSX_MIME });
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleDot, FileSpreadsheet, Hand, Lock, ScanFace, Search, UserPlus } from 'lucide-react';
import { Avatar, BackButton, Glass, Tactile } from '../components/atoms';
import type { Student } from '../components/atoms';
import { getSection } from '../config/sections';
import { useAlert } from '../components/Alert';
import { getAllStudents, getClass, getStudentsForSection, upsertStudent } from '../data/db';
import type { SectionId } from '../data/db';
import { getInitials, getAvatarPalette, haptic, playVoice } from '../data/utils';
import { loadScanOutcome, produceEnrollmentScan } from '../sim/recognition';
import { generatePlaceholderLrn, normalizeName, parseEclassRecord } from '../services/rosterImport';
import type { EclassMeta, ParsedStudent } from '../services/rosterImport';
import { useTrackingSim, useWebCamera } from '../hooks/useWebCamera';

/**
 * Port of src/screens/EnrollmentSessionScreen.tsx — "5 of 23 enrolled" list,
 * clay depth-as-state rows, next-student card, search on 20+, Lock button,
 * the guided capture overlay (face → palm with immediate commits), and the
 * DepEd E-Class Record roster import (real parser, browser file input).
 */

interface SessionStudent extends Student {}

interface ImportPreview {
  fileName: string;
  meta: EclassMeta;
  students: ParsedStudent[];
  warnings: string[];
  existing: Map<string, { lrn: string; section: SectionId | undefined }>;
}

export function EnrollmentSessionScreen({ section, onLock, onExit }: {
  section: SectionId;
  onLock: () => void;
  onExit: () => void;
}) {
  const sectionConfig = getSection(section);
  const [students, setStudents] = useState<SessionStudent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [captureFor, setCaptureFor] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Manual stragglers: a learner the ECR never listed.
  const [addOpen, setAddOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addGender, setAddGender] = useState<'M' | 'F'>('M');
  const [addLrn, setAddLrn] = useState('');

  const commitAdd = () => {
    const trimmed = addName.trim();
    if (!trimmed) {
      alert("Enter the learner's name first.");
      return;
    }
    const provided = addLrn.trim();
    if (provided && !/^\d{12}$/.test(provided)) {
      alert('LRNs are 12 digits. Leave the field empty to auto-generate one.');
      return;
    }
    const key = normalizeName(trimmed);
    const lrn = provided || generatePlaceholderLrn(key, addGender, 0, section);
    if (getStudentsForSection(section).some((s) => s.lrn === lrn)) {
      alert(`${trimmed} is already in this class.`);
      return;
    }
    upsertStudent(lrn, { name: trimmed, gender: addGender, section });
    haptic.success();
    setAddOpen(false);
    setAddName('');
    setAddLrn('');
    setAddGender('M');
    load();
  };
  const alert = useAlert();

  const load = useCallback(() => {
    try {
      const rows = getStudentsForSection(section);
      const list = rows.map((row, index) => {
        const [avatar, avatarText] = getAvatarPalette(index);
        return {
          id: row.lrn,
          lrn: row.lrn,
          name: row.name,
          gender: row.gender,
          hasFace: row.hasFace,
          hasPalm: row.hasPalm,
          initials: getInitials(row.name),
          avatar,
          avatarText,
        };
      });
      const rank = (s: SessionStudent) => (s.hasFace && s.hasPalm ? 2 : s.hasFace || s.hasPalm ? 1 : 0);
      list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
      setStudents(list);
    } catch (error) {
      console.error('Failed to load enrollment states:', error);
      setStudents([]);
    } finally {
      setLoaded(true);
    }
  }, [section]);

  useEffect(() => {
    load();
  }, [load]);

  const enrolledCount = students.filter((s) => s.hasFace || s.hasPalm).length;
  const doneCount = students.filter((s) => s.hasFace && s.hasPalm).length;
  const nextStudent = students.find((s) => !s.hasFace || !s.hasPalm) ?? null;

  const filtered = useMemo(() => {
    if (!query.trim()) return students;
    const q = query.trim().toLowerCase();
    return students.filter((s) => s.name.toLowerCase().includes(q) || s.id.includes(q));
  }, [students, query]);

  // ---------------------------------------------------------------- import

  const pickAndParse = async () => {
    if (importBusy) return;
    fileInputRef.current?.click();
  };

  const handleFileChosen = async (file: File | undefined) => {
    if (!file || importBusy) return;
    setImportBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseEclassRecord(new Uint8Array(buffer));
      if (!parsed.ok) {
        setImportPreview(null);
        alert('Import failed', parsed.error);
        return;
      }
      const existing = new Map<string, { lrn: string; section: SectionId | undefined }>();
      for (const student of getStudentsForSection(section)) {
        const key = normalizeName(student.name);
        if (key && !existing.has(key)) {
          existing.set(key, { lrn: student.lrn, section: student.section });
        }
      }
      setImportPreview({
        fileName: file.name,
        meta: parsed.meta,
        students: parsed.students,
        warnings: parsed.warnings,
        existing,
      });
    } catch (error) {
      console.error('Roster import failed:', error);
      alert('Import failed', 'Could not read that file. Export the E-Class Record from Excel as .xlsx and try again.');
    } finally {
      setImportBusy(false);
    }
  };

  const commitImport = async () => {
    if (!importPreview || importBusy) return;
    setImportBusy(true);
    try {
      const adoptedByName = new Map<string, number>();
      const usedLrns = new Set<string>();
      for (const student of importPreview.students) {
        const key = normalizeName(student.name);
        const occurrence = adoptedByName.get(key) ?? 0;
        adoptedByName.set(key, occurrence + 1);
        const existing = occurrence === 0 ? importPreview.existing.get(key) : undefined;
        // Placeholders recomputed with the class id (parser ids carry no
        // section) so cross-class same-name learners never collide.
        const lrn =
          existing && !usedLrns.has(existing.lrn)
            ? existing.lrn
            : generatePlaceholderLrn(key, student.gender, occurrence, section);
        usedLrns.add(lrn);
        upsertStudent(lrn, {
          name: student.name,
          gender: student.gender,
          section,
        });
      }
      haptic.success();
      setImportPreview(null);
      load();
    } catch (error) {
      console.error('Failed to save imported roster:', error);
      haptic.error();
      alert('Import failed', 'Something went wrong while saving the roster. Try again.');
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <div className="screen">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,application/octet-stream"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          void handleFileChosen(file);
        }}
      />

      <div className="session-header">
        <BackButton onClick={onExit} />
        <span className="session-title">Enroll {sectionConfig.name}</span>
        <button type="button" className="lock-button" onClick={() => { haptic.select(); onLock(); }} aria-label="Lock enrollment session">
          <Lock size={17} />
        </button>
      </div>

      <div className="session-scroll">
        <div className="progress-card">
          <div className="progress-count">{enrolledCount} of {students.length} enrolled</div>
          <div className="progress-detail">{doneCount} with face and palm, {enrolledCount - doneCount} partial.</div>
          {students.length > 0 && (
            <div className="progress-track">
              <div className="progress-fill" style={{ flex: enrolledCount / students.length }} />
              <div style={{ flex: Math.max(students.length - enrolledCount, 1) }} />
            </div>
          )}
        </div>

        <Tactile className="import-card" disabled={importBusy} onClick={pickAndParse}
          ariaLabel="Import roster from a DepEd E-Class Record file">
          <div className="import-icon"><FileSpreadsheet size={19} /></div>
          <div className="import-copy">
            <div className="import-title">{importBusy ? 'Reading file…' : 'Import roster'}</div>
            <div className="import-subtitle">From a DepEd E-Class Record (.xlsx)</div>
          </div>
        </Tactile>

        <Tactile
          className="import-card"
          onClick={() => { haptic.select(); setAddOpen(true); }}
          ariaLabel="Add a learner manually">
          <div className="import-icon"><UserPlus size={19} /></div>
          <div className="import-copy">
            <div className="import-title">Add learner</div>
            <div className="import-subtitle">For stragglers the ECR missed</div>
          </div>
        </Tactile>

        {loaded && nextStudent && (
          <div>
            <Tactile
              className="next-card"
              onClick={() => { haptic.select(); setCaptureFor(nextStudent.id); }}
              ariaLabel={`Enroll next: ${nextStudent.name}`}
            >
              <Avatar student={nextStudent} small />
              <div className="next-copy">
                <div className="next-label">Next student</div>
                <div className="next-name">{nextStudent.name}</div>
                <div className="next-state">
                  {!nextStudent.hasFace && !nextStudent.hasPalm
                    ? 'Needs face and palm'
                    : nextStudent.hasFace
                      ? 'Needs palm'
                      : 'Needs face'}
                </div>
              </div>
              <div className="next-arrow"><CircleDot size={20} /></div>
            </Tactile>
          </div>
        )}

        {students.length > 20 && (
          <div className="search-wrap">
            <Search size={16} color="var(--text-secondary)" />
            <input
              className="search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a student"
            />
          </div>
        )}

        <Glass className={`list-glass ${loaded && filtered.length === 0 ? 'list-glass--empty' : ''}`}>
          <div className="list-scroll">
            <div className="roster-content">
              {loaded && filtered.length === 0 && (
                <div className="empty-state">
                  <div className="empty-text">
                    {students.length === 0
                      ? 'No students in this class yet. Import the roster first.'
                      : 'No student matches that search.'}
                  </div>
                </div>
              )}
              {filtered.map((student) => {
                const done = student.hasFace && student.hasPalm;
                const partial = student.hasFace || student.hasPalm;
                return (
                  <Tactile
                    key={student.id}
                    onClick={() => { haptic.select(); setCaptureFor(student.id); }}
                    className={`student-row enroll-row ${done ? 'enroll-done' : partial ? 'enroll-partial' : 'enroll-none'}`}
                    ariaLabel={`Enroll ${student.name}${done ? ', complete' : partial ? ', partial' : ''}`}
                  >
                    <div className="row-inner">
                      <Avatar student={student} small />
                      <div className="student-copy">
                        <div className={`student-name ${done ? 'logged' : ''}`}>{student.name}</div>
                        <div className="student-id">LRN {student.id}</div>
                      </div>
                      {done ? (
                        <div className="logged-pill">
                          <Check size={13} strokeWidth={3} /> Enrolled
                        </div>
                      ) : (
                        <div className="state-chips">
                          <StateChip icon="face" on={Boolean(student.hasFace)} label="Face" />
                          <StateChip icon="palm" on={Boolean(student.hasPalm)} label="Palm" />
                        </div>
                      )}
                    </div>
                  </Tactile>
                );
              })}
            </div>
          </div>
        </Glass>
      </div>

      {importPreview !== null && (
        <ImportPreviewOverlay
          preview={importPreview}
          section={section}
          sectionName={sectionConfig.name}
          busy={importBusy}
          onCommit={commitImport}
          onCancel={() => { if (!importBusy) setImportPreview(null); }}
        />
      )}

      {addOpen && (
        <div className="overlay">
          <div className="overlay-card">
            <div className="overlay-title">Add learner</div>
            <div className="overlay-kicker">Manual entry</div>

            <div className="field-label" style={{ marginTop: 12 }}>Full name</div>
            <input
              className="text-input"
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder="Surname, First Name M."
              autoFocus
            />

            <div className="field-label" style={{ marginTop: 12 }}>LRN (optional)</div>
            <input
              className="text-input"
              value={addLrn}
              onChange={(e) => setAddLrn(e.target.value)}
              placeholder="12 digits. Leave empty to auto-generate"
              inputMode="numeric"
              maxLength={12}
            />

            <div className="field-label" style={{ marginTop: 12 }}>Gender</div>
            <div style={{ display: 'flex', gap: 10 }}>
              {[['M', 'Male'], ['F', 'Female']].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`format-option ${addGender === value ? 'on' : ''}`}
                  onClick={() => { haptic.select(); setAddGender(value as 'M' | 'F'); }}
                  aria-pressed={addGender === value}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="capture-stage-btn"
              disabled={!addName.trim()}
              onClick={commitAdd}
              aria-label="Add learner to this class"
            >
              Add to class
            </button>
            <button
              type="button"
              className="capture-secondary"
              onClick={() => { setAddOpen(false); setAddName(''); setAddLrn(''); }}
              aria-label="Cancel adding learner"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {captureFor !== null && (() => {
        const student = students.find((s) => s.id === captureFor);
        if (!student) return null;
        return (
          <EnrollmentCaptureOverlay
            section={section}
            student={student}
            onDone={() => { setCaptureFor(null); load(); }}
          />
        );
      })()}
    </div>
  );
}

function StateChip({ icon, on, label }: { icon: 'face' | 'palm'; on: boolean; label: string }) {
  const Icon = icon === 'face' ? ScanFace : Hand;
  return (
    <div className={`chip ${on ? 'on' : 'off'}`}>
      <Icon size={13} className={`chip-icon ${on ? 'on' : ''}`} strokeWidth={2.4} />
      <span className={`chip-text ${on ? 'on' : ''}`}>{label}</span>
    </div>
  );
}

/** Port of the EnrollmentCaptureScreen overlay — real camera, simulated gate/collision. */
function EnrollmentCaptureOverlay({ section, student, onDone }: {
  section: SectionId;
  student: SessionStudent;
  onDone: () => void;
}) {
  type CaptureStage = 'face' | 'palm' | 'done';
  const [stage, setStage] = useState<CaptureStage>(student.hasFace && !student.hasPalm ? 'palm' : 'face');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [facing] = useState<'front' | 'back'>('front');
  const { videoRef, permission } = useWebCamera(facing);
  useTrackingSim(videoRef, permission === 'granted' && !busy, stage === 'palm' ? 'palm' : 'face');

  const capture = async () => {
    if (busy || stage === 'done') return;
    setBusy(true);
    setMessage(stage === 'face' ? 'Checking face…' : 'Scanning palm…');
    try {
      await new Promise((r) => setTimeout(r, 850));
      const outcome = loadScanOutcome();
      const result = produceEnrollmentScan(outcome, stage === 'face' ? 'face' : 'palm');
      if (!result.ok) {
        haptic.error();
        setMessage(result.message);
        return;
      }
      // Commit immediately — merge semantics keep the other biometric safe.
      upsertStudent(student.id, {
        name: student.name,
        section,
        ...(stage === 'face' ? { hasFace: true } : { hasPalm: true }),
      });
      haptic.success();
      playVoice('export_done');
      if (stage === 'face') {
        setMessage('Face saved. Now the palm.');
        setStage('palm');
      } else {
        setMessage(null);
        setStage('done');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay">
      <div className="overlay-card">
        <div className="overlay-title">{student.name}</div>
        <div className="overlay-kicker">{stage === 'face' ? '1 · Face' : '2 · Palm'}</div>

        <div className="camera-box">
          <video ref={videoRef} className="camera-video front" playsInline muted />
          {permission !== 'granted' && (
            <div className="camera-placeholder-fallback">
              {permission === 'requesting' ? 'Initializing camera...' : 'Camera unavailable'}
            </div>
          )}
          {stage === 'palm' && (
            <div className="palm-guide">
              <div className="palm-guide-text">Hold the hand flat over the box</div>
            </div>
          )}
        </div>

        {message && <div className="capture-body">{message}</div>}

        <button
          type="button"
          className="capture-stage-btn"
          disabled={busy || stage === 'done'}
          onClick={capture}
          aria-label={stage === 'face' ? 'Capture face' : 'Capture palm'}
        >
          {busy ? 'Working…' : stage === 'face' ? 'Capture face' : 'Capture palm'}
        </button>
        <button type="button" className="capture-secondary" onClick={onDone} aria-label="Back to enrollment list">
          Back to list
        </button>
      </div>
    </div>
  );
}

/** Port of ImportPreviewOverlay — parse confirmation before anything commits. */
function ImportPreviewOverlay({ preview, section, sectionName, busy, onCommit, onCancel }: {
  preview: ImportPreview;
  section: SectionId;
  sectionName: string;
  busy: boolean;
  onCommit: () => void;
  onCancel: () => void;
}) {
  const maleCount = preview.students.filter((s) => s.gender === 'M').length;
  const femaleCount = preview.students.length - maleCount;
  const adoptedCount = new Set(
    preview.students.map((s) => normalizeName(s.name)).filter((key) => preview.existing.has(key))
  ).size;
  const metaLines = [
    preview.meta.gradeSection,
    preview.meta.schoolName,
    preview.meta.teacher,
    preview.meta.schoolYear ? `SY ${preview.meta.schoolYear}` : undefined,
  ].filter(Boolean) as string[];

  return (
    <div className="overlay">
      <div className="overlay-card wide">
        <div className="overlay-title">{preview.fileName}</div>
        <div className="overlay-kicker">E-Class Record</div>

        {metaLines.length > 0 ? (
          metaLines.map((line) => <div key={line} className="preview-meta">{line}</div>)
        ) : (
          <div className="preview-meta">The header is blank in this file.</div>
        )}

        <div className="preview-count">
          {preview.students.length > 0
            ? `${preview.students.length} learners · ${maleCount} M / ${femaleCount} F`
            : 'No learner names yet'}
        </div>

        {preview.students.length > 0 && adoptedCount > 0 && (
          <div className="preview-meta">{adoptedCount} already enrolled. Their records will be kept.</div>
        )}
        {preview.warnings.map((warning) => (
          <div key={warning} className="preview-warn">{warning}</div>
        ))}
        {preview.students.length === 0 && (
          <div className="preview-warn">
            This template is empty. Fill the MALE/FEMALE names in the INPUT DATA sheet first.
          </div>
        )}

        {preview.students.length > 0 && (
          <div className="preview-list">
            {preview.students.map((student) => {
              const existing = preview.existing.get(normalizeName(student.name));
              // Section values are dynamic class ids — compare by id, label
              // by the other class's name.
              const adoptedHere = existing?.section === section;
              const otherClass = existing?.section ? getClass(existing.section) : undefined;
              return (
                <div key={student.lrn} className="preview-row">
                  <span className="preview-name">{student.name}</span>
                  <span className="preview-chip">{student.gender}</span>
                  {existing && (
                    <span className={`preview-chip ${adoptedHere ? 'on' : 'move'}`}>
                      {adoptedHere ? 'Enrolled' : `From ${otherClass?.name ?? 'another class'}`}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {preview.students.length > 0 && (
          <div className="preview-note">
            Learners not already enrolled get a device-generated ID (starts with 9) until a real LRN is added.
          </div>
        )}

        <button
          type="button"
          className="capture-stage-btn"
          disabled={preview.students.length === 0 || busy}
          onClick={onCommit}
          aria-label={`Import ${preview.students.length} students into ${sectionName}`}
        >
          {busy ? 'Importing…' : `Import ${preview.students.length || ''} into ${sectionName}`}
        </button>
        <button type="button" className="capture-secondary" onClick={onCancel} disabled={busy} aria-label="Cancel import">
          Cancel
        </button>
      </div>
    </div>
  );
}

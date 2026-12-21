import * as XLSX from 'xlsx';
import { LocalStudent } from '../config/localStudents';
import { AttendanceRecord } from '../types/storage';

export const excelService = {
  /**
   * Generate SF2 format Excel file for attendance.
   *
   * The roster must be provided by the caller (bundled students PLUS any
   * on-device enrollments) so every student who can check in can also
   * appear on the official sheet.
   */
  generateSF2Attendance(
    records: AttendanceRecord[],
    date: string,
    students: LocalStudent[],
    sectionName?: string
  ): XLSX.WorkBook {
    const workbook = XLSX.utils.book_new();

    // Header rows (SF2 format)
    const headerData = [
      ['SCHOOL ATTENDANCE REPORT (SF2)'],
      [`Section: ${sectionName ?? 'Class'}`],
      ['Date:', date],
      [], // Empty row
      ['LRN', 'Student Name', 'Gender', 'Date', 'Time In', 'Status', 'Method', 'Confidence', 'Verified']
    ];

    // Deduplicate first: one row per student (latest check-in wins), and the
    // summary below is computed from THIS map so rows and totals always agree.
    const attendanceMap = new Map<string, AttendanceRecord>();
    records.forEach(record => {
      const existing = attendanceMap.get(record.lrn);
      if (!existing || existing.timestamp <= record.timestamp) {
        attendanceMap.set(record.lrn, record);
      }
    });

    // Data rows - include all students
    const dataRows = students.map(student => {
      const attendance = attendanceMap.get(student.lrn);

      if (attendance) {
        // The Verified column reports the strict verification result:
        // face AND palm check-ins require a template match from the
        // selected student, so both read YES only when identity passed.
        const verifiedDisplay =
          attendance.verified ? 'YES' : 'NO';
        return [
          student.lrn,
          student.name,
          student.gender || 'M',
          attendance.timestamp ? new Date(attendance.timestamp).toLocaleDateString() : date,
          attendance.time,
          attendance.status,
          attendance.method.toUpperCase(),
          attendance.confidence.toFixed(3),
          verifiedDisplay
        ];
      } else {
        // Student not present
        return [
          student.lrn,
          student.name,
          student.gender || 'M',
          date,
          '',
          'ABSENT',
          '',
          '',
          ''
        ];
      }
    });

    // Footer rows (summary) — derived from the deduplicated map above.
    const presentRecords = [...attendanceMap.values()];
    const presentCount = presentRecords.filter(r => r.status === 'ON TIME').length;
    const lateCount = presentRecords.filter(r => r.status === 'LATE').length;
    const absentCount = Math.max(students.length - presentRecords.length, 0);

    const footerData = [
      [], // Empty row
      [], // Empty row
      ['SUMMARY'],
      ['Total Students:', students.length],
      ['Present (On Time):', presentCount],
      ['Late:', lateCount],
      ['Absent:', absentCount],
      [], // Empty row
      ['Prepared by:', '', '', '', '', '', 'Approved by:'],
      ['', '', '', '', '', ''],
      ['', '', '', '', '', '']
    ];

    // Combine all data
    const allData = [...headerData, ...dataRows, ...footerData];

    // Create worksheet
    const worksheet = XLSX.utils.aoa_to_sheet(allData);

    // Set column widths
    worksheet['!cols'] = [
      { wch: 15 }, // LRN
      { wch: 30 }, // Student Name
      { wch: 10 }, // Gender
      { wch: 15 }, // Date
      { wch: 10 }, // Time In
      { wch: 15 }, // Status
      { wch: 10 }, // Method
      { wch: 12 }, // Confidence
      { wch: 10 }  // Verified
    ];

    // Add worksheet to workbook
    XLSX.utils.book_append_sheet(workbook, worksheet, 'SF2 Attendance');

    return workbook;
  },

  /**
   * OFFICIAL-layout monthly SF2 grid (the real DepEd form):
   *   Male learners section, then Female learners section, columns = days
   *   1..31 with weekday letters, cells = time-in ('*' suffixed when late),
   *   'x' when absent on a day school was in session (any student has a
   *   record), blank otherwise; per-learner Present/Absent totals; merged
   *   title rows; monthly summary.
   *
   * monthKey = 'YYYY-MM'. Daily export (generateSF2Attendance) stays
   * untouched for demos.
   */
  generateSF2Monthly(
    monthRecords: AttendanceRecord[],
    monthKey: string,
    students: LocalStudent[],
    section: string
  ): XLSX.WorkBook {
    const workbook = XLSX.utils.book_new();
    const [yearStr, monthStr] = monthKey.split('-');
    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10); // 1-based
    const daysInMonth = new Date(year, month, 0).getDate();
    const monthName = new Date(year, month - 1, 1).toLocaleString('en-PH', { month: 'long' });
    const totalCols = 2 + daysInMonth + 2; // No., Name, days, P, A

    // Latest record per learner per day (a learner may check in twice).
    const byDay = new Map<number, Map<string, AttendanceRecord>>();
    monthRecords.forEach((r) => {
      const day = new Date(r.timestamp).getDate();
      if (new Date(r.timestamp).getFullYear() !== year || new Date(r.timestamp).getMonth() + 1 !== month) return;
      let dayMap = byDay.get(day);
      if (!dayMap) { dayMap = new Map(); byDay.set(day, dayMap); }
      const existing = dayMap.get(r.lrn);
      if (!existing || existing.timestamp <= r.timestamp) dayMap.set(r.lrn, r);
    });
    // A day is "in session" when any learner has a record that day.
    const sessionDays = new Set<number>(byDay.keys());

    const cellFor = (lrn: string, day: number): string | '' => {
      const rec = byDay.get(day)?.get(lrn);
      if (!rec) return sessionDays.has(day) ? 'x' : '';
      const hhmm = (rec.time || '').split(' ')[0];
      return rec.status === 'LATE' ? `${hhmm}*` : hhmm;
    };

    const learnerRow = (idx: number, st: LocalStudent): (string | number)[] => {
      let present = 0;
      const cells: (string | number)[] = [idx, st.name];
      for (let d = 1; d <= daysInMonth; d++) {
        const c = cellFor(st.lrn, d);
        if (c && c !== 'x') present++;
        cells.push(c);
      }
      cells.push(present, Math.max(sessionDays.size - present, 0));
      return cells;
    };

    const headerData: (string | number)[][] = [
      ['SCHOOL ATTENDANCE REPORT (SF2)'],
      [`Section: ${section}`, '', `Month: ${monthName} ${year}`],
      [],
      ['No.', 'LEARNER NAME', ...Array.from({ length: daysInMonth }, (_, i) => i + 1), 'P', 'A'],
      ['', '', ...Array.from({ length: daysInMonth }, (_, i) =>
        ['S', 'M', 'T', 'W', 'T', 'F', 'S'][new Date(year, month - 1, i + 1).getDay()]), '', ''],
    ];

    const sectionHeader = (label: string): (string | number)[][] => [[label]];
    const males = students.filter((s) => (s.gender || 'M') === 'M').sort((a, b) => a.name.localeCompare(b.name));
    const females = students.filter((s) => (s.gender || 'M') === 'F').sort((a, b) => a.name.localeCompare(b.name));

    const dataRows: (string | number)[][] = [
      ...sectionHeader('MALE LEARNERS'),
      ...males.map((st, i) => learnerRow(i + 1, st)),
      ...sectionHeader('FEMALE LEARNERS'),
      ...females.map((st, i) => learnerRow(males.length + i + 1, st)),
    ];

    const footerData: (string | number)[][] = [
      [],
      ['SUMMARY'],
      ['School days with records:', sessionDays.size],
      ['Male learners:', males.length, 'Female learners:', females.length],
      ['Total learners:', students.length],
      [],
      ['Prepared by:', '', '', 'Approved by:'],
      ['', '', ''],
    ];

    const allData = [...headerData, ...dataRows, ...footerData];
    const worksheet = XLSX.utils.aoa_to_sheet(allData);
    worksheet['!cols'] = [
      { wch: 5 }, { wch: 28 },
      ...Array.from({ length: daysInMonth }, () => ({ wch: 7 })),
      { wch: 6 }, { wch: 6 },
    ];
    // Merged title rows across the full grid width.
    worksheet['!merges'] = [
      { s: { r: 0, c: 0 }, e: { r: 0, c: totalCols - 1 } },
      { s: { r: 1, c: 0 }, e: { r: 1, c: Math.floor(totalCols / 2) } },
      { s: { r: 1, c: Math.floor(totalCols / 2) + 1 }, e: { r: 1, c: totalCols - 1 } },
    ];
    XLSX.utils.book_append_sheet(workbook, worksheet, `SF2 ${monthName} ${year}`);
    return workbook;
  },

  generateMonthlyFilename(monthKey: string, sectionName?: string): string {
    const suffix = sectionName ? `_${sectionName.replace(/[^A-Za-z0-9-]/g, '')}` : '';
    return `SF2_Monthly_${monthKey}${suffix}.xlsx`;
  },

  /**
   * Serialize workbook to base64 directly via SheetJS — valid in React
   * Native (no btoa) and avoids manual byte-string conversion entirely.
   */
  workbookToBase64(workbook: XLSX.WorkBook): string {
    return XLSX.write(workbook, { type: 'base64', bookType: 'xlsx' });
  },

  /**
   * Generate filename for attendance export
   */
  generateFilename(date: string, sectionName?: string): string {
    const suffix = sectionName ? `_${sectionName.replace(/[^A-Za-z0-9-]/g, '')}` : '';
    return `SF2_Attendance_${date.replace(/\//g, '-')}${suffix}.xlsx`;
  }
};

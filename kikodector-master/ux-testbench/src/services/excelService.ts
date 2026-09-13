import * as XLSX from 'xlsx';
import type { AttendanceRow } from '../data/db';

/**
 * Port of src/services/excelService.ts — byte-for-byte the same SF2 layouts;
 * on the bench the workbook downloads via the browser instead of SAF/sharing.
 */

export const excelService = {
  generateSF2Attendance(records: AttendanceRow[], date: string, students: Array<{ lrn: string; name: string; gender: 'M' | 'F' }>, sectionName?: string): XLSX.WorkBook {
    const workbook = XLSX.utils.book_new();
    const headerData = [
      ['SCHOOL ATTENDANCE REPORT (SF2)'],
      [`Section: ${sectionName ?? 'Class'}`],
      ['Date:', date],
      [],
      ['LRN', 'Student Name', 'Gender', 'Date', 'Time In', 'Status', 'Method', 'Confidence', 'Verified'],
    ];

    const attendanceMap = new Map<string, AttendanceRow>();
    records.forEach((record) => {
      const existing = attendanceMap.get(record.lrn);
      if (!existing || existing.timestamp <= record.timestamp) attendanceMap.set(record.lrn, record);
    });

    const dataRows = students.map((student) => {
      const attendance = attendanceMap.get(student.lrn);
      if (attendance) {
        return [
          student.lrn,
          student.name,
          student.gender || 'M',
          attendance.timestamp ? new Date(attendance.timestamp).toLocaleDateString() : date,
          attendance.time,
          attendance.status,
          attendance.method.toUpperCase(),
          attendance.confidence.toFixed(3),
          attendance.verified ? 'YES' : 'NO',
        ];
      }
      return [student.lrn, student.name, student.gender || 'M', date, '', 'ABSENT', '', '', ''];
    });

    const presentRecords = [...attendanceMap.values()];
    const presentCount = presentRecords.filter((r) => r.status === 'ON TIME').length;
    const lateCount = presentRecords.filter((r) => r.status === 'LATE').length;
    const absentCount = Math.max(students.length - presentRecords.length, 0);

    const footerData = [
      [], [],
      ['SUMMARY'],
      ['Total Students:', students.length],
      ['Present (On Time):', presentCount],
      ['Late:', lateCount],
      ['Absent:', absentCount],
      [],
      ['Prepared by:', '', '', '', '', '', 'Approved by:'],
      ['', '', '', '', '', ''],
      ['', '', '', '', '', ''],
    ];

    const worksheet = XLSX.utils.aoa_to_sheet([...headerData, ...dataRows, ...footerData]);
    worksheet['!cols'] = [{ wch: 15 }, { wch: 30 }, { wch: 10 }, { wch: 15 }, { wch: 10 }, { wch: 15 }, { wch: 10 }, { wch: 12 }, { wch: 10 }];
    XLSX.utils.book_append_sheet(workbook, worksheet, 'SF2 Attendance');
    return workbook;
  },

  generateSF2Monthly(
    monthRecords: AttendanceRow[],
    monthKey: string,
    students: Array<{ lrn: string; name: string; gender: 'M' | 'F' }>,
    section: string
  ): XLSX.WorkBook {
    const workbook = XLSX.utils.book_new();
    const [yearStr, monthStr] = monthKey.split('-');
    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10);
    const daysInMonth = new Date(year, month, 0).getDate();
    const monthName = new Date(year, month - 1, 1).toLocaleString('en-PH', { month: 'long' });
    const totalCols = 2 + daysInMonth + 2;

    const byDay = new Map<number, Map<string, AttendanceRow>>();
    monthRecords.forEach((r) => {
      const d = new Date(r.timestamp);
      const day = d.getDate();
      if (d.getFullYear() !== year || d.getMonth() + 1 !== month) return;
      let dayMap = byDay.get(day);
      if (!dayMap) { dayMap = new Map(); byDay.set(day, dayMap); }
      const existing = dayMap.get(r.lrn);
      if (!existing || existing.timestamp <= r.timestamp) dayMap.set(r.lrn, r);
    });
    const sessionDays = new Set<number>(byDay.keys());

    const cellFor = (lrn: string, day: number): string | '' => {
      const rec = byDay.get(day)?.get(lrn);
      if (!rec) return sessionDays.has(day) ? 'x' : '';
      const hhmm = (rec.time || '').split(' ')[0];
      return rec.status === 'LATE' ? `${hhmm}*` : hhmm;
    };

    const learnerRow = (idx: number, st: { lrn: string; name: string }): (string | number)[] => {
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

    const males = students.filter((s) => (s.gender || 'M') === 'M').sort((a, b) => a.name.localeCompare(b.name));
    const females = students.filter((s) => (s.gender || 'M') === 'F').sort((a, b) => a.name.localeCompare(b.name));

    const dataRows: (string | number)[][] = [
      ...[['MALE LEARNERS']],
      ...males.map((st, i) => learnerRow(i + 1, st)),
      ...[['FEMALE LEARNERS']],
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

    const worksheet = XLSX.utils.aoa_to_sheet([...headerData, ...dataRows, ...footerData]);
    worksheet['!cols'] = [
      { wch: 5 }, { wch: 28 },
      ...Array.from({ length: daysInMonth }, () => ({ wch: 7 })),
      { wch: 6 }, { wch: 6 },
    ];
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

  generateFilename(date: string, sectionName?: string): string {
    const suffix = sectionName ? `_${sectionName.replace(/[^A-Za-z0-9-]/g, '')}` : '';
    return `SF2_Attendance_${date.replace(/\//g, '-')}${suffix}.xlsx`;
  },

  /** Browser download (the SAF/OTG legs of the native flow). */
  downloadWorkbook(workbook: XLSX.WorkBook, filename: string): void {
    const data = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
    const blob = new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
};

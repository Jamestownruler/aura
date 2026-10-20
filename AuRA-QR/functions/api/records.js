// AuRA sync receiver — GET /api/records
//
// The research-facing read side. Everything the kiosk has pushed, as CSV or
// JSON, for analysis.
//
// AUTH
//   A bearer token in `Authorization`, compared against the `AURA_READ_TOKEN`
//   secret. This is a SEPARATE token from the write token on purpose: the
//   kiosk only ever holds the write token, so a compromised or borrowed
//   device can add check-ins but cannot read the whole class's history.
//
// QUERIES
//   ?format=csv|json   (default csv)
//   ?from=YYYY-MM-DD   inclusive lower bound on school_date
//   ?to=YYYY-MM-DD     inclusive upper bound on school_date
//   ?section=am|pm     optional filter
//   ?table=attendance|students|classes|pushes  (default attendance)
//
// CSV is written for a spreadsheet: no quoting games, RFC4180 quoting where a
// value contains a comma, quote or newline, and a UTF-8 BOM so Excel opens it
// with the right characters instead of mojibake.

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };
const CSV_HEADERS = {
  'content-type': 'text/csv; charset=utf-8',
  'content-disposition': 'attachment; filename="aura-attendance.csv"',
};

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/** RFC4180: quote when the value contains a comma, quote, CR or LF. */
function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function toCsv(rows, columns) {
  const head = columns.join(',');
  const body = rows.map((row) => columns.map((c) => csvCell(row[c])).join(',')).join('\n');
  // The BOM is what stops Excel on Windows guessing the encoding wrong.
  return `\ufeff${head}\n${body}\n`;
}

const TABLES = {
  attendance: {
    columns: [
      'lrn',
      'name',
      'gender',
      'section',
      'school_date',
      'timestamp',
      'time',
      'status',
      'method',
      'confidence',
      'verified',
      'device_id',
      'received_at',
    ],
    order: 'school_date, timestamp, lrn',
  },
  students: {
    columns: ['lrn', 'name', 'gender', 'section', 'updated_at', 'device_id', 'received_at'],
    order: 'lrn',
  },
  classes: {
    columns: ['id', 'name', 'period', 'mode', 'created_at', 'device_id', 'received_at'],
    order: 'id',
  },
  pushes: {
    columns: ['id', 'device_id', 'received_at', 'attendance', 'students', 'classes'],
    order: 'id',
  },
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function onRequestGet({ request, env }) {
  const auth = request.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!env.AURA_READ_TOKEN || !safeEqual(token, env.AURA_READ_TOKEN)) {
    return json({ ok: false, error: 'unauthorised' }, 401);
  }

  const url = new URL(request.url);
  const requested = url.searchParams.get('table') ?? 'attendance';
  const table = Object.prototype.hasOwnProperty.call(TABLES, requested) ? requested : 'attendance';
  const spec = TABLES[table];
  const format = (url.searchParams.get('format') ?? 'csv').toLowerCase();

  const where = [];
  const binds = [];

  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (from && DATE_RE.test(from)) {
    where.push('school_date >= ?');
    binds.push(from);
  }
  if (to && DATE_RE.test(to)) {
    where.push('school_date <= ?');
    binds.push(to);
  }
  const section = url.searchParams.get('section');
  if (section && table === 'attendance') {
    where.push('section = ?');
    binds.push(section.slice(0, 16));
  }

  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sql = `SELECT ${spec.columns.join(', ')} FROM ${table} ${clause} ORDER BY ${spec.order}`;

  const statement = env.AURA_DB.prepare(sql);
  const result = binds.length ? await statement.bind(...binds).all() : await statement.all();
  const rows = result?.results ?? [];

  if (format === 'json') {
    return json({ ok: true, table, count: rows.length, rows });
  }
  return new Response(toCsv(rows, spec.columns), { status: 200, headers: CSV_HEADERS });
}

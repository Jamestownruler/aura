// Minimal Chrome DevTools Protocol client.
//
// WHY NOT PLAYWRIGHT
//   Playwright or Puppeteer would do this, but each pulls a browser download
//   and a large dependency tree into a repo whose PWA deliberately ships with
//   none. The surface actually needed here is small: launch a headless browser,
//   open one page, evaluate expressions in it, read the console. That is a
//   handful of CDP messages.
//
//   Node 22+ ships a global WebSocket, so this needs no packages at all.
//
// WHAT IS *NOT* FAKED
//   Nothing that the test is about. The page runs its own real getUserMedia,
//   its real <video>, its real canvas and its own vendored jsQR. The only thing
//   substituted is the sensor: Chromium's --use-file-for-fake-video-capture
//   feeds a .y4m in as camera frames. Nothing in the code under test is
//   replaced, stubbed or shimmed.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

export function findBrowser() {
  const found = CANDIDATES.find((p) => existsSync(p));
  return found ?? null;
}

/**
 * Launch headless Chromium/Edge and return a connected session.
 *
 * @param {object}   opts
 * @param {string}   opts.videoFile  .y4m to present as the camera
 * @param {number[]} [opts.extraArgs]
 */
export async function launch({ videoFile, extraArgs = [], timeoutMs = 30000 } = {}) {
  const bin = findBrowser();
  if (!bin) throw new Error(`no Chromium-family browser found; tried:\n  ${CANDIDATES.join('\n  ')}`);

  const profile = await mkdtemp(join(tmpdir(), 'aura-cdp-'));

  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,

    // The fake camera. The first flag installs the fake device; the second
    // says what it "sees". Together they make getUserMedia() resolve with a
    // stream carrying our video, with no permission prompt.
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    ...(videoFile ? [`--use-file-for-fake-video-capture=${videoFile}`] : []),

    // Determinism and quiet.
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--mute-audio',
    ...extraArgs,
  ];

  const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => {
      reject(new Error(`browser did not report a devtools endpoint in ${timeoutMs}ms\n${buf.slice(-800)}`));
    }, timeoutMs);

    const onData = (d) => {
      buf += d.toString();
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); proc.stderr.off('data', onData); resolve(m[1]); }
    };
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`browser exited early (code ${code})\n${buf.slice(-800)}`));
    });
  });

  const cdp = await CDP.connect(wsUrl);

  return {
    bin,
    cdp,
    async close() {
      try { await cdp.send('Browser.close'); } catch { /* already gone */ }
      cdp.dispose();
      if (!proc.killed) proc.kill();
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}

export class CDP {
  #ws;
  #id = 0;
  #pending = new Map();
  #handlers = new Map();

  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const cdp = new CDP(ws);
      ws.addEventListener('open', () => resolve(cdp), { once: true });
      ws.addEventListener('error', () => reject(new Error(`cannot connect to ${url}`)), { once: true });
    });
  }

  constructor(ws) {
    this.#ws = ws;
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id !== undefined) {
        const p = this.#pending.get(msg.id);
        if (!p) return;
        this.#pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else p.resolve(msg.result);
      } else if (msg.method) {
        for (const h of this.#handlers.get(msg.method) ?? []) h(msg.params);
      }
    });
  }

  on(method, handler) {
    if (!this.#handlers.has(method)) this.#handlers.set(method, []);
    this.#handlers.get(method).push(handler);
  }

  send(method, params = {}, sessionId) {
    const id = ++this.#id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#ws.send(JSON.stringify(payload));
    });
  }

  dispose() { try { this.#ws.close(); } catch { /* ignore */ } }

  /** Open a page target and return a session bound to it. */
  async newPage(url = 'about:blank') {
    // Capture the connection: the `session` object's methods are plain method
    // shorthand, so `this` inside them is the session, not the CDP client, and
    // `this.on(...)` throws.
    const cdp = this;
    const { targetId } = await this.send('Target.createTarget', { url });
    const { sessionId } = await this.send('Target.attachToTarget', { targetId, flatten: true });

    const session = {
      targetId,
      sessionId,
      cdp,
      send: (method, params) => cdp.send(method, params, sessionId),

      /** Navigate and wait for the load event. */
      async goto(dest, { timeoutMs = 20000 } = {}) {
        const loaded = new Promise((resolve, reject) => {
          const t = setTimeout(() => reject(new Error(`navigation to ${dest} timed out`)), timeoutMs);
          cdp.on('Page.loadEventFired', () => { clearTimeout(t); resolve(); });
        });
        await session.send('Page.enable');
        await session.send('Page.navigate', { url: dest });
        await loaded;
      },

      /**
       * Evaluate an async expression in the page and return its value.
       *
       * Exceptions are rethrown with the page's own stack, because a CDP
       * error object otherwise reads as "exception thrown" with no indication
       * of what actually broke inside the code under test.
       */
      async eval(expression, { timeoutMs = 30000 } = {}) {
        const r = await Promise.race([
          session.send('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true,
            userGesture: true,
          }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('page eval timed out')), timeoutMs)),
        ]);

        if (r.exceptionDetails) {
          const e = r.exceptionDetails;
          const desc = e.exception?.description ?? e.text;
          throw new Error(`page threw:\n${desc}`);
        }
        return r.result?.value;
      },
    };

    await session.send('Runtime.enable');
    await session.send('Page.enable');
    if (url !== 'about:blank') await session.goto(url);
    return session;
  }
}
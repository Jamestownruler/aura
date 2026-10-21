// The dev loop, end to end, across two real pages.
//
//   test/dummy-qrs.html  (the kiosk half: dummy enrolment + daily challenge)
//        |  scans
//        v
//   pwa/index.html        (the phone half: enrol, answer, show the response)
//        |  answer code
//        v
//   test/dummy-qrs.html  (the verifier: ACCEPT or REJECT)
//
// WHY THIS IS A TEST AND NOT A MANUAL STEP
//   The point of the dev page is that the PHONE half can be tried on real
//   glass before anyone builds the Expo app. If the page, the PWA and the
//   verifier disagree about the protocol, that has to show up here, not on a
//   student's phone.
//
// WHAT IS AND IS NOT EXERCISED
//   The camera is NOT: the payload is fed in through app.onScanned, exactly as
//   e2e/app.e2e.mjs feeds its challenge. app.e2e.mjs already proves that a
//   camera-delivered QR is decoded and enrolled - that path is unchanged by
//   this work, and both suites run together.
//
// RUN
//   node AuRA-QR/e2e/dev-qr.e2e.mjs

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';
import { writeQrVideo } from './fake-camera.mjs';
import { challengeResponse, totpAtCounter as totpAtCounterPhone } from '../pwa/hmac-core.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  ok    ${name}${detail ? ` — ${detail}` : ''}`); }
  else { fail++; console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
  return ok;
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml',
};

function serve(root) {
  const server = createServer(async (req, res) => {
    let body;
    let type;
    try {
      const rel = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
      const file = join(root, rel);
      if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
      body = await readFile(file);
      type = MIME[extname(file)] ?? 'application/octet-stream';
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, port: server.address().port })));
}

async function waitFor(s, expr, { timeoutMs = 25000, label = expr } = {}) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const v = await s.eval(expr);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`timed out waiting for: ${label}`);
}

const { server, port } = await serve(ROOT);
const origin = `http://127.0.0.1:${port}`;

console.log('\ndev QR loop — the dummy codes, the phone app, and the verifier\n');

let handle;
try {
  handle = await launch({});

  // --- the dev page: it must mint real, well-formed codes ------------------
  const dev = await handle.cdp.newPage(`${origin}/test/dummy-qrs.html`);
  await waitFor(dev, `document.getElementById('payloadEnrol').textContent.length > 0`, { label: 'dev page codes' });

  const enrol = await dev.eval(`document.getElementById('payloadEnrol').textContent`);
  const challenge = await dev.eval(`document.getElementById('payloadChallenge').textContent`);

  check('the dev page mints an enrolment code', enrol.startsWith('aura://e?v=1&lrn='), enrol.slice(0, 42));
  check('the dev page mints a challenge code', challenge.startsWith('aura://c?v=1&lrn='), challenge.slice(0, 42));
  check('the enrolment code carries a secret', /secret=/.test(enrol));
  check('the challenge code carries NO secret', !/secret=/.test(challenge));
  check('the dev page renders both codes as a QR',
    await dev.eval(`document.querySelectorAll('#qrEnrol svg, #qrChallenge svg').length === 2`));

  // --- the phone: enrol, then answer --------------------------------------
  const phone = await handle.cdp.newPage(`${origin}/pwa/index.html`);
  await waitFor(phone, 'window.__auraReady === true', { label: 'phone boot' });

  check('the phone boots to an explicit Not enrolled state',
    await phone.eval(`document.getElementById('enrolBadge').textContent === 'Not enrolled'`));

  await phone.eval(`window.__auraApp.onScanned(${JSON.stringify(enrol)})`);
  await waitFor(phone, `window.__auraApp.state === 'enrolled'`, { label: 'enrolment' });

  check('the phone enrols from the dummy code',
    await phone.eval(`window.__auraApp.state === 'enrolled'`),
    await phone.eval(`document.getElementById('enrolBadge').textContent`));

  await phone.eval(`window.__auraApp.onScanned(${JSON.stringify(challenge)})`);
  await waitFor(phone, `window.__auraApp.state === 'result'`, { label: 'the answer' });

  const response = await phone.eval(`window.__auraApp.responsePayload`);
  check('the phone answers the dummy challenge', typeof response === 'string' && response.startsWith('aura://r?'));

  // The answer must be readable as text, because that is what the student
  // copies when the kiosk's camera cannot read the screen.
  check('the answer is on screen as text',
    await phone.eval(`(() => {
      const el = document.getElementById('responseText');
      return !!el && !el.hidden && el.textContent.startsWith('aura://r?');
    })()`),
    await phone.eval(`document.getElementById('responseText').textContent.slice(0, 34)`));

  // --- the relaunch that used to look like a de-enrolment ------------------
  //
  // Force-closing the app and opening it again must NOT tell the student they
  // have been de-enrolled. The enrolment is in localStorage; the SELECTION of
  // which student this phone is was in memory, and it was never restored, so a
  // relaunch dropped back to "Not enrolled" with the enrolment still sitting
  // there. This is the check that it cannot come back.
  //
  // It goes last in this section on purpose: the reload replaces the page, so
  // anything after it would be asserting against a fresh, empty screen.
  await phone.goto(`${origin}/pwa/index.html`, { timeoutMs: 30000 });
  await waitFor(phone, 'window.__auraReady === true', { label: 'relaunch' });

  check('after a relaunch the enrolment is still there',
    await phone.eval(`window.localStorage.getItem('aura.qr.v1.enrolment.999999999999') !== null`));

  check('after a relaunch the phone is still enrolled',
    await phone.eval(`window.__auraApp.state === 'enrolled'`),
    await phone.eval(`document.getElementById('enrolBadge').textContent`));

  check('after a relaunch the student\'s name is back',
    await phone.eval(`document.getElementById('whoName').textContent === 'Test, Dummy'`),
    await phone.eval(`document.getElementById('whoName').textContent`));

  // --- the rotating code: the number on the phone ------------------------
  //
  // The PIN factor is the QR factor with the camera taken out: the phone
  // shows a 4-digit code derived from the SAME secret, and the student types
  // it into the kiosk. The kiosk computes the code from the secret it holds,
  // so the number on the phone and the number the kiosk expects have to be
  // the same number.
  //
  // The expected value is computed HERE, from the secret, by the pure-JS
  // reference implementation - not read back from the app. Reading it from
  // the app would prove only that the app agrees with itself.
  const phoneSecret = (await dev.eval(`window.__auraDev`)).secret;
  const shown = await phone.eval(`({
    code: document.getElementById('totpCode').textContent.trim(),
    panelVisible: !document.getElementById('totpPanel').hidden,
    fill: document.getElementById('totpFill').style.width,
  })`);

  check('the phone shows a rotating code once enrolled',
    shown.panelVisible === true && /^\d{4}$/.test(shown.code), shown.code);

  const nowSeconds = Math.floor(Date.now() / 1000);
  const step = Math.floor(nowSeconds / 60);
  // Any of the three live steps is a code the kiosk would accept, so all
  // three are fair — the drift window is the point.
  const expected = new Set([
    totpAtCounterPhone(phoneSecret, step - 1, 4),
    totpAtCounterPhone(phoneSecret, step, 4),
    totpAtCounterPhone(phoneSecret, step + 1, 4),
  ]);

  check('the number on the phone is one the kiosk would accept',
    expected.has(shown.code),
    `shown ${shown.code}, expected one of ${[...expected].join('/')}`);

  check('the phone shows a countdown for the code', /%$/.test(shown.fill ?? ''), shown.fill);

  // --- the way OUT --------------------------------------------------------
  //
  // A student who enrolled once and wants to enrol again must be able to. The
  // "Re-enrol" button needs a NEW code from a kiosk, so without a forget
  // button the app was a one-way door: it said "Enrolled" and the only way
  // forward was a code the student could not get.
  {
    // confirm() has to be answered, not left to auto-dismiss.
    let dialogs = 0;
    const onDialog = () => {
      dialogs += 1;
      void phone.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    };
    handle.cdp.on('Page.javascriptDialogOpening', onDialog);

    await phone.eval(`document.getElementById('btn-settings-open').click()`);
    await new Promise((r) => setTimeout(r, 400));
    check('settings offers a way to forget the phone',
      await phone.eval(`!!document.getElementById('btn-forget')`));

    await phone.eval(`document.getElementById('btn-forget').click()`);
    await new Promise((r) => setTimeout(r, 900));

    check('forgetting asks first', dialogs === 1, `${dialogs} dialog(s)`);
    check('after forgetting the phone is not enrolled',
      await phone.eval(`window.__auraApp.state === 'unenrolled'`),
      await phone.eval(`document.getElementById('enrolBadge').textContent`));
    check('forgetting clears the stored key',
      await phone.eval(`window.localStorage.getItem('aura.qr.v1.enrolment.999999999999') === null`));
  }

  // --- the PIN factor: the number typed in -------------------------------
  //
  // The number on the phone, typed into the dev page's PIN box. That is the
  // PIN check-in with the kiosk standing in for the dev page: same secret,
  // same step, same one-use rule.
  await dev.eval(`(() => {
    document.getElementById('pinInput').value = ${JSON.stringify(shown.code)};
    document.getElementById('pinVerify').click();
  })()`);
  await new Promise((r) => setTimeout(r, 400));
  const pinVerdict = await dev.eval(`document.getElementById('pinVerdict').textContent`);
  check('the number on the phone is ACCEPTED when typed in',
    pinVerdict.startsWith('ACCEPT'), pinVerdict);

  await dev.eval(`(() => {
    document.getElementById('pinInput').value = ${JSON.stringify(shown.code)};
    document.getElementById('pinVerify').click();
  })()`);
  await new Promise((r) => setTimeout(r, 400));
  const pinReplay = await dev.eval(`document.getElementById('pinVerdict').textContent`);
  check('the same number typed twice is refused',
    pinReplay.includes('already been used'), pinReplay);

  await dev.eval(`(() => {
    document.getElementById('pinInput').value = '0000';
    document.getElementById('pinVerify').click();
  })()`);
  await new Promise((r) => setTimeout(r, 400));
  const pinWrong = await dev.eval(`document.getElementById('pinVerdict').textContent`);
  check('a wrong number is refused',
    pinWrong.startsWith('That is not the number'), pinWrong);

  // --- the verifier: the loop closes --------------------------------------
  await dev.eval(`(() => {
    document.getElementById('answer').value = ${JSON.stringify(response)};
    document.getElementById('verify').click();
  })()`);
  const verdict = await dev.eval(`document.getElementById('verdict').textContent`);

  check('the verifier ACCEPTS the phone\u2019s answer', verdict.startsWith('ACCEPT'), verdict);

  // --- and it must still reject a wrong answer ----------------------------
  await dev.eval(`(() => {
    document.getElementById('answer').value = 'aura://r?v=1&lrn=999999999999&resp=0000000000000000';
    document.getElementById('verify').click();
  })()`);
  const badVerdict = await dev.eval(`document.getElementById('verdict').textContent`);
  check('the verifier REJECTS a wrong answer', badVerdict.startsWith('REJECT'), badVerdict);

  // --- the camera leg: the answer QR read back off a real screen ---------
  //
  // The kiosk SHOWS a challenge and READS an answer. So far only the show
  // half has been exercised. This leg is the read half: the answer the phone
  // produced is rendered as a QR, presented to the dev page's camera as a
  // fake webcam feed, and must come back out as an ACCEPT.
  //
  // The secret and nonce are carried in the URL fragment so the codes survive
  // the reload into the second browser.
  const devState = await dev.eval(`window.__auraDev`);
  const expectedResponse = `aura://r?v=1&lrn=${devState.lrn}&resp=${challengeResponse(devState.secret, devState.nonce)}`;

  const videoPath = join(tmpdir(), 'aura-dev-answer.y4m');
  writeQrVideo(videoPath, expectedResponse, { hold: 60 });

  const handle2 = await launch({ videoFile: videoPath });
  try {
    // newPage() with no URL, then goto() — the pattern app.e2e.mjs uses. The
    // load event has to be caught by a listener that is already attached.
    const dev2 = await handle2.cdp.newPage();
    await dev2.goto(`${origin}/test/dummy-qrs.html#secret=${devState.secret}&nonce=${devState.nonce}`, { timeoutMs: 45000 });
    await waitFor(dev2, `window.__auraDev !== undefined`, { label: 'dev page reload' });

    check('the reloaded page kept the same secret',
      await dev2.eval(`window.__auraDev.secret === ${JSON.stringify(devState.secret)}`));

    // The camera is the kiosk's camera. Press the button and let it read.
    await dev2.eval(`document.getElementById('scanStart').click()`);
    await waitFor(dev2, `document.getElementById('verdict').textContent.length > 0`, {
      label: 'the camera reading the answer',
      timeoutMs: 40000,
    });

    const camVerdict = await dev2.eval(`document.getElementById('verdict').textContent`);
    check('the camera reads the phone\u2019s answer QR and ACCEPTS it',
      camVerdict.startsWith('ACCEPT'), camVerdict);

  check('the answer was decoded off the camera, not typed',
    await dev2.eval(`document.getElementById('answer').value.startsWith('aura://r?')`));
} finally {
    if (handle2?.close) await handle2.close();
  }
} finally {
  if (handle?.close) await handle.close();
  server.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);

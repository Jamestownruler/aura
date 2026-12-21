/**
 * Where the AuRA-QR PWA lives.
 *
 * WHY THIS IS ONE CONSTANT AND NOT A STRING IN A SCREEN
 *   The kiosk build and the deployed PWA must agree on the origin, because the
 *   student's phone installs the PWA from HERE and the kiosk teaches the phone
 *   to answer for a student enrolled against THAT install. Two copies of the
 *   URL is two chances to ship a build that points at last week's deployment -
 *   and the failure is silent, because the kiosk still works, it just never
 *   sees an answer.
 *
 * ORIGIN, NOT PATH
 *   This is a bare origin with no trailing path on purpose. Cloudflare Pages
 *   serves the PWA at the root of the project domain, so the deployed
 *   start_url and the service worker scope are the whole origin. Appending a
 *   path here (or later switching to a host that mounts under /REPO/) narrows
 *   the service worker scope to that subtree, which is easy to do by accident
 *   and hard to notice until a student's install stops updating.
 *
 * WHY pages.dev IS PERMANENT, NOT A PLACEHOLDER
 *   Decision recorded 2026-10-18: no custom domain. This project ships at
 *   *.pages.dev and that IS the deployment, not a stand-in until something
 *   better turns up. It is written down because the consequence outlives the
 *   decision: iOS ties home-screen installs and their storage to the ORIGIN, so
 *   moving to another host later leaves every enrolled student rendering the
 *   app with empty storage (COMPATIBILITY.md §1 - the enrolment is silently
 *   gone and only re-enrolling recovers it). On a class roster that is a
 *   re-enrolment day per student, so the cost of changing this later is high and
 *   the cost of recording it now is one line.
 *
 * A custom domain would still be better if one ever becomes available, adopted
 * BEFORE the first enrolment rather than after.
 *
 * HTTPS IS NOT OPTIONAL
 *   crypto.subtle and getUserMedia are both unavailable outside a secure
 *   context, so the HMAC and the camera both fail on plain http. Every host
 *   used here issues TLS automatically; nothing in this project terminates TLS
 *   itself.
 */

/**
 * The deployed PWA origin. No trailing slash: callers that build a URL join
 * with a leading slash, and a trailing slash here would produce a double slash
 * that is harmless in a URL but wrong in a scope comparison.
 *
 * CHANGE THIS IN ONE PLACE when the deployment moves.
 */
export const AURA_QR_ORIGIN = 'https://aura-qr.pages.dev';

/** Root of the installed app. Matches the manifest's start_url. */
export const AURA_QR_APP_URL = `${AURA_QR_ORIGIN}/`;

/** The self-test page, for the on-device secure-context and camera checks. */
export const AURA_QR_SELFTEST_URL = `${AURA_QR_ORIGIN}/selftest.html`;

/**
 * Whether this build is pointed at a real deployment.
 *
 * A placeholder origin must never be presented as a working download: the QR
 * enrolment screen links a teacher to this, and a dead link during a class is
 * worse than an honest "not configured" state. Checks for the reserved
 * .pages.dev test domain that Cloudflare serves before a project is claimed,
 * plus a bare example.com, so an unedited template is caught too.
 */
export const isAuraQrHosted = (origin: string = AURA_QR_ORIGIN): boolean => {
  const trimmed = origin.trim().toLowerCase();
  if (!trimmed) return false;
  // 'pages.dev' without the project subdomain is Cloudflare's placeholder.
  if (trimmed === 'https://pages.dev' || trimmed === 'https://www.pages.dev') return false;
  if (trimmed.endsWith('.example.com')) return false;
  if (!/^https:\/\//.test(trimmed)) return false;
  return true;
};
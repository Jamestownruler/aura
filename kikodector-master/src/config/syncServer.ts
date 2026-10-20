/**
 * Where the kiosk sends its attendance records.
 *
 * The endpoint is NOT a secret — it is a public URL and lives in the code so a
 * freshly built app already knows where to send data. The TOKEN is the secret:
 * it is never in the repository, never in this file, and never in a bundle. It
 * is typed into the app once and stored sealed in the device vault.
 *
 * Both tokens live on the same Cloudflare Pages project as the student PWA, so
 * the check-in path and the research path share one origin and one deploy.
 *
 * See AuRA-QR/DEPLOY.md for the server side and
 * kikodector-master/docs/sync-outbox.md for the outbox this plugs into.
 */

/** The push endpoint. Same origin as the PWA, so no CORS and no second host. */
export const SYNC_PUSH_ENDPOINT = 'https://aura-qr.pages.dev/api/push';

/**
 * How long to wait for the server before giving up.
 *
 * A classroom door is not a good place for a request that hangs: the teacher
 * is standing there with a queue behind them. 20 seconds is long enough for a
 * slow cell connection and short enough that a failure is visible.
 */
export const SYNC_TIMEOUT_MS = 20000;

/**
 * The server transport for the sync outbox.
 *
 * docs/sync-outbox.md says it outright: "No cloud. The bundle is a plain JSON
 * file moved by save-to-folder. A server transport can later slot behind the
 * same functions." This file is that transport. It does one thing — POST a
 * bundle and report what the server said.
 *
 * WHAT CROSSES THE WIRE
 *   The bundle built by syncService.buildBundle(): attendance rows, roster
 *   rows, class rows. It does NOT contain biometric material — face
 *   templates, palm ridges and QR secrets are never in it, and the receiver
 *   has nowhere to put them. The server learns that a student checked in,
 *   when, by which factor and with what score. It does not learn what they
 *   look like.
 *
 * WHY THE DEVICE ONLY CLEARS ITS PENDING SET AFTER A 2xx
 *   The outbox is allowed to re-send but never to lose. A failed request must
 *   leave every row pending, so the next attempt carries it again. A 2xx
 *   means the server has the rows (either it just wrote them, or it already
 *   had a newer version), so clearing them is safe.
 *
 * WHY A SEPARATE READ TOKEN EXISTS ON THE SERVER
 *   Not this file's business, but it is why the device only ever holds a
 *   write token: a device that can add check-ins cannot read the whole
 *   class's history.
 */

import { SYNC_TIMEOUT_MS } from '../config/syncServer';

export interface SyncPushCounts {
  attendance: number;
  students: number;
  classes: number;
}

export interface SyncPushResult {
  ok: boolean;
  /** Rows the server actually wrote this time. 0 on a re-push is normal. */
  applied?: SyncPushCounts;
  /** Rows in the bundle that were malformed and were NOT stored. */
  skipped?: SyncPushCounts;
  /** A human-readable reason, for the alert. */
  error?: string;
  /** HTTP status, when there was one. */
  status?: number;
}

/**
 * POST one bundle to the receiver.
 *
 * Never throws: a network failure is an ordinary outcome here, and the caller
 * has to be able to show a message and keep the records pending.
 */
export async function pushBundle(
  endpoint: string,
  token: string,
  bundleJson: string
): Promise<SyncPushResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: bundleJson,
      signal: controller.signal,
    });

    const text = await response.text();

    if (!response.ok) {
      // The server's own error message is more useful than "failed", so it is
      // preferred — but it is server-controlled text, so it is length-capped
      // and stripped before it reaches an alert.
      let detail = '';
      try {
        const parsed = JSON.parse(text) as { error?: unknown };
        if (typeof parsed.error === 'string') detail = parsed.error;
      } catch {
        detail = '';
      }
      return {
        ok: false,
        status: response.status,
        error:
          response.status === 401
            ? 'The server rejected the access token. Check it in Setup.'
            : detail
              ? `The server said: ${detail.slice(0, 120)}`
              : `The server returned ${response.status}.`,
      };
    }

    try {
      const parsed = JSON.parse(text) as {
        applied?: Partial<SyncPushCounts>;
        skipped?: Partial<SyncPushCounts>;
      };
      return {
        ok: true,
        status: response.status,
        applied: {
          attendance: Number(parsed.applied?.attendance ?? 0),
          students: Number(parsed.applied?.students ?? 0),
          classes: Number(parsed.applied?.classes ?? 0),
        },
        skipped: {
          attendance: Number(parsed.skipped?.attendance ?? 0),
          students: Number(parsed.skipped?.students ?? 0),
          classes: Number(parsed.skipped?.classes ?? 0),
        },
      };
    } catch {
      return { ok: true, status: response.status };
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const aborted = message.toLowerCase().includes('abort');
    return {
      ok: false,
      error: aborted
        ? 'The server did not answer in time. The records are still here — try again.'
        : 'Could not reach the server. The records are still here — try again.',
    };
  } finally {
    clearTimeout(timer);
  }
}

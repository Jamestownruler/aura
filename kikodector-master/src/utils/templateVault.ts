/**
 * At-rest encryption for locally enrolled face/palm templates.
 *
 * AES-256-GCM ciphertext lives in AsyncStorage. The 32-byte key is kept in
 * Android Keystore via expo-secure-store. Matching still uses in-memory
 * float arrays — this only changes how templates sit on disk.
 *
 * Failure policy (must not break attendance):
 *   - Missing/unreadable ciphertext → empty local enrollments; bundled
 *     roster templates in localStudents.ts still match.
 *   - Crypto or Keystore unavailable → persist plaintext (legacy behavior).
 *   - Legacy plaintext blobs are migrated on the next successful save.
 */

const KEYSTORE_KEY = 'aura.template.aes.v1';
const ALG = 'AES-256-GCM';
const KEY_BYTES = 32;
const IV_BYTES = 12;

type VaultEnvelope = {
  v: 1;
  alg: typeof ALG;
  iv: string;
  ct: string;
};

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return null;
    out[i] = byte;
  }
  return out;
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('CSPRNG unavailable');
  }
  cryptoObj.getRandomValues(out);
  return out;
}

type GcmFn = (key: Uint8Array, nonce: Uint8Array) => {
  encrypt: (data: Uint8Array) => Uint8Array;
  decrypt: (data: Uint8Array) => Uint8Array;
};

function loadGcm(): GcmFn | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@noble/ciphers/aes.js') as { gcm?: GcmFn };
    return typeof mod?.gcm === 'function' ? mod.gcm : null;
  } catch (error) {
    console.warn('AES-GCM module unavailable; templates will not be encrypted:', error);
    return null;
  }
}

function loadSecureStore(): {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
} | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-secure-store') as {
      getItemAsync?: (key: string) => Promise<string | null>;
      setItemAsync?: (key: string, value: string) => Promise<void>;
    };
    if (typeof mod?.getItemAsync !== 'function' || typeof mod?.setItemAsync !== 'function') {
      return null;
    }
    return { getItemAsync: mod.getItemAsync, setItemAsync: mod.setItemAsync };
  } catch (error) {
    console.warn('SecureStore unavailable; templates will not be encrypted:', error);
    return null;
  }
}

async function readStoredKey(): Promise<Uint8Array | null> {
  const store = loadSecureStore();
  if (!store) return null;

  try {
    const existing = await store.getItemAsync(KEYSTORE_KEY);
    if (!existing) return null;
    const key = hexToBytes(existing);
    return key && key.length === KEY_BYTES ? key : null;
  } catch (error) {
    console.warn('Template vault key unavailable:', error);
    return null;
  }
}

async function getOrCreateKey(): Promise<Uint8Array | null> {
  const existing = await readStoredKey();
  if (existing) return existing;

  const store = loadSecureStore();
  if (!store) return null;

  try {
    const generated = randomBytes(KEY_BYTES);
    await store.setItemAsync(KEYSTORE_KEY, bytesToHex(generated));
    return generated;
  } catch (error) {
    console.warn('Template vault key could not be created:', error);
    return null;
  }
}

export function isVaultEnvelope(value: unknown): value is VaultEnvelope {
  if (!value || typeof value !== 'object') return false;
  const parsed = value as Record<string, unknown>;
  return (
    parsed.v === 1 &&
    parsed.alg === ALG &&
    typeof parsed.iv === 'string' &&
    typeof parsed.ct === 'string'
  );
}

/**
 * Did anything on this device fall back to storing material in the clear?
 *
 * The answer matters and nobody could ask it before: a vault that cannot
 * create its key used to make every enrolment land on disk in PLAINTEXT,
 * and the app said nothing. `setQrSecret` even had a check for it — an
 * `if (!sealed) throw` — that could never fire, because the sealing helper
 * had already fallen back to plaintext.
 *
 * So the vault state is now observable. The Settings screen can say "this
 * device is not encrypting", which is the difference between a student whose
 * biometric is protected and one whose biometric is a row of floats in a
 * SQLite file.
 */
let plaintextFallbackUsed = false;
export const didFallBackToPlaintext = (): boolean => plaintextFallbackUsed;

/** Reset the flag, so a caller can measure "did THIS operation degrade". */
export const resetPlaintextFallback = (): void => {
  plaintextFallbackUsed = false;
};

/**
 * Can this device encrypt right now?
 *
 * A probe, not a historical flag: it actually encrypts and decrypts a test
 * string, so the answer is about the Keystore and the CSPRNG as they are at
 * this moment. The Settings screen asks it, because "this device is not
 * encrypting anything" is something a teacher has to be able to SEE.
 */
export async function canEncryptNow(): Promise<boolean> {
  try {
    const sealed = await encryptPayload('aura-vault-probe');
    if (!sealed) return false;
    const opened = await decryptPayload(sealed);
    return opened === 'aura-vault-probe';
  } catch {
    return false;
  }
}

export async function encryptPayload(plaintext: string): Promise<string | null> {
  try {
    const gcm = loadGcm();
    const key = await getOrCreateKey();
    if (!gcm || !key) {
      plaintextFallbackUsed = true;
      return null;
    }

    const iv = randomBytes(IV_BYTES);
    const cipher = gcm(key, iv);
    const ct = cipher.encrypt(new TextEncoder().encode(plaintext));
    const envelope: VaultEnvelope = {
      v: 1,
      alg: ALG,
      iv: bytesToHex(iv),
      ct: bytesToHex(ct),
    };
    return JSON.stringify(envelope);
  } catch (error) {
    plaintextFallbackUsed = true;
    console.error(
      'VAULT UNAVAILABLE: this material will be stored UNENCRYPTED. ' +
        'The Keystore key could not be read or created.',
      error,
    );
    return null;
  }
}

export async function decryptPayload(raw: string): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isVaultEnvelope(parsed)) return null;

    const gcm = loadGcm();
    const key = await readStoredKey();
    const iv = hexToBytes(parsed.iv);
    const ct = hexToBytes(parsed.ct);
    if (!gcm || !key || !iv || !ct) return null;

    const cipher = gcm(key, iv);
    return new TextDecoder().decode(cipher.decrypt(ct));
  } catch (error) {
    console.warn('Template decrypt failed; ignoring local enrollments:', error);
    return null;
  }
}

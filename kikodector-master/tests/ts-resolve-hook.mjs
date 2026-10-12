// Node ESM resolve hook: let the .ts modules under test use EXTENSIONLESS
// relative imports, the way Metro and tsc require them to be written.
//
// Node's own ESM resolver is deliberately strict about file extensions, and it
// does not consult TypeScript's resolution rules. Without this hook, importing
// `qrPayloads.ts` fails on its internal `from './hmacSha1'` with
// ERR_MODULE_NOT_FOUND — even though the file is right there. We add the
// extension here, in the test harness only, so the SHIPPED source keeps the
// extensionless form Metro expects.
//
// Loaded via:  node --import ./tests/register-ts.mjs tests/<file>.test.js

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EXTS = ['.ts', '.tsx', '.js', '.mjs', '.cjs'];

export async function resolve(specifier, context, nextResolve) {
  const relative = specifier.startsWith('./') || specifier.startsWith('../');
  const hasExtension = /\.[a-z0-9]+$/i.test(specifier);

  if (relative && !hasExtension && context.parentURL) {
    for (const ext of EXTS) {
      try {
        const candidate = new URL(specifier + ext, context.parentURL);
        if (candidate.protocol === 'file:' && existsSync(fileURLToPath(candidate))) {
          return nextResolve(specifier + ext, context);
        }
      } catch {
        // try the next extension
      }
    }
  }

  return nextResolve(specifier, context);
}

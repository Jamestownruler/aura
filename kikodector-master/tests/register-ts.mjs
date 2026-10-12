// Bootstrap for the test-only .ts resolver hook.
//   node --import ./tests/register-ts.mjs tests/qr-factor.test.js
import { register } from 'node:module';

register('./ts-resolve-hook.mjs', import.meta.url);

// Compiles scripts/matvec.wat and prints the base64 to paste into atlas.js (MATVEC_WASM).
// wabt is not a project dependency, it is needed only when the .wat changes:  npm i --no-save wabt && node scripts/build-wasm.js
import fs from 'node:fs';
import { createRequire } from 'node:module';

const wabt = await createRequire(import.meta.url)('wabt')();
const mod = wabt.parseWat('matvec.wat', fs.readFileSync(new URL('matvec.wat', import.meta.url), 'utf8'), { simd: true });
console.log(Buffer.from(mod.toBinary({}).buffer).toString('base64'));

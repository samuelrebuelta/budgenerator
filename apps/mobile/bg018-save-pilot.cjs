/**
 * BG-018 ordinary save pilot (Release QA). `BG018_SAVE_PILOT` names the descriptor written by
 * `scripts/bg018-save-pilot-preflight.mjs` outside the repository. Its content is embedded as-is
 * in `extra.bg018SavePilot`; the app validates it at runtime and blocks Guardar when a configured
 * descriptor is invalid, instead of falling back to the previous writer.
 */
const { readFileSync } = require('node:fs');

const INVALID = Object.freeze({ invalid: true });

function readSavePilot(env) {
  const path = env.BG018_SAVE_PILOT;
  if (path === undefined || path === '') return undefined;
  if (env.APP_VARIANT !== 'production') return INVALID;
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : INVALID;
  } catch {
    return INVALID;
  }
}

module.exports = { readSavePilot };

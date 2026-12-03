const { createHash } = require('node:crypto');
const { mkdirSync, readFileSync, realpathSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const lock = require('./engine/engine.lock.json');

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

function readPinned(dir, entries) {
  return Object.fromEntries(
    Object.entries(entries).map(([name, hash]) => {
      const source = readFileSync(join(dir, name), 'utf8');
      if (sha(source) !== hash) throw new Error(`BG018: unexpected ${name} checksum`);
      return [name, source];
    }),
  );
}

/** Exact single-file unified diff: no system patch, fuzz, offsets, or path extraction. */
function applyReviewedDelta(base, delta) {
  const [from, to, ...hunks] = delta.replace(/\n$/, '').split('\n');
  if (from !== '--- a/sqlite3.c' || to !== '+++ b/sqlite3.c') throw new Error('BG018: diff');
  const input = base.split('\n');
  const output = [];
  let cursor = 0;
  for (let i = 0; i < hunks.length;) {
    const header = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@/.exec(hunks[i++]);
    if (!header) throw new Error('BG018: hunk');
    const [start, removed, target, added] = header.slice(1).map(Number);
    if (start - 1 < cursor) throw new Error('BG018: overlapping hunks');
    while (cursor < start - 1) output.push(input[cursor++]);
    if (output.length !== target - 1) throw new Error('BG018: target offset');
    const first = output.length;
    while (i < hunks.length && !hunks[i].startsWith('@@')) {
      const [tag, ...body] = hunks[i++];
      const line = body.join('');
      if (tag !== '+' && tag !== '-' && tag !== ' ') throw new Error('BG018: diff line');
      if (tag !== '+' && input[cursor++] !== line) throw new Error('BG018: hunk mismatch');
      if (tag !== '-') output.push(line);
    }
    if (cursor - start + 1 !== removed || output.length - first !== added)
      throw new Error('BG018: hunk size');
  }
  return output.concat(input.slice(cursor)).join('\n');
}

/** Macro namespace keeps SQL literals and the reviewed C sources byte-for-byte unchanged. */
function prefixHeader(source) {
  const publicNames = source.matchAll(
    /^SQLITE_API\s+[^;{]*?\b((?:exsqlite3|sqlite3)_[a-zA-Z0-9_]+)\s*(?=\(|\[|=|;)/gm,
  );
  const symbols = [...new Set(Array.from(publicNames, (match) => match[1]))].sort();
  if (!symbols.includes('exsqlite3_open_v2') || !symbols.includes('sqlite3_version'))
    throw new Error('BG018: SQLite namespace incomplete');
  return symbols.map((name) => `#define ${name} bg018p_${name}`).join('\n') + '\n';
}

const [mobile, build] = process.argv.slice(2);
if (!mobile || !build) throw new Error('Usage: prepare-engine.cjs <mobile> <derived-directory>');
const expo = realpathSync(join(mobile, 'node_modules/expo-sqlite'));
if (JSON.parse(readFileSync(join(expo, 'package.json'), 'utf8')).version !== lock.version)
  throw new Error('BG018: unexpected expo-sqlite version');

const pinned = readPinned(join(expo, 'vendor/sqlite3'), lock.vendor);
const { 'vendor-vfs.patch': delta, ...reviewed } = readPinned(
  join(__dirname, 'engine'),
  lock.reviewed,
);
const sqlite = applyReviewedDelta(pinned['sqlite3.c'], delta);
if (sha(sqlite) !== lock.patchedSqlite)
  throw new Error('BG018: unexpected patched SQLite checksum');

const generated = {
  ...reviewed,
  'sqlite3.c': sqlite,
  'sqlite3.h': pinned['sqlite3.h'],
  'bg018_namespace.h': prefixHeader(sqlite),
};
mkdirSync(build, { recursive: true });
for (const [name, contents] of Object.entries(generated))
  writeFileSync(join(build, name), contents);

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { test } = require("node:test");
const lock = require("../engine/engine.lock.json");

const moduleDir = resolve(__dirname, "..");
const mobile = resolve(moduleDir, "../..");
const vendor = join(mobile, "node_modules/expo-sqlite");
const prepare = (root, output) =>
  spawnSync(
    process.execPath,
    [join(moduleDir, "prepare-engine.cjs"), root, output],
    {
      encoding: "utf8",
    },
  );

test("prepares the reviewed patched SQLite and a scoped symbol namespace only in the build dir", () => {
  const tmp = mkdtempSync(join(tmpdir(), "bg018-build-"));
  try {
    const result = prepare(mobile, tmp);
    assert.equal(result.status, 0, result.stderr);
    const generated = readFileSync(join(tmp, "sqlite3.c"));
    assert.equal(
      createHash("sha256").update(generated).digest("hex"),
      lock.patchedSqlite,
    );
    assert.match(
      readFileSync(join(tmp, "bg018_namespace.h"), "utf8"),
      /exsqlite3_open_v2 bg018p_/,
    );
    assert.equal(existsSync(join(moduleDir, "ios/sqlite3.c")), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("refuses version and vendor byte drift before emitting anything", () => {
  const tmp = mkdtempSync(join(tmpdir(), "bg018-pin-"));
  try {
    const copy = join(tmp, "node_modules/expo-sqlite");
    cpSync(join(vendor, "vendor/sqlite3"), join(copy, "vendor/sqlite3"), {
      recursive: true,
    });
    const build = join(tmp, "build");
    writeFileSync(
      join(copy, "package.json"),
      JSON.stringify({ version: "0.0.0" }),
    );
    const version = prepare(tmp, build);
    assert.notEqual(version.status, 0);
    assert.match(version.stderr, /unexpected expo-sqlite version/);
    assert.equal(existsSync(build), false);
    writeFileSync(
      join(copy, "package.json"),
      JSON.stringify({ version: lock.version }),
    );
    writeFileSync(join(copy, "vendor/sqlite3/sqlite3.h"), "different");
    const drift = prepare(tmp, build);
    assert.notEqual(drift.status, 0);
    assert.match(drift.stderr, /unexpected sqlite3.h checksum/);
    assert.equal(existsSync(build), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("OFF is name-only and the typed methods are behind the absent native capability", () => {
  const swift = readFileSync(
    join(moduleDir, "ios/BgBudgetJournalProductModule.swift"),
    "utf8",
  );
  const kotlin = readFileSync(
    join(
      moduleDir,
      "android/src/main/java/bg018/productjournal/BgBudgetJournalProductModule.kt",
    ),
    "utf8",
  );
  assert.match(swift, /productCapability\(\) -> ProductCapability\? \{ nil \}/);
  assert.match(kotlin, /productCapability\(\): ProductCapability\? = null/);
  assert.match(
    swift,
    /Name\("BgBudgetJournalProduct"\)\s*guard let capability = Self\.productCapability\(\) else \{ return ModuleDefinitionBuilder\.buildBlock\(name\) \}/,
  );
  assert.match(
    kotlin,
    /Name\("BgBudgetJournalProduct"\)\s*productCapability\(\)\?\.let \{ capability ->/,
  );
  const methods = [
    "provisionNew",
    "readSlot",
    "writeEditable",
    "prepareDispatch",
    "readBack",
    "markConfirmed",
    "purgeExiting",
  ];
  for (const text of [swift, kotlin]) {
    assert.deepEqual(
      [...text.matchAll(/\bFunction\("([^"]+)"\)/g)].map((match) => match[1]),
      methods,
    );
    assert.doesNotMatch(
      text,
      /\b(AsyncFunction|Property|OnCreate|OnStartObserving|loadLibrary|appContext)\b/,
    );
  }
  assert.doesNotMatch(
    readFileSync(
      join(moduleDir, "android/src/main/AndroidManifest.xml"),
      "utf8",
    ),
    /permission/,
  );
});

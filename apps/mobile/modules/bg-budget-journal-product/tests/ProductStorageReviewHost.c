#include "ProductStorage.h"
#include <assert.h>
#include <sqlite3.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>

// Stock SQLite intentionally bypasses the cooperating installation lock in this host-only test.
// The production callback's third check is the first exclusion verification after open precheck.
static struct {
  char main[4096];
  const char *sql;
  int checks, changed;
} race;

static sqlite3 *open_stock(const char *main, int mode) {
  sqlite3 *db = NULL;
  assert(sqlite3_open_v2(main, &db, mode, NULL) == SQLITE_OK);
  return db;
}

static int mutate_after_precheck(const char *directory) {
  (void)directory;
  if (++race.checks == 3) {
    struct stat before, after;
    assert(stat(race.main, &before) == 0);
    sqlite3 *db = open_stock(race.main, SQLITE_OPEN_READWRITE);
    assert(sqlite3_exec(db, race.sql, NULL, NULL, NULL) == SQLITE_OK);
    assert(sqlite3_close(db) == SQLITE_OK);
    assert(stat(race.main, &after) == 0 && before.st_ino == after.st_ino && before.st_dev == after.st_dev);
    race.changed = 1;
  }
  return 1;
}

static int race_rejected(const char *base, const char *label, Bg018StorageOperation operation, const char *sql) {
  int n = snprintf(race.main, sizeof(race.main), "%s/BG018ProductSQLite/budget-creation.sqlite", base);
  assert(n > 0 && (size_t)n < sizeof(race.main));
  race.checks = race.changed = 0;
  race.sql = sql;
  char payload[1024] = {0};
  const Bg018StorageCall call = {.operation = operation, .uid = "A", .epoch = 7, .expected_revision = 1,
                                 .output = payload, .capacity = sizeof(payload)};
  Bg018StorageOutput out;
  Bg018StorageResult code = bg018_storage(base, mutate_after_precheck, &call, &out);
  assert(race.changed && race.checks >= 4);
  sqlite3 *db = open_stock(race.main, SQLITE_OPEN_READONLY);
  sqlite3_stmt *stmt = NULL;
  assert(sqlite3_prepare_v2(db, "SELECT revision,editable FROM slot WHERE uid='A'", -1, &stmt, NULL) == SQLITE_OK);
  assert(sqlite3_step(stmt) == SQLITE_ROW);
  int revision = sqlite3_column_int(stmt, 0);
  const unsigned char *editable = sqlite3_column_text(stmt, 1);
  int unchanged = revision == 1 && editable && strstr((const char *)editable, "original") != NULL;
  assert(sqlite3_finalize(stmt) == SQLITE_OK && sqlite3_close(db) == SQLITE_OK);
  int ok = code == BG018_STORAGE_UNAVAILABLE && !out.revision && !out.epoch && !payload[0] && unchanged;
  printf("%s: %s after precheck, same main inode; storage=%d revision=%d\n", ok ? "PASS" : "FAIL", label, code, revision);
  return ok;
}

int main(int argc, char **argv) {
  assert(argc == 10);
  int ok = race_rejected(argv[1], "installation ID changed before CAS", BG018_CAS_EDITABLE,
                         "UPDATE installation SET id='6ee1822c-9f67-4632-846d-def484d5b5e3'");
  ok &= race_rejected(argv[2], "schema changed before CAS", BG018_CAS_EDITABLE, "CREATE TABLE foreign_table(x)");
  ok &= race_rejected(argv[3], "schema version changed before account read", BG018_READ_ACCOUNT, "PRAGMA user_version=1");
  ok &= race_rejected(argv[4], "installation ID changed before slot read", BG018_READ_SLOT,
                      "UPDATE installation SET id='6ee1822c-9f67-4632-846d-def484d5b5e3'");
  ok &= race_rejected(argv[5], "schema changed before READY inspection", BG018_INSPECT, "CREATE TABLE foreign_table(x)");
  const char *labels[] = {"authority mode 0500", "SQLite directory mode 0500", "main mode 0400", "lock mode 0400"};
  for (int i = 6; i < argc; ++i) {
    Bg018StorageOutput out;
    const Bg018StorageCall inspect = {.operation = BG018_INSPECT};
    const Bg018StorageCall cas = {.operation = BG018_CAS_EDITABLE, .uid = "A", .epoch = 7, .expected_revision = 1};
    Bg018StorageResult state = bg018_storage(argv[i], NULL, &inspect, &out);
    Bg018StorageResult write = bg018_storage(argv[i], NULL, &cas, &out);
    int rejected = state == BG018_STORAGE_UNAVAILABLE && write == BG018_STORAGE_UNAVAILABLE;
    printf("%s: %s; inspect=%d CAS=%d\n", rejected ? "PASS" : "FAIL", labels[i - 6], state, write);
    ok &= rejected;
  }
  return ok ? 0 : 1;
}

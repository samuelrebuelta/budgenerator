#include "ProductStorage.h"
#include <assert.h>
#include <sqlite3.h>
#include <stdio.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

static int stop = -1, crash = -1;
static const char *challenge, *apparent_empty;
static void mutate(const char *, const char *);
int bg018_d3_checkpoint(int phase) {
  if (phase == crash) _exit(52);
  if (phase == 2 && challenge)
    mutate(challenge, "INSERT INTO slot(uid,draft_key,revision) VALUES('A','budget',1)");
  if (phase == 0 && apparent_empty)
    mutate(apparent_empty, "UPDATE slot SET prepared=NULL,prepared_revision=NULL WHERE uid='A'");
  return phase != stop;
}

static sqlite3 *stock(const char *base, int flag) {
  char path[4096];
  int n = snprintf(path, sizeof(path), "%s/BG018ProductSQLite/budget-creation.sqlite", base);
  assert(n > 0 && (size_t)n < sizeof(path));
  sqlite3 *db = NULL;
  assert(sqlite3_open_v2(path, &db, flag, NULL) == SQLITE_OK);
  return db;
}

static void mutate(const char *base, const char *sql) {
  sqlite3 *db = stock(base, SQLITE_OPEN_READWRITE);
  assert(sqlite3_exec(db, sql, NULL, NULL, NULL) == SQLITE_OK && sqlite3_close(db) == SQLITE_OK);
}

static void verify(const char *base, const char *uid, unsigned epoch, const char *state, int slots, int debt) {
  sqlite3 *db = stock(base, SQLITE_OPEN_READONLY);
  sqlite3_stmt *q = NULL;
  const char *sql = "SELECT epoch,state,(SELECT count(*) FROM slot WHERE uid=a.uid),"
                    "(SELECT count(*) FROM slot WHERE uid=a.uid AND prepared IS NOT NULL) FROM account a WHERE uid=?1";
  assert(sqlite3_prepare_v2(db, sql, -1, &q, NULL) == SQLITE_OK);
  assert(sqlite3_bind_text(q, 1, uid, -1, SQLITE_TRANSIENT) == SQLITE_OK);
  assert(sqlite3_step(q) == SQLITE_ROW && sqlite3_column_int(q, 0) == (int)epoch);
  assert(!strcmp((const char *)sqlite3_column_text(q, 1), state));
  assert(sqlite3_column_int(q, 2) == slots && sqlite3_column_int(q, 3) == debt);
  assert(sqlite3_step(q) == SQLITE_DONE && sqlite3_finalize(q) == SQLITE_OK && sqlite3_close(db) == SQLITE_OK);
}

static Bg018StorageOutput row;
static Bg018StorageCall capture = {.operation = BG018_CAPTURE_EXIT, .uid = "A", .epoch = 7, .expected_revision = 1};
static char installation[37];

static Bg018StorageCall exit_scope(const char *base) {
  assert(bg018_storage(base, NULL, &capture, &row) == BG018_STORAGE_OK && row.revision == capture.expected_revision);
  assert(!row.editable_size && !row.attempt_size && !row.has_prepared && !row.has_editable);
  memcpy(installation, row.installation_id, sizeof(installation));
  Bg018StorageCall call = capture;
  call.operation = BG018_PURGE_EXIT;
  call.installation_id = installation;
  return call;
}

static void stale(const char *base, const Bg018StorageCall *source) {
  char payload[32];
  Bg018StorageCall call = *source;
  call.operation = BG018_READ_BACK;
  call.output = payload;
  call.capacity = sizeof(payload);
  assert(bg018_storage(base, NULL, &call, &row) == BG018_STORAGE_STALE && !row.attempt_size);
  call.operation = BG018_CAS_EDITABLE;
  assert(bg018_storage(base, NULL, &call, &row) == BG018_STORAGE_STALE);
  call.operation = BG018_PREPARE_DISPATCH;
  call.attempt = "{}";
  assert(bg018_storage(base, NULL, &call, &row) == BG018_STORAGE_STALE);
  call.operation = BG018_MARK_CONFIRMED;
  call.prepared_generation = 1;
  assert(bg018_storage(base, NULL, &call, &row) == BG018_STORAGE_STALE);
  call.operation = BG018_CAPTURE_EXIT;
  assert(bg018_storage(base, NULL, &call, &row) == BG018_STORAGE_STALE);
}

int main(int argc, char **argv) {
  assert(argc == 11);
  const char *blocked = argv[1], *clean = argv[2], *changed = argv[3], *pending = argv[4];
  mutate(blocked, "UPDATE slot SET prepared='',prepared_revision=1 WHERE uid='A'");
  Bg018StorageCall call = exit_scope(blocked);
  assert(bg018_storage(blocked, NULL, &call, &row) == BG018_STORAGE_OK && row.state == BG018_BLOCKED);
  assert(!row.editable_size && !row.attempt_size && !row.installation_id[0]);
  verify(blocked, "A", 7, "blocked", 0, 0);
  verify(blocked, "B", 8, "active", 1, 1);
  stale(blocked, &call);
  call.epoch++;
  stale(blocked, &call);
  assert(bg018_storage(blocked, NULL, &call, &row) == BG018_STORAGE_STALE);
  puts("PASS: corrupt present debt erased, minimal blocked tombstone survives same-UID return; B unchanged");

  call = exit_scope(clean);
  call.installation_id = "00000000-0000-0000-0000-000000000000";
  assert(bg018_storage(clean, NULL, &call, &row) == BG018_STORAGE_STALE);
  call.installation_id = installation;
  assert(bg018_storage(clean, NULL, &call, &row) == BG018_STORAGE_OK && row.state == BG018_PURGED);
  verify(clean, "A", 7, "purged", 0, 0);
  stale(clean, &call);
  capture.uid = "D"; capture.epoch = 10; capture.expected_revision = 0;
  call = exit_scope(clean);
  assert(bg018_storage(clean, NULL, &call, &row) == BG018_STORAGE_OK && row.state == BG018_PURGED);
  verify(clean, "D", 10, "purged", 0, 0);
  capture.uid = "A"; capture.epoch = 7; capture.expected_revision = 1;

  call = exit_scope(changed);
  mutate(changed, "UPDATE slot SET revision=2 WHERE uid='A'");
  assert(bg018_storage(changed, NULL, &call, &row) == BG018_STORAGE_CONFLICT);
  assert(bg018_storage(changed, NULL, &capture, &row) == BG018_STORAGE_CONFLICT);
  mutate(changed, "UPDATE account SET epoch=8 WHERE uid='A'");
  assert(bg018_storage(changed, NULL, &call, &row) == BG018_STORAGE_STALE);
  verify(changed, "A", 8, "active", 1, 0);
  puts("PASS: stale generation and epoch cannot purge; purged/blocked never reopen");

  mutate(pending, "UPDATE slot SET prepared='uncertain',prepared_revision=1 WHERE uid='A'");
  call = exit_scope(pending);
  pid_t child = fork();
  assert(child >= 0);
  if (!child) {
    crash = 0;
    (void)bg018_storage(pending, NULL, &call, &row);
    _exit(53);
  }
  int status;
  assert(waitpid(child, &status, 0) == child && WIFEXITED(status) && WEXITSTATUS(status) == 52);
  verify(pending, "A", 7, "pending", 1, 1);
  stale(pending, &call);
  assert(bg018_storage(pending, NULL, &call, &row) == BG018_STORAGE_STALE);

  const char *rollback = argv[5];
  mutate(rollback, "UPDATE slot SET prepared='uncertain',prepared_revision=1 WHERE uid='A'");
  call = exit_scope(rollback);
  stop = 1;
  assert(bg018_storage(rollback, NULL, &call, &row) == BG018_STORAGE_UNCERTAIN && !row.state);
  stop = -1;
  verify(rollback, "A", 7, "pending", 1, 1);
  verify(rollback, "B", 8, "active", 1, 1);
  stale(rollback, &call);
  puts("PASS: process exit after fence and failure after DELETE leave durable pending (delete rolled back)");

  const char *unproved = argv[6];
  call = exit_scope(unproved);
  challenge = unproved;
  assert(bg018_storage(unproved, NULL, &call, &row) == BG018_STORAGE_UNCERTAIN && !row.state);
  challenge = NULL;
  stale(unproved, &call);
  assert(bg018_storage(argv[7], NULL, &capture, &row) == BG018_STORAGE_UNUSED);
  assert(bg018_storage(argv[8], NULL, &capture, &row) == BG018_STORAGE_UNAVAILABLE);
  const char *bad_editable = argv[9];
  mutate(bad_editable, "UPDATE slot SET editable='broken' WHERE uid='A'");
  call = exit_scope(bad_editable);
  assert(bg018_storage(bad_editable, NULL, &call, &row) == BG018_STORAGE_OK && row.state == BG018_BLOCKED);
  verify(bad_editable, "A", 7, "blocked", 0, 0);
  puts("PASS: post-commit proof mismatch, hot and absent fail closed; corrupt draft not classified clean");

  apparent_empty = argv[10];
  mutate(apparent_empty, "UPDATE slot SET prepared='uncertain',prepared_revision=1 WHERE uid='A'");
  call = exit_scope(apparent_empty);
  assert(bg018_storage(apparent_empty, NULL, &call, &row) == BG018_STORAGE_OK && row.state == BG018_BLOCKED);
  verify(apparent_empty, "A", 7, "blocked", 0, 0);
  puts("PASS: previous debt is sticky even if the second transaction sees apparent emptiness");
}

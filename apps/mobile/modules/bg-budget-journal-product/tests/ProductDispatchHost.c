#include "ProductStorage.h"
#include <assert.h>
#include <errno.h>
#include <limits.h>
#include <spawn.h>
#include <sqlite3.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

#define SNAPSHOT "{\\\"id\\\": \\\"\\\", \\\"revision\\\": 0, \\\"number\\\": 0, \\\"createdAt\\\": \\\"\\\", \\\"updatedAt\\\": \\\"\\\", \\\"document\\\": {\\\"name\\\": \\\"original\\\"}}"
#define ATTEMPT(id, uid) "{\"uid\":\"" uid "\",\"draftKey\":\"budget\",\"version\":1,\"phase\":\"prepared\",\"attemptId\":\"" id "\",\"snapshot\":\"" SNAPSHOT "\",\"totalBudgetsCreatedBefore\":2}"
static const char first[] = ATTEMPT("stable-id", "A");
static const char other[] = ATTEMPT("second-id", "A");
static const char wrong_uid[] = ATTEMPT("stable-id", "B");
static char bytes[2048];
static Bg018StorageOutput row;
static Bg018StorageCall call = {.uid = "A", .epoch = 7, .output = bytes, .capacity = sizeof(bytes)};
static unsigned checks;
static int crash;
static const char *tamper_base;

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

static int after_commit(const char *name) {
  (void)name;
  if (++checks == 5) {
    if (crash) _exit(42);
    // Same inode, same generation, valid envelope, different exact bytes.
    mutate(tamper_base, "UPDATE slot SET prepared=replace(prepared,'stable-id','second-id') WHERE uid='A'");
  }
  return 1;
}

static Bg018StorageResult op(const char *base, Bg018StorageOperation operation, uint64_t revision) {
  call.operation = operation;
  call.expected_revision = revision;
  return bg018_storage(base, NULL, &call, &row);
}

// Only progress codes cross this pipe. Diagnostics never print SQL, paths, IDs or payloads.
enum AckStage { ACK_PREPARE = 1, ACK_OPEN, ACK_BEGIN, ACK_INSERT, ACK_COMMIT, ACK_CLOSE, ACK_EXIT };
static const char *ack_stage_name(unsigned char stage) {
  static const char *names[] = {"not-started", "native-prepare", "witness-open", "witness-begin",
                               "witness-insert", "witness-commit", "witness-close", "exit-44"};
  return stage < sizeof(names)/sizeof(*names) ? names[stage] : "invalid";
}

static void ack_check(int ok, const char *check, int code) {
  if (ok) return;
  dprintf(STDERR_FILENO, "ACK child failed: check=%s code=%d\n", check, code);
  _exit(65);
}

static void ack_checkpoint(int progress, unsigned char stage) {
  ssize_t written = write(progress, &stage, 1);
  ack_check(written == 1, "progress-write", written < 0 ? errno : 0);
}

static void ack_sqlite(int rc, const char *check, int expected) {
  ack_check(rc == expected, check, rc);
}

static _Noreturn void ack_witness(const char *base, const char *filename, int progress) {
  ack_checkpoint(progress, ACK_PREPARE);
  call.attempt = first;
  Bg018StorageResult rc = op(base, BG018_PREPARE_DISPATCH, 1);
  ack_check(rc == BG018_STORAGE_OK, "native-prepare", rc);
  ack_check(!strcmp(bytes, first), "native-receipt-exact", 0);
  ack_checkpoint(progress, ACK_OPEN);
  sqlite3 *witness = NULL;
  ack_sqlite(sqlite3_open_v2(filename, &witness, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, NULL),
             "witness-open", SQLITE_OK);
  ack_checkpoint(progress, ACK_BEGIN);
  ack_sqlite(sqlite3_exec(witness, "CREATE TABLE committed(id TEXT, bytes BLOB); BEGIN IMMEDIATE", NULL, NULL, NULL),
             "witness-begin", SQLITE_OK);
  ack_checkpoint(progress, ACK_INSERT);
  sqlite3_stmt *insert = NULL;
  ack_sqlite(sqlite3_prepare_v2(witness, "INSERT INTO committed VALUES('stable-id',?1)", -1, &insert, NULL),
             "witness-prepare-insert", SQLITE_OK);
  ack_sqlite(sqlite3_bind_blob(insert, 1, bytes, (int)row.attempt_size, SQLITE_TRANSIENT),
             "witness-bind", SQLITE_OK);
  ack_sqlite(sqlite3_step(insert), "witness-insert", SQLITE_DONE);
  ack_sqlite(sqlite3_finalize(insert), "witness-finalize", SQLITE_OK);
  ack_checkpoint(progress, ACK_COMMIT);
  ack_sqlite(sqlite3_exec(witness, "COMMIT", NULL, NULL, NULL), "witness-commit", SQLITE_OK);
  ack_checkpoint(progress, ACK_CLOSE);
  ack_sqlite(sqlite3_close(witness), "witness-close", SQLITE_OK);
  ack_checkpoint(progress, ACK_EXIT);
  _exit(44);
}

static int ack_wait(pid_t child, int progress, int writer_closed) {
  int status = 0;
  pid_t waited = waitpid(child, &status, 0);
  int wait_errno = waited < 0 ? errno : 0;
  unsigned char stage = 0, next;
  int progress_errno = 0;
  // Neither waitpid failure nor a writer-close error establishes that reading can reach EOF.
  if (waited == child && writer_closed) {
    ssize_t n;
    while ((n = read(progress, &next, 1)) == 1) {
      if (next != stage + 1 || next > ACK_EXIT) { progress_errno = EPROTO; break; }
      stage = next;
    }
    if (n < 0) progress_errno = errno;
  }
  if (close(progress) != 0 && !progress_errno) progress_errno = errno;
  int exit_code = waited == child && WIFEXITED(status) ? WEXITSTATUS(status) : -1;
  int signal = waited == child && WIFSIGNALED(status) ? WTERMSIG(status) : 0;
  fprintf(stderr, "ACK parent: wait_ok=%d errno=%d exit=%d signal=%d stage=%s progress_errno=%d\n",
          waited == child, wait_errno, exit_code, signal, ack_stage_name(stage), progress_errno);
  return waited == child && writer_closed && !wait_errno && !progress_errno && exit_code == 44 && stage == ACK_EXIT;
}

extern char **environ;

static int ack_spawn(char *program, char *base, char *filename) {
  int progress[2];
  if (pipe(progress) != 0) {
    fprintf(stderr, "ACK pipe failed: errno=%d\n", errno);
    return 0;
  }
  char descriptor[32];
  snprintf(descriptor, sizeof(descriptor), "%d", progress[1]);
  char *args[] = {program, "--ack-witness", base, filename, descriptor, NULL};
  posix_spawn_file_actions_t actions;
  pid_t child;
  int rc = posix_spawn_file_actions_init(&actions);
  int destroy = 0;
  if (rc == 0) {
    rc = posix_spawn_file_actions_addclose(&actions, progress[0]);
    if (rc == 0) rc = posix_spawn(&child, program, &actions, NULL, args, environ);
    destroy = posix_spawn_file_actions_destroy(&actions);
  }
  int pipe_error = close(progress[1]) == 0 ? 0 : errno;
  if (rc != 0) {
    fprintf(stderr, "ACK spawn failed: code=%d actions_destroy=%d writer_close_errno=%d\n", rc, destroy, pipe_error);
    if (close(progress[0]) != 0) fprintf(stderr, "ACK reader close failed: errno=%d\n", errno);
    return 0;
  }
  if (destroy || pipe_error)
    fprintf(stderr, "ACK parent cleanup failed: actions_destroy=%d writer_close_errno=%d\n", destroy, pipe_error);
  int waited = ack_wait(child, progress[0], pipe_error == 0);
  return waited && !destroy && !pipe_error;
}

int main(int argc, char **argv) {
  if (argc == 5 && !strcmp(argv[1], "--ack-witness")) {
    char *end;
    errno = 0;
    long descriptor = strtol(argv[4], &end, 10);
    ack_check(!errno && end != argv[4] && !*end && descriptor >= 0 && descriptor <= INT_MAX,
              "progress-descriptor", errno);
    ack_witness(argv[2], argv[3], (int)descriptor);
  }
  assert(argc == 10);
  const char *base = argv[1];
  assert(op(base, BG018_READ_BACK, 1) == BG018_STORAGE_MISSING);
  call.attempt = wrong_uid;
  assert(op(base, BG018_PREPARE_DISPATCH, 1) == BG018_STORAGE_INVALID);
  call.attempt = first;
  pid_t child = fork();
  assert(child >= 0);
  if (!child) {
    crash = 1;
    call.operation = BG018_PREPARE_DISPATCH;
    call.expected_revision = 1;
    (void)bg018_storage(base, after_commit, &call, &row);
    _exit(43);
  }
  int status;
  assert(waitpid(child, &status, 0) == child && WIFEXITED(status) && WEXITSTATUS(status) == 42);
  call.attempt = NULL;
  assert(op(base, BG018_READ_BACK, 2) == BG018_STORAGE_OK && row.prepared_generation == 2 && !strcmp(bytes, first));
  char installation[37];
  memcpy(installation, row.installation_id, sizeof(installation));
  call.attempt = other;
  assert(op(base, BG018_PREPARE_DISPATCH, 1) == BG018_STORAGE_CONFLICT);
  assert(op(base, BG018_PREPARE_DISPATCH, 2) == BG018_STORAGE_OCCUPIED);
  call.prepared_generation = 2;
  call.installation_id = installation;
  assert(op(base, BG018_MARK_CONFIRMED, 2) == BG018_STORAGE_CONFLICT);
  call.attempt = first;
  call.installation_id = "00000000-0000-0000-0000-000000000000";
  assert(op(base, BG018_MARK_CONFIRMED, 2) == BG018_STORAGE_STALE);
  call.installation_id = installation;
  assert(op(base, BG018_MARK_CONFIRMED, 2) == BG018_STORAGE_OK && row.revision == 3);
  assert(op(base, BG018_MARK_CONFIRMED, 2) == BG018_STORAGE_CONFLICT);
  call.attempt = NULL;
  assert(op(base, BG018_READ_BACK, 3) == BG018_STORAGE_MISSING);
  assert(op(base, BG018_READ_SLOT, 0) == BG018_STORAGE_OK && !row.has_editable);
  call.uid = "B"; call.epoch = 8;
  assert(op(base, BG018_READ_SLOT, 0) == BG018_STORAGE_OK && row.revision == 1 && row.has_prepared && strstr(bytes, "original"));
  call.uid = "C"; call.epoch = 9;
  assert(op(base, BG018_READ_BACK, 1) == BG018_STORAGE_STALE);
  call.uid = "D"; call.epoch = 10; call.attempt = first;
  assert(op(base, BG018_PREPARE_DISPATCH, 1) == BG018_STORAGE_MISSING);
  puts("PASS: crash after local COMMIT before receipt; same attempt bytes and ID reopened, exact confirm only, B untouched");

  call.uid = "A"; call.epoch = 7; call.attempt = first;
  assert(op(argv[2], BG018_PREPARE_DISPATCH, 1) == BG018_STORAGE_OK && row.revision == 2 && !strcmp(bytes, first));
  memcpy(installation, row.installation_id, sizeof(installation));
  call.installation_id = installation;
  mutate(argv[2], "UPDATE slot SET revision=3,editable=replace(editable,'original','edited') WHERE uid='A'");
  assert(op(argv[2], BG018_MARK_CONFIRMED, 2) == BG018_STORAGE_CONFLICT);
  assert(op(argv[2], BG018_MARK_CONFIRMED, 3) == BG018_STORAGE_CONFLICT);
  call.discard = 1;
  assert(op(argv[2], BG018_MARK_CONFIRMED, 3) == BG018_STORAGE_CONFLICT);
  assert(op(argv[2], BG018_READ_SLOT, 0) == BG018_STORAGE_OK && row.has_prepared && strstr(bytes, "edited"));
  mutate(argv[2], "UPDATE slot SET revision=4,editable=NULL WHERE uid='A'");
  call.discard = 0;
  assert(op(argv[2], BG018_MARK_CONFIRMED, 4) == BG018_STORAGE_CONFLICT);
  call.discard = 1;
  assert(op(argv[2], BG018_MARK_CONFIRMED, 4) == BG018_STORAGE_OK && row.revision == 5);
  puts("PASS: A2 never touched; explicit discard confirms only an already absent editable copy and exact debt");

  call.discard = 0; call.installation_id = NULL; call.prepared_generation = 0;
  tamper_base = argv[3];
  call.operation = BG018_PREPARE_DISPATCH; call.expected_revision = 1;
  assert(bg018_storage(tamper_base, after_commit, &call, &row) == BG018_STORAGE_UNCERTAIN);
  assert(!row.attempt_size && !row.revision);
  call.attempt = NULL;
  assert(op(tamper_base, BG018_READ_BACK, 2) == BG018_STORAGE_OK && !strcmp(bytes, other));
  assert(op(argv[4], BG018_READ_BACK, 1) == BG018_STORAGE_UNAVAILABLE); // Hot journal.
  assert(op(argv[5], BG018_READ_BACK, 1) == BG018_STORAGE_UNUSED); // No fallback or create.
  mutate(argv[6], "UPDATE account SET state='purged' WHERE uid='A'");
  assert(op(argv[6], BG018_READ_BACK, 1) == BG018_STORAGE_STALE);
  mutate(argv[6], "UPDATE account SET state='pending' WHERE uid='A'");
  assert(op(argv[6], BG018_READ_BACK, 1) == BG018_STORAGE_STALE);
  puts("PASS: post-commit mismatch gives no receipt, unknown/absent/hot and inactive accounts never dispatch");

  call.uid = "A"; call.epoch = 7;
  int start[2];
  assert(pipe(start) == 0);
  pid_t actors[2];
  for (int i = 0; i < 2; ++i) {
    actors[i] = fork();
    assert(actors[i] >= 0);
    if (!actors[i]) {
      assert(close(start[1]) == 0);
      char signal;
      assert(read(start[0], &signal, 1) == 1);
      call.attempt = i ? other : first;
      Bg018StorageResult code = op(argv[7], BG018_PREPARE_DISPATCH, 1);
      _exit(code == BG018_STORAGE_OK ? 0 : code == BG018_STORAGE_CONFLICT ||
            code == BG018_STORAGE_UNAVAILABLE || code == BG018_STORAGE_UNCERTAIN ? 1 : 2);
    }
  }
  assert(close(start[0]) == 0 && write(start[1], "go", 2) == 2 && close(start[1]) == 0);
  int winner = -1;
  for (int i = 0; i < 2; ++i) {
    assert(waitpid(actors[i], &status, 0) == actors[i] && WIFEXITED(status) && WEXITSTATUS(status) <= 1);
    if (WEXITSTATUS(status) == 0) { assert(winner == -1); winner = i; }
  }
  assert(op(argv[7], BG018_READ_BACK, 2) == BG018_STORAGE_OK && (!strcmp(bytes, first) || !strcmp(bytes, other)));
  if (winner >= 0) assert(!strcmp(bytes, winner ? other : first));
  puts("PASS: competing actors on the same UID/epoch/generation yield one durable attempt, at most one receipt");

  // Host ACK witness only, not a transport or Firestore. This commit occurs after the
  // real native receipt. A fresh executable avoids macOS SQLite/os_signpost state inherited
  // across fork. The child still exits before any ACK/confirmation reaches the journal.
  if (!ack_spawn(argv[0], argv[8], argv[9])) return 1;
  assert(op(argv[8], BG018_READ_BACK, 2) == BG018_STORAGE_OK && !strcmp(bytes, first));
  sqlite3 *witness = NULL;
  assert(sqlite3_open_v2(argv[9], &witness, SQLITE_OPEN_READONLY, NULL) == SQLITE_OK);
  sqlite3_stmt *row_check = NULL;
  assert(sqlite3_prepare_v2(witness, "SELECT id,bytes FROM committed", -1, &row_check, NULL) == SQLITE_OK);
  assert(sqlite3_step(row_check) == SQLITE_ROW && !strcmp((const char *)sqlite3_column_text(row_check, 0), "stable-id"));
  assert(sqlite3_column_bytes(row_check, 1) == (int)row.attempt_size &&
         !memcmp(sqlite3_column_blob(row_check, 1), bytes, row.attempt_size));
  assert(sqlite3_step(row_check) == SQLITE_DONE && sqlite3_finalize(row_check) == SQLITE_OK && sqlite3_close(witness) == SQLITE_OK);
  memcpy(installation, row.installation_id, sizeof(installation));
  call.attempt = first; call.installation_id = installation; call.prepared_generation = 2;
  assert(op(argv[8], BG018_MARK_CONFIRMED, 2) == BG018_STORAGE_OK);
  puts("PASS: host-only ACK witness committed once before process exit; exact local attempt reconciles without resend");
}

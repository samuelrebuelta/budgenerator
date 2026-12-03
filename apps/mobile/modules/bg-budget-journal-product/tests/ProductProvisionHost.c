#include "ProductStorage.h"
#include <assert.h>
#include <errno.h>
#include <stdio.h>
#include <sqlite3.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

static int stop = -1;
static int crash = -1;
static const char *compete;
static int contender_busy;
static int before_revalidation;
static int contender_phase = 3;

static void challenge_seal(void) {
  char path[4096];
  int n = snprintf(path, sizeof(path), "%s/BG018ProductSQLite/budget-creation.sqlite", compete);
  assert(n > 0 && (size_t)n < sizeof(path));
  struct stat before, after;
  assert(stat(path, &before) == 0);
  pid_t child = fork();
  assert(child >= 0);
  if (!child) {
    sqlite3 *db = NULL;
    if (sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE, NULL) != SQLITE_OK) _exit(2);
    int rc;
    if (!before_revalidation && contender_phase == 2) {
      // The writer is closed: make the stock process reach COMMIT, not merely fail BEGIN.
      const char *write = "BEGIN IMMEDIATE; UPDATE installation SET id='00000000-0000-0000-0000-000000000000';"
                          "CREATE TABLE foreign_table(x)";
      if (sqlite3_exec(db, write, NULL, NULL, NULL) != SQLITE_OK) _exit(2);
      rc = sqlite3_exec(db, "COMMIT", NULL, NULL, NULL);
    } else {
      const char *sql = before_revalidation ? "INSERT INTO account VALUES('fixture',1,'active')" :
        "BEGIN IMMEDIATE; UPDATE installation SET id='00000000-0000-0000-0000-000000000000';"
        "CREATE TABLE foreign_table(x); COMMIT";
      rc = sqlite3_exec(db, sql, NULL, NULL, NULL);
    }
    if (sqlite3_close(db) != SQLITE_OK) _exit(2);
    _exit(rc == SQLITE_BUSY ? 0 : rc == SQLITE_OK ? 1 : 2);
  }
  int status;
  assert(waitpid(child, &status, 0) == child && WIFEXITED(status) && WEXITSTATUS(status) <= 1);
  contender_busy = WEXITSTATUS(status) == 0;
  assert(stat(path, &after) == 0 && before.st_ino == after.st_ino && before.st_dev == after.st_dev);
}
int bg018_provision_checkpoint(int phase) {
  if (phase == (before_revalidation ? 5 : contender_phase) && compete) challenge_seal();
  if (phase == crash) _exit(42);
  return phase != stop;
}

static int consume(void *context) {
  int *permit = context;
  if (!*permit) return 0;
  *permit = 0;
  return 1;
}

static Bg018StorageResult provision(const char *base, int *permit) {
  const Bg018ProvisionCall call = {.consume_new = consume, .context = permit};
  return bg018_provision(base, &call);
}

static unsigned inventory(const char *base) {
  const char *names[] = {"BG018ProductAuthority", "BG018ProductAuthority/issued",
                        "BG018ProductSQLite", "BG018ProductSQLite/budget-creation.sqlite",
                        "BG018ProductAuthority/ready", "BG018ProductAuthority/.sealing"};
  unsigned result = 0;
  for (size_t i = 0; i < sizeof(names)/sizeof(*names); ++i) {
    char path[4096];
    struct stat st;
    int n = snprintf(path, sizeof(path), "%s/%s", base, names[i]);
    assert(n > 0 && (size_t)n < sizeof(path));
    if (lstat(path, &st) == 0) {
      assert((st.st_mode & 0777) == (S_ISDIR(st.st_mode) ? 0700 : 0600));
      result |= 1u << i;
    } else assert(errno == ENOENT);
  }
  return result;
}

static Bg018StorageResult inspect(const char *base, Bg018StorageOperation operation) {
  Bg018StorageOutput out;
  const Bg018StorageCall call = {.operation = operation, .uid = "A"};
  return bg018_storage(base, NULL, &call, &out);
}

int main(int argc, char **argv) {
  assert(argc == 15);
  int grant = 0;
  assert(provision(argv[1], &grant) == BG018_STORAGE_INVALID && inventory(argv[1]) == 0);
  assert(inspect(argv[1], BG018_INSPECT) == BG018_STORAGE_UNUSED && inventory(argv[1]) == 0);
  grant = 1;
  assert(provision(argv[1], &grant) == BG018_STORAGE_OK && !grant);
  assert(inventory(argv[1]) == 31 && inspect(argv[1], BG018_INSPECT) == BG018_STORAGE_OK);
  assert(inspect(argv[1], BG018_READ_ACCOUNT) == BG018_STORAGE_MISSING);
  assert(provision(argv[1], &grant) == BG018_STORAGE_INVALID);
  grant = 1;
  assert(provision(argv[1], &grant) != BG018_STORAGE_OK && !grant && inventory(argv[1]) == 31);
  compete = argv[10];
  grant = 1;
  Bg018StorageResult sealed = provision(compete, &grant);
  Bg018StorageResult reopened = inspect(compete, BG018_INSPECT);
  if (!contender_busy || sealed != BG018_STORAGE_OK || reopened != BG018_STORAGE_OK) {
    fprintf(stderr, "FAIL: second SQLite process changed same inode during publication (busy=%d, seal=%d, inspect=%d)\n",
            contender_busy, sealed, reopened);
    return 1;
  }
  compete = NULL;
  puts("PASS: stock SQLite process gets SQLITE_BUSY during durable seal; valid READY reopens");
  compete = argv[12];
  contender_phase = 2;
  grant = 1;
  sealed = provision(compete, &grant);
  reopened = inspect(compete, BG018_INSPECT);
  if (!contender_busy || sealed != BG018_STORAGE_OK || reopened != BG018_STORAGE_OK) {
    fprintf(stderr, "FAIL: second SQLite process changed same inode after initializer close (busy=%d, seal=%d, inspect=%d)\n",
            contender_busy, sealed, reopened);
    return 1;
  }
  puts("PASS: stock process reaches COMMIT and gets SQLITE_BUSY after initializer close before blocker removal");
  contender_phase = 3;
  for (stop = 6; stop <= 7; ++stop) {
    grant = 1;
    const char *failure = argv[stop + 7];
    assert(provision(failure, &grant) != BG018_STORAGE_OK && !grant);
    assert(inventory(failure) == (stop == 6 ? 15u : 63u));
    assert(inspect(failure, BG018_INSPECT) != BG018_STORAGE_OK);
  }
  stop = -1;
  puts("PASS: guardian unavailable or READ transaction lost after close; no usable READY");
  compete = argv[11];
  before_revalidation = grant = 1;
  assert(provision(compete, &grant) == BG018_STORAGE_UNAVAILABLE && !contender_busy);
  assert(inspect(compete, BG018_INSPECT) == BG018_STORAGE_ISSUED && inventory(compete) == 15);
  before_revalidation = 0;
  compete = NULL;
  puts("PASS: same-inode account inserted after init COMMIT is rejected by locked revalidation");
  const unsigned expected[] = {3, 15, 63, 63, 63};
  for (stop = 0; stop < 5; ++stop) {
    grant = 1;
    assert(provision(argv[stop + 2], &grant) != BG018_STORAGE_OK && !grant);
    assert(inventory(argv[stop + 2]) == expected[stop]);
    assert(inspect(argv[stop + 2], BG018_INSPECT) != BG018_STORAGE_OK);
    grant = 1;
    assert(provision(argv[stop + 2], &grant) != BG018_STORAGE_OK && !grant);
    assert(inventory(argv[stop + 2]) == expected[stop]);
    printf("PASS: phase %d failure leaves no usable READY and cannot retry\n", stop);
  }
  stop = -1;
  grant = 1;
  assert(provision(argv[7], &grant) != BG018_STORAGE_OK && !grant);
  pid_t victim = fork();
  assert(victim >= 0);
  if (!victim) {
    crash = 1;
    grant = 1;
    (void)provision(argv[8], &grant);
    _exit(43);
  }
  int status;
  assert(waitpid(victim, &status, 0) == victim && WIFEXITED(status) && WEXITSTATUS(status) == 42);
  assert(inspect(argv[8], BG018_INSPECT) == BG018_STORAGE_ISSUED && inventory(argv[8]) == 15);
  grant = 1;
  assert(provision(argv[8], &grant) != BG018_STORAGE_OK && !grant && inventory(argv[8]) == 15);
  puts("PASS: abrupt host process exit after exclusive main creation remains issued");

  int start[2];
  assert(pipe(start) == 0);
  pid_t contenders[2];
  for (int i = 0; i < 2; ++i) {
    contenders[i] = fork();
    assert(contenders[i] >= 0);
    if (!contenders[i]) {
      assert(close(start[1]) == 0);
      char signal;
      assert(read(start[0], &signal, 1) == 1);
      grant = 1;
      Bg018StorageResult code = provision(argv[9], &grant);
      _exit(code == BG018_STORAGE_OK ? 0 : code == BG018_STORAGE_CONFLICT || code == BG018_STORAGE_UNAVAILABLE ? 1 : 2);
    }
  }
  assert(close(start[0]) == 0 && write(start[1], "go", 2) == 2 && close(start[1]) == 0);
  int successes = 0;
  for (int i = 0; i < 2; ++i) {
    assert(waitpid(contenders[i], &status, 0) == contenders[i] && WIFEXITED(status) && WEXITSTATUS(status) <= 1);
    successes += WEXITSTATUS(status) == 0;
  }
  assert(successes == 1 && inventory(argv[9]) == 31 && inspect(argv[9], BG018_INSPECT) == BG018_STORAGE_OK);
  puts("PASS: two processes with external grants, exactly one exclusive installation");
  puts("PASS: checked unused, explicit grant, real SQLite empty installation, no recovery/repair");
}

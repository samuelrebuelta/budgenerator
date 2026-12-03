#include "ProductStorage.h"
#include <assert.h>
#include <limits.h>
#include <sqlite3.h>
#include <stdatomic.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

static const char uid[] = "fixture:a";
static const char initial[] = "{\"id\":\"\",\"number\":0,\"revision\":0,\"createdAt\":\"\",\"updatedAt\":\"\",\"document\":{\"name\":\"ñ🛠\"}}";
static const char different[] = "{\"id\":\"\",\"number\":0,\"revision\":0,\"createdAt\":\"\",\"updatedAt\":\"\",\"document\":{}}";
static const Bg018ExpectedAccount absent = {BG018_EXPECT_ABSENT, 0, 0};
static const char *fault_base, *sql_during_permission;
static int lose_receipt, alter_receipt, displace_receipt;

static void sql(const char *base, const char *query) {
  char path[PATH_MAX];
  assert(snprintf(path, sizeof(path), "%s/BG018ProductSQLite/budget-creation.sqlite", base) > 0);
  sqlite3 *db = NULL;
  assert(sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE, NULL) == SQLITE_OK);
  assert(sqlite3_exec(db, query, NULL, NULL, NULL) == SQLITE_OK);
  assert(sqlite3_close(db) == SQLITE_OK);
}

static void displace_main(const char *base) {
  char from[PATH_MAX], to[PATH_MAX];
  assert(snprintf(from, sizeof(from), "%s/BG018ProductSQLite/budget-creation.sqlite", base) > 0);
  assert(snprintf(to, sizeof(to), "%s/displaced", base) > 0);
  assert(rename(from, to) == 0);
}

int bg018_admission_before_receipt(void) {
  if (alter_receipt) sql(fault_base, "UPDATE slot SET editable=replace(editable,'name','other') WHERE uid='fixture:a'");
  if (displace_receipt) displace_main(fault_base);
  return !lose_receipt;
}

typedef struct { atomic_int available; int calls, allow; const char *base; } Grant;
static int consume(void *context, const char *actor, Bg018ExpectedAccount expected) {
  Grant *grant = context;
  assert(!strcmp(actor, uid) && expected.state >= BG018_EXPECT_ABSENT && expected.state <= BG018_EXPECT_PURGED);
  ++grant->calls;
  if (!atomic_exchange(&grant->available, 0)) return 0;
  if (sql_during_permission) sql(grant->base, sql_during_permission);
  if (fault_base && !displace_receipt && !alter_receipt) displace_main(fault_base);
  return grant->allow;
}

static Bg018StorageResult admit(const char *base, Grant *grant, Bg018ExpectedAccount expected,
                                 const char *editable, Bg018AdmissionReceipt *receipt) {
  const Bg018AdmissionPermission permission = {consume, grant};
  return bg018_admit_ordinary_budget(base, NULL, &permission, uid, expected, editable, receipt);
}

static int approve(void *context) { (void)context; return 1; }
static void provision(const char *base) {
  const Bg018ProvisionCall call = {.consume_new = approve};
  assert(bg018_provision(base, &call) == BG018_STORAGE_OK);
}

static void verify(const char *base, uint64_t epoch, uint64_t generation, const char *editable, int prepared) {
  char output[sizeof(initial) + sizeof(different)] = {0};
  Bg018StorageOutput row;
  const Bg018StorageCall call = {.operation = BG018_READ_SLOT, .uid = uid, .epoch = epoch,
                                 .output = output, .capacity = sizeof(output)};
  assert(bg018_storage(base, NULL, &call, &row) == BG018_STORAGE_OK);
  assert(row.epoch == epoch && row.revision == generation && row.has_prepared == prepared);
  assert(!strcmp(output, editable));
}

static void rejects(const char *base, Bg018ExpectedAccount expected, Bg018StorageResult reason) {
  Grant grant = {1, 0, 1, base};
  Bg018AdmissionReceipt receipt = {77, 77};
  assert(admit(base, &grant, expected, initial, &receipt) == reason);
  assert(grant.calls == 1 && !receipt.epoch && !receipt.generation);
}

static void competitor(const char *base, int start, int ready, const char *text, int winning_code) {
  Grant grant = {1, 0, 1, base};
  Bg018AdmissionReceipt receipt;
  char byte = 0;
  assert(write(ready, &byte, 1) == 1 && read(start, &byte, 1) == 1);
  Bg018StorageResult code = admit(base, &grant, absent, text, &receipt);
  if (code == BG018_STORAGE_OK) {
    assert(receipt.epoch == 1 && receipt.generation == 1);
    _exit(winning_code);
  }
  assert(code == BG018_STORAGE_STALE || code == BG018_STORAGE_OCCUPIED ||
         code == BG018_STORAGE_UNAVAILABLE || code == BG018_STORAGE_UNCERTAIN);
  assert(!receipt.epoch && !receipt.generation);
  _exit(code == BG018_STORAGE_UNCERTAIN ? winning_code + 10 : 0);
}

static void competing(const char *base) {
  provision(base);
  int start[2], ready[2];
  assert(pipe(start) == 0 && pipe(ready) == 0);
  pid_t first = fork();
  assert(first >= 0);
  if (!first) competitor(base, start[0], ready[1], initial, 1);
  pid_t second = fork();
  assert(second >= 0);
  if (!second) competitor(base, start[0], ready[1], different, 2);
  char byte;
  assert(read(ready[0], &byte, 1) == 1 && read(ready[0], &byte, 1) == 1 && write(start[1], "go", 2) == 2);
  int a, b;
  assert(waitpid(first, &a, 0) == first && WIFEXITED(a));
  assert(waitpid(second, &b, 0) == second && WIFEXITED(b));
  // The committed winner may be uncertain if the other opener temporarily held the flock on read-back.
  int x = WEXITSTATUS(a), y = WEXITSTATUS(b);
  assert((!y && (x == 1 || x == 11)) || (!x && (y == 2 || y == 12)));
  for (int i = 0; i < 2; ++i) { close(start[i]); close(ready[i]); }
  verify(base, 1, 1, x ? initial : different, 0);
  puts("PASS: competing native processes, exactly one committed budget, no overwrite");
}

int main(int argc, char **argv) {
  assert(argc == 11);
  const char *fresh = argv[1], *used = argv[2], *purged = argv[3], *partial = argv[4], *seal = argv[5],
             *lost = argv[6], *changed = argv[7], *race = argv[8], *unused = argv[9], *displaced = argv[10];
  provision(fresh);
  Grant grant = {1, 0, 0, fresh};
  Bg018AdmissionReceipt receipt;
  assert(admit(fresh, &grant, absent, initial, &receipt) == BG018_STORAGE_INVALID);
  grant.allow = 1;
  assert(admit(fresh, &grant, absent, initial, &receipt) == BG018_STORAGE_INVALID && grant.calls == 2);
  assert(bg018_storage(fresh, NULL, &(Bg018StorageCall){.operation = BG018_READ_ACCOUNT, .uid = uid},
                      &(Bg018StorageOutput){0}) == BG018_STORAGE_MISSING);
  atomic_store(&grant.available, 1);
  assert(admit(fresh, &grant, absent, "{}", &receipt) == BG018_STORAGE_INVALID);
  assert(bg018_storage(fresh, NULL, &(Bg018StorageCall){.operation = BG018_READ_ACCOUNT, .uid = uid},
                      &(Bg018StorageOutput){0}) == BG018_STORAGE_MISSING);
  atomic_store(&grant.available, 1);
  assert(admit(fresh, &grant, absent, initial, &receipt) == BG018_STORAGE_OK);
  assert(receipt.epoch == 1 && receipt.generation == 1);
  assert(admit(fresh, &grant, absent, different, &receipt) == BG018_STORAGE_INVALID);
  rejects(fresh, (Bg018ExpectedAccount){BG018_EXPECT_ACTIVE_EMPTY, 1, 1}, BG018_STORAGE_OCCUPIED);
  verify(fresh, 1, 1, initial, 0);
  puts("PASS: checked absence, exact initial bytes, denied/double use and editable preservation");

  provision(used);
  sql(used, "INSERT INTO account VALUES('fixture:a',7,'active'); INSERT INTO slot VALUES('fixture:a','budget',4,NULL,'debt',4)");
  rejects(used, (Bg018ExpectedAccount){BG018_EXPECT_ACTIVE_EMPTY, 7, 4}, BG018_STORAGE_OCCUPIED);
  verify(used, 7, 4, "", 1);
  sql(used, "UPDATE slot SET prepared=NULL,prepared_revision=NULL,revision=5");
  rejects(used, (Bg018ExpectedAccount){BG018_EXPECT_ACTIVE_EMPTY, 7, 4}, BG018_STORAGE_STALE);
  rejects(used, (Bg018ExpectedAccount){BG018_EXPECT_ACTIVE_EMPTY, 6, 5}, BG018_STORAGE_STALE);
  grant = (Grant){1, 0, 1, used};
  assert(admit(used, &grant, (Bg018ExpectedAccount){BG018_EXPECT_ACTIVE_EMPTY, 7, 5}, initial, &receipt) == BG018_STORAGE_OK);
  assert(receipt.epoch == 7 && receipt.generation == 6);
  verify(used, 7, 6, initial, 0);
  puts("PASS: debt preserved, stale generation/epoch rejected, exact empty active slot advances generation only");

  provision(purged);
  sql(purged, "INSERT INTO account VALUES('fixture:a',7,'pending')");
  rejects(purged, (Bg018ExpectedAccount){BG018_EXPECT_PURGED, 7, 0}, BG018_STORAGE_STALE);
  sql(purged, "UPDATE account SET state='blocked'");
  rejects(purged, (Bg018ExpectedAccount){BG018_EXPECT_PURGED, 7, 0}, BG018_STORAGE_STALE);
  sql(purged, "UPDATE account SET state='purged'; INSERT INTO slot VALUES('fixture:a','budget',1,NULL,NULL,NULL)");
  rejects(purged, (Bg018ExpectedAccount){BG018_EXPECT_PURGED, 7, 0}, BG018_STORAGE_CONFLICT);
  sql(purged, "DELETE FROM slot");
  rejects(purged, (Bg018ExpectedAccount){BG018_EXPECT_PURGED, 6, 0}, BG018_STORAGE_STALE);
  grant = (Grant){1, 0, 1, purged};
  assert(admit(purged, &grant, (Bg018ExpectedAccount){BG018_EXPECT_PURGED, 7, 0}, initial, &receipt) == BG018_STORAGE_OK);
  assert(receipt.epoch == 8 && receipt.generation == 1);
  verify(purged, 8, 1, initial, 0);
  puts("PASS: pending, blocked and partial purged rejected; exact purged tombstone advances epoch");

  provision(partial);
  sql(partial, "INSERT INTO account VALUES('fixture:a',7,'active')");
  rejects(partial, absent, BG018_STORAGE_STALE);
  rejects(partial, (Bg018ExpectedAccount){BG018_EXPECT_ACTIVE_EMPTY, 7, 1}, BG018_STORAGE_STALE);
  sql_during_permission = "UPDATE installation SET id='00000000-0000-0000-0000-000000000000'";
  rejects(partial, (Bg018ExpectedAccount){BG018_EXPECT_ACTIVE_EMPTY, 7, 1}, BG018_STORAGE_UNAVAILABLE);
  provision(lost);
  sql_during_permission = "CREATE TRIGGER foreign_trigger AFTER INSERT ON slot BEGIN SELECT 1; END";
  rejects(lost, absent, BG018_STORAGE_UNAVAILABLE);
  sql_during_permission = NULL;
  puts("PASS: active with missing slot and same-inode installation/schema mutation rejected");

  provision(seal);
  fault_base = seal;
  rejects(seal, absent, BG018_STORAGE_UNAVAILABLE);
  fault_base = NULL;

  provision(changed);
  alter_receipt = 1;
  fault_base = changed;
  rejects(changed, absent, BG018_STORAGE_UNCERTAIN);
  fault_base = NULL;
  alter_receipt = 0;
  rejects(changed, absent, BG018_STORAGE_STALE);

  provision(displaced);
  fault_base = displaced;
  displace_receipt = 1;
  rejects(displaced, absent, BG018_STORAGE_UNCERTAIN);
  fault_base = NULL;
  displace_receipt = 0;

  sql(lost, "DROP TRIGGER foreign_trigger");
  lose_receipt = 1;
  grant = (Grant){1, 0, 1, lost};
  assert(admit(lost, &grant, absent, initial, &receipt) == BG018_STORAGE_UNCERTAIN);
  assert(!receipt.epoch && !receipt.generation);
  lose_receipt = 0;
  assert(admit(lost, &grant, absent, initial, &receipt) == BG018_STORAGE_INVALID);
  verify(lost, 1, 1, initial, 0);
  puts("PASS: changed seal, changed exact receipt and lost confirmation fail closed with no retry");

  competing(race);
  rejects(unused, absent, BG018_STORAGE_UNAVAILABLE);
  return 0;
}

#include "ProductStorage.h"
#include <assert.h>
#include <fcntl.h>
#include <stdio.h>
#include <sys/file.h>
#include <unistd.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char **argv) {
  assert(argc >= 6);
  char snapshot[4096];
  Bg018StorageOutput row;
  Bg018StorageCall call = {.operation = BG018_INSPECT};
  assert(bg018_storage(argv[1], NULL, &call, &row) == BG018_STORAGE_UNUSED);
  assert(bg018_storage(argv[2], NULL, &call, &row) == BG018_STORAGE_ISSUED);
  assert(bg018_storage(argv[3], NULL, &call, &row) == BG018_STORAGE_UNAVAILABLE);
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_OK);
  for (int i = 6; i < argc; ++i)
    assert(bg018_storage(argv[i], NULL, &call, &row) == BG018_STORAGE_UNAVAILABLE);
  char lock_path[4096];
  int n = snprintf(lock_path, sizeof(lock_path), "%s/BG018ProductSQLite/.bg018.lock", argv[4]);
  assert(n > 0 && (size_t)n < sizeof(lock_path));
  int lock = open(lock_path, O_RDWR);
  assert(lock >= 0 && !flock(lock, LOCK_EX | LOCK_NB));
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_UNAVAILABLE);
  assert(!close(lock));
  call.operation = BG018_READ_ACCOUNT;
  call.uid = "Z";
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_MISSING);
  call.uid = "__invalid__";
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_INVALID);
  call.uid = "A";
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_OK && row.epoch == 7);
  call.operation = BG018_READ_SLOT;
  call.epoch = 7;
  call.output = snapshot;
  call.capacity = sizeof(snapshot);
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_OK && row.revision == 1);
  call.operation = BG018_CAS_EDITABLE;
  call.expected_revision = 1;
  call.editable = "{\"id\":\"\",\"revision\":0,\"number\":0,\"createdAt\":\"\",\"updatedAt\":\"\",\"document\":{\"name\":\"changed\"}}";
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_OK && row.revision == 2);
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_CONFLICT);
  call.epoch = 6;
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_STALE);
  call.uid = "B";
  call.epoch = 8;
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_OCCUPIED);
  call.uid = "A";
  call.epoch = 7;
  call.expected_revision = 2;
  call.editable = "{}";
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_INVALID);
  call.operation = BG018_READ_SLOT;
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_OK && row.revision == 2);
  assert(strstr(snapshot, "changed") != NULL);
  assert(bg018_storage(argv[5], NULL, &call, &row) == BG018_STORAGE_UNAVAILABLE);
  call.operation = BG018_CAS_EDITABLE;
  call.expected_revision = 1;
  call.editable = NULL;
  assert(bg018_storage(argv[5], NULL, &call, &row) == BG018_STORAGE_UNAVAILABLE);
  call.operation = BG018_READ_SLOT;
  call.uid = "B";
  call.epoch = 8;
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_OK && row.revision == 1 && row.has_prepared);
  assert(strstr(snapshot, "original") != NULL);
  call.uid = "D";
  call.epoch = 10;
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_MISSING);
  call.uid = "C";
  call.epoch = 9;
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_STALE);
  call.operation = BG018_CAS_EDITABLE;
  call.uid = "A";
  call.epoch = 7;
  call.expected_revision = 2;
  call.editable = NULL;
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_OK && row.revision == 3);
  call.operation = BG018_READ_SLOT;
  assert(bg018_storage(argv[4], NULL, &call, &row) == BG018_STORAGE_OK && row.revision == 3 && !row.has_editable);
  puts("PASS: native file-backed inspect, account/slot read, CAS and failure fencing");
}

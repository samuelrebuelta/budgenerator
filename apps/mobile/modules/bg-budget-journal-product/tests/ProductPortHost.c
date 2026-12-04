// Test transport only; not compiled into iOS/Android. No SQL, markers or fallback here.
#include "ProductStorage.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static char input[BG018_STORAGE_ATTEMPT_MAX + 1], output[BG018_STORAGE_ATTEMPT_MAX + 1];
static int grant(void *unused) { (void)unused; return 1; }

int main(int argc, char **argv) {
  if (argc != 7) return 2;
  size_t n = fread(input, 1, sizeof(input), stdin);
  if (ferror(stdin) || n == sizeof(input) || memchr(input, 0, n)) return 2;
  const char *base = argv[1], *method = argv[2];
  Bg018StorageCall call = {.uid = argv[3], .epoch = strtoull(argv[4], NULL, 10),
    .expected_revision = strtoull(argv[5], NULL, 10), .prepared_generation = strtoull(argv[6], NULL, 10),
    .output = output, .capacity = sizeof(output)};
  Bg018StorageOutput row = {0};
  Bg018StorageResult status;
  if (!strcmp(method, "provision")) {
    const Bg018ProvisionCall permission = {.consume_new = grant};
    status = bg018_provision(base, &permission);
  } else {
    if (!strcmp(method, "slot")) call.operation = BG018_READ_SLOT;
    else if (!strcmp(method, "edit")) { call.operation = BG018_CAS_EDITABLE; call.editable = n ? input : NULL; }
    else if (!strcmp(method, "prepare")) { call.operation = BG018_PREPARE_DISPATCH; call.attempt = input; }
    else if (!strcmp(method, "back")) call.operation = BG018_READ_BACK;
    else if (!strcmp(method, "confirm") || !strcmp(method, "purge")) {
      int purge = !strcmp(method, "purge");
      call.operation = purge ? BG018_CAPTURE_EXIT : BG018_READ_BACK;
      status = bg018_storage(base, NULL, &call, &row);
      if (status != BG018_STORAGE_OK) goto response;
      if (!purge && (n != row.attempt_size || memcmp(input, output, n))) { status = BG018_STORAGE_CONFLICT; goto response; }
      char seal[37];
      memcpy(seal, row.installation_id, sizeof(seal));
      call.installation_id = seal;
      call.operation = purge ? BG018_PURGE_EXIT : BG018_MARK_CONFIRMED;
      call.attempt = purge ? NULL : input;
      status = bg018_storage(base, NULL, &call, &row);
      goto response;
    } else return 2;
    status = bg018_storage(base, NULL, &call, &row);
  }
response:
  printf("%d %llu %llu %d %d\n", status, (unsigned long long)row.revision,
         (unsigned long long)row.prepared_generation, row.has_prepared, row.state);
  if (status == BG018_STORAGE_OK) {
    size_t size = call.operation == BG018_READ_SLOT ? row.editable_size : row.attempt_size;
    if (size && fwrite(output, 1, size, stdout) != size) return 2;
  }
  return 0;
}

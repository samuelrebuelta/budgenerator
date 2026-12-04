#ifndef BG018_PRODUCT_STORAGE_H
#define BG018_PRODUCT_STORAGE_H

#include <stddef.h>
#include <stdint.h>

#define BG018_STORAGE_EDITABLE_MAX (256 * 1024)
enum { BG018_STORAGE_ATTEMPT_MAX = 6 * BG018_STORAGE_EDITABLE_MAX + 16384 };

typedef enum {
  BG018_STORAGE_OK, BG018_STORAGE_UNUSED, BG018_STORAGE_ISSUED, BG018_STORAGE_UNAVAILABLE,
  BG018_STORAGE_INVALID, BG018_STORAGE_MISSING, BG018_STORAGE_STALE,
  BG018_STORAGE_CONFLICT, BG018_STORAGE_OCCUPIED, BG018_STORAGE_UNCERTAIN
} Bg018StorageResult;

typedef enum {
  BG018_INSPECT, BG018_READ_ACCOUNT, BG018_READ_SLOT, BG018_CAS_EDITABLE,
  BG018_PREPARE_DISPATCH, BG018_READ_BACK, BG018_MARK_CONFIRMED,
  BG018_CAPTURE_EXIT, BG018_PURGE_EXIT
} Bg018StorageOperation;
typedef enum { BG018_ACTIVE = 1, BG018_PENDING, BG018_PURGED, BG018_BLOCKED } Bg018AccountState;
typedef struct {
  Bg018StorageOperation operation;
  const char *uid;
  uint64_t epoch, expected_revision;
  const char *editable; // NULL clears only an existing editable slot without prepared debt.
  char *output;
  size_t capacity;
  const char *attempt, *installation_id;
  uint64_t prepared_generation;
  int discard;
} Bg018StorageCall;
typedef struct {
  Bg018AccountState state;
  uint64_t epoch, revision;
  size_t editable_size;
  int has_editable, has_prepared;
  uint64_t prepared_generation;
  size_t attempt_size;
  char installation_id[37];
} Bg018StorageOutput;

typedef int (*Bg018CheckExclusion)(const char *directory);
typedef struct {
  int (*consume_new)(void *context);
  void *context;
  Bg018CheckExclusion is_excluded, exclude_new;
} Bg018ProvisionCall;

typedef enum { BG018_EXPECT_ABSENT = 0, BG018_EXPECT_ACTIVE_EMPTY = 1, BG018_EXPECT_PURGED = 2 } Bg018ExpectedAccountState;
typedef struct {
  Bg018ExpectedAccountState state;
  // Absent: both zero. ActiveEmpty: epoch and existing empty slot generation. Purged: epoch, generation zero.
  uint64_t epoch, generation;
} Bg018ExpectedAccount;
typedef struct {
  // The trusted caller owns atomic one-shot consumption, bound to this storage, UID and expectation.
  int (*consume)(void *context, const char *uid, Bg018ExpectedAccount expected);
  void *context;
} Bg018AdmissionPermission;
typedef struct { uint64_t epoch, generation; } Bg018AdmissionReceipt;

// Synchronous, native-internal only. No handle or path is accepted from, or returned to, Expo.
__attribute__((visibility("hidden"))) Bg018StorageResult bg018_storage(
    const char *base, Bg018CheckExclusion is_excluded, const Bg018StorageCall *, Bg018StorageOutput *);
__attribute__((visibility("hidden"))) Bg018StorageResult bg018_provision(const char *base, const Bg018ProvisionCall *);
// UID and editable are immutable UTF-8 C strings for the duration of this call (including the verifier).
__attribute__((visibility("hidden"))) Bg018StorageResult bg018_admit_ordinary_budget(
    const char *base, Bg018CheckExclusion, const Bg018AdmissionPermission *, const char *uid,
    Bg018ExpectedAccount, const char *initial_editable, Bg018AdmissionReceipt *);
#endif

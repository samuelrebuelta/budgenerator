#ifndef BG018_JOURNAL_HOST_H
#define BG018_JOURNAL_HOST_H

#include <stddef.h>
#include <stdint.h>

#define BG018_MAIN "budget-creation.sqlite"
#define BG018_INSTALL_LOCK ".bg018.lock"
#define BG018_PAYLOAD_MAX (256u * 1024u)

typedef struct Bg018Journal Bg018Journal;
typedef struct { uint64_t dev, ino, uid, nlink, mode; } Bg018FileProof;
typedef struct { Bg018FileProof root, main, lock; } Bg018Seal;
typedef enum {
  BG018_OK, BG018_PATH, BG018_LOCK, BG018_OPEN, BG018_FD, BG018_SCHEMA,
  BG018_HOT_OR_UNKNOWN, BG018_STALE, BG018_SQL, BG018_CONFLICT, BG018_INVALID
} Bg018Result;

Bg018Result bg018_open(const char *canonical_root, const Bg018Seal *seal,
                      const char *installation_id, Bg018Journal **out);
Bg018Result bg018_read(Bg018Journal *journal, uint64_t *revision, void *payload, size_t *length);
Bg018Result bg018_begin(Bg018Journal *journal);
Bg018Result bg018_stage(Bg018Journal *journal, uint64_t expected_revision, const void *payload, size_t length);
Bg018Result bg018_commit(Bg018Journal *journal);
Bg018Result bg018_rollback(Bg018Journal *journal);
Bg018Result bg018_close(Bg018Journal **journal);

#ifdef BG018_HOST_TEST
typedef enum { BG018_BEFORE_OPEN, BG018_BEFORE_FD, BG018_AFTER_OPEN, BG018_BEFORE_MAIN_WRITE,
  BG018_BEFORE_JOURNAL_WRITE, BG018_BEFORE_DELETE } Bg018Stage;
typedef void (*Bg018Hook)(Bg018Stage, void *);
typedef struct { unsigned sql, writes, dir_syncs; Bg018FileProof observed; char vfs_name[48]; } Bg018Observation;
Bg018Result bg018_test_open(const char *root, const Bg018Seal *seal, const char *id,
                           Bg018Hook hook, void *context, Bg018Observation *obs, Bg018Journal **out);
void bg018_test_hook(Bg018Journal *, Bg018Hook, void *);
Bg018Result bg018_test_flush(Bg018Journal *);
Bg018Observation bg018_test_observation(Bg018Journal *);
int bg018_test_registered(const char *name);
int bg018_test_reopen_owner_denied(Bg018Journal *);
#endif
#endif

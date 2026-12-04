#ifndef BG018_SCOPE_H
#define BG018_SCOPE_H

#include "journal_host.h"
#ifndef SQLITE_AMALGAMATION
#include "sqlite3.h"
#endif
#include <sys/stat.h>

#define BG018_FCNTL_PROOF 0x424701
#define BG018_JOURNAL BG018_MAIN "-journal"
#define BG018_VIRTUAL "/bg018-private/" BG018_MAIN

typedef struct {
  exsqlite3_vfs vfs; /* first; private VFS callbacks recover the owning connection */
  char vfs_name[48];
  const char *root_path;
  int root_fd, lock_fd, authorized, failed, owns_journal;
  sqlite3 *owner;
  int open_attempted, opening, main_consumed;
  Bg018FileProof root, main, lock, side;
  Bg018Result error;
#ifdef BG018_HOST_TEST
  Bg018Hook hook;
  void *hook_context;
  Bg018Observation observation;
#endif
} Bg018Scope;

int bg018_vfs_init(Bg018Scope *scope);
int bg018_vfs_open(Bg018Scope *scope, sqlite3 **out);
int bg018_live(Bg018Scope *scope);
int bg018_private_file(const struct stat *st);
int bg018_matches(const Bg018FileProof *expected, const struct stat *st);
Bg018FileProof bg018_proof(const struct stat *st);
void bg018_fail(Bg018Scope *scope, Bg018Result reason);

#ifdef BG018_HOST_TEST
#define BG018_HOOK(s, stage) do { if ((s)->hook) (s)->hook(stage, (s)->hook_context); } while (0)
#define BG018_COUNT(s, member) (++(s)->observation.member)
#else
#define BG018_HOOK(s, stage) ((void)(s))
#define BG018_COUNT(s, member) ((void)(s))
#endif
#endif

#include "scope.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <unistd.h>

struct Bg018Journal {
  Bg018Scope scope;
  sqlite3 *db;
};

static int same_inode(const struct stat *a, const struct stat *b) {
  return a->st_dev == b->st_dev && a->st_ino == b->st_ino;
}

int bg018_private_file(const struct stat *st) {
  return S_ISREG(st->st_mode) && st->st_uid == geteuid() && st->st_nlink == 1 &&
         (st->st_mode & 0077) == 0 && (st->st_mode & S_IWUSR) != 0;
}

Bg018FileProof bg018_proof(const struct stat *st) {
  return (Bg018FileProof){ st->st_dev, st->st_ino, st->st_uid, st->st_nlink, st->st_mode };
}

int bg018_matches(const Bg018FileProof *p, const struct stat *st) {
  return bg018_private_file(st) && p->dev == (uint64_t)st->st_dev && p->ino == st->st_ino &&
         p->uid == st->st_uid && p->mode == st->st_mode && p->nlink == st->st_nlink;
}

void bg018_fail(Bg018Scope *s, Bg018Result reason) {
  if (!s->failed) s->error = reason;
  s->failed = 1;
}

static int live_root(Bg018Scope *s) {
  struct stat opened, named;
  return fstat(s->root_fd, &opened) == 0 && lstat(s->root_path, &named) == 0 &&
         S_ISDIR(named.st_mode) && named.st_uid == geteuid() &&
         (named.st_mode & 0077) == 0 && same_inode(&opened, &named) &&
         s->root.dev == (uint64_t)opened.st_dev && s->root.ino == opened.st_ino &&
         s->root.uid == opened.st_uid && s->root.mode == opened.st_mode;
}

static int live_lock(Bg018Scope *s) {
  struct stat opened, named;
  return fstat(s->lock_fd, &opened) == 0 &&
         fstatat(s->root_fd, BG018_INSTALL_LOCK, &named, AT_SYMLINK_NOFOLLOW) == 0 &&
         bg018_matches(&s->lock, &opened) && bg018_matches(&s->lock, &named);
}

int bg018_live(Bg018Scope *s) {
  struct stat st;
  if (s->failed) return 0;
  if (!live_root(s) || !live_lock(s) || fstatat(s->root_fd, BG018_MAIN, &st, AT_SYMLINK_NOFOLLOW) != 0 ||
      !bg018_matches(&s->main, &st)) {
    bg018_fail(s, BG018_STALE);
    return 0;
  }
  int rc = fstatat(s->root_fd, BG018_JOURNAL, &st, AT_SYMLINK_NOFOLLOW);
  if (s->owns_journal ? rc == 0 && bg018_matches(&s->side, &st) : rc != 0 && errno == ENOENT)
    return 1;
  bg018_fail(s, s->owns_journal ? BG018_STALE : BG018_HOT_OR_UNKNOWN);
  return 0;
}

static int clean_inventory(Bg018Scope *s) {
  int fd = openat(s->root_fd, ".", O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return 0;
  DIR *d = fdopendir(fd);
  if (!d) { close(fd); return 0; }
  int ok = 1;
  for (;;) {
    errno = 0;
    struct dirent *entry = readdir(d);
    if (!entry) { if (errno) ok = 0; break; }
    const char *n = entry->d_name;
    if (strcmp(n, ".") && strcmp(n, "..") && strcmp(n, BG018_MAIN) && strcmp(n, BG018_INSTALL_LOCK)) {
      ok = 0;
      break;
    }
  }
  return closedir(d) == 0 && ok;
}

static int attested(Bg018Journal *h) {
  Bg018FileProof p = {0};
  Bg018FileProof *seal = &h->scope.main;
  int rc = exsqlite3_file_control(h->db, "main", BG018_FCNTL_PROOF, &p);
#ifdef BG018_HOST_TEST
  if (rc == SQLITE_OK) h->scope.observation.observed = p;
#endif
  return rc == SQLITE_OK && p.dev == seal->dev && p.ino == seal->ino && p.uid == seal->uid &&
         p.nlink == seal->nlink && p.mode == seal->mode;
}

static int scalar(Bg018Journal *h, const char *text, const char *expected, int number) {
  exsqlite3_stmt *stmt = NULL;
  int ok = 0;
  BG018_COUNT(&h->scope, sql);
  if (exsqlite3_prepare_v2(h->db, text, -1, &stmt, NULL) == SQLITE_OK && stmt &&
      exsqlite3_stmt_readonly(stmt) && exsqlite3_step(stmt) == SQLITE_ROW) {
    if (expected) {
      const unsigned char *data = exsqlite3_column_text(stmt, 0);
      size_t n = strlen(expected);
      ok = data && (size_t)exsqlite3_column_bytes(stmt, 0) == n && memcmp(data, expected, n) == 0;
    } else {
      ok = exsqlite3_column_type(stmt, 0) == SQLITE_INTEGER && exsqlite3_column_int(stmt, 0) == number;
    }
    ok = ok && exsqlite3_step(stmt) == SQLITE_DONE;
  }
  return exsqlite3_finalize(stmt) == SQLITE_OK && ok;
}

static int triggers_off(Bg018Journal *h) {
  int on = 1;
  return exsqlite3_db_config(h->db, SQLITE_DBCONFIG_ENABLE_TRIGGER, -1, &on) == SQLITE_OK && on == 0;
}

static int schema_objects(Bg018Journal *h) {
  return scalar(h, "SELECT count(*) FROM sqlite_schema", NULL, 3) &&
         scalar(h, "SELECT sql FROM sqlite_schema WHERE name='installation' AND tbl_name='installation' AND type='table' AND rootpage>0",
                "CREATE TABLE installation (id TEXT PRIMARY KEY NOT NULL) STRICT", 0) &&
         scalar(h, "SELECT sql FROM sqlite_schema WHERE name='slot' AND tbl_name='slot' AND type='table' AND rootpage>0",
                "CREATE TABLE slot (revision INTEGER NOT NULL, payload BLOB NOT NULL) STRICT", 0) &&
         scalar(h, "SELECT count(*) FROM sqlite_schema WHERE name='sqlite_autoindex_installation_1' "
                   "AND tbl_name='installation' AND type='index' AND sql IS NULL AND rootpage>0", NULL, 1);
}

static int schema(Bg018Journal *h, const char *id) {
  return exsqlite3_db_config(h->db, SQLITE_DBCONFIG_DEFENSIVE, 1, NULL) == SQLITE_OK &&
         exsqlite3_db_config(h->db, SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0, NULL) == SQLITE_OK &&
         exsqlite3_db_config(h->db, SQLITE_DBCONFIG_ENABLE_TRIGGER, 0, NULL) == SQLITE_OK &&
         triggers_off(h) &&
         scalar(h, "PRAGMA application_id", NULL, 0x42474a31) &&
         scalar(h, "PRAGMA user_version", NULL, 2) &&
         schema_objects(h) &&
         scalar(h, "SELECT id FROM installation", id, 0) &&
         scalar(h, "SELECT count(*) FROM slot", NULL, 1) &&
         scalar(h, "PRAGMA quick_check(1)", "ok", 0);
}

static Bg018Result open_inner(const char *root, const Bg018Seal *seal, const char *id,
    int (*validate_schema)(Bg018Journal *, const char *),
#ifdef BG018_HOST_TEST
    Bg018Hook hook, void *context, Bg018Observation *obs,
#endif
    Bg018Journal **out) {
  *out = NULL;
#ifdef BG018_HOST_TEST
  if (obs) *obs = (Bg018Observation){0};
#endif
  char resolved[PATH_MAX];
  if (!root || !seal || !id || !realpath(root, resolved) || strcmp(resolved, root)) return BG018_PATH;
  Bg018Journal *h = calloc(1, sizeof(*h));
  if (!h) return BG018_OPEN;
  Bg018Scope *s = &h->scope;
  s->root_fd = s->lock_fd = -1;
  s->root = seal->root;
  s->main = seal->main;
  s->lock = seal->lock;
  s->root_path = strdup(root);
#ifdef BG018_HOST_TEST
  s->hook = hook;
  s->hook_context = context;
#endif
  Bg018Result result = BG018_PATH;
  if (!s->root_path) goto failed;
  s->root_fd = open(root, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (s->root_fd < 0 || !live_root(s)) goto failed;
  result = BG018_LOCK;
  s->lock_fd = openat(s->root_fd, BG018_INSTALL_LOCK, O_RDWR | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
  if (s->lock_fd < 0 || !live_lock(s) || flock(s->lock_fd, LOCK_EX | LOCK_NB) != 0 || !live_lock(s)) goto failed;
  result = BG018_HOT_OR_UNKNOWN;
  if (!clean_inventory(s)) goto failed;
  result = BG018_PATH;
  if (!bg018_live(s)) goto failed;
  result = BG018_OPEN;
  if (bg018_vfs_init(s) != SQLITE_OK) goto failed;
#ifdef BG018_HOST_TEST
  memcpy(s->observation.vfs_name, s->vfs_name, sizeof(s->vfs_name));
  if (obs) *obs = s->observation;
#endif
  BG018_HOOK(s, BG018_BEFORE_OPEN);
  if (bg018_vfs_open(s, &h->db) != SQLITE_OK) goto failed;
  BG018_HOOK(s, BG018_AFTER_OPEN);
  result = BG018_FD;
  if (!attested(h) || !bg018_live(s)) goto failed;
  result = BG018_SCHEMA;
  if (!validate_schema(h, id)) goto failed;
  result = BG018_STALE;
  if (!attested(h) || !bg018_live(s)) goto failed;
  result = BG018_HOT_OR_UNKNOWN;
  if (!clean_inventory(s)) goto failed;
#ifdef BG018_HOST_TEST
  if (obs) *obs = s->observation;
  s->hook = NULL;
#endif
  s->authorized = 1;
  *out = h;
  return BG018_OK;

failed:
#ifdef BG018_HOST_TEST
  if (obs) *obs = s->observation;
#endif
  if (s->failed) result = s->error;
  (void)bg018_close(&h);
  return result;
}

Bg018Result bg018_open(const char *root, const Bg018Seal *seal, const char *id, Bg018Journal **out) {
  return open_inner(root, seal, id, schema,
#ifdef BG018_HOST_TEST
                    NULL, NULL, NULL,
#endif
                    out);
}

static Bg018Result result(Bg018Journal *h, int rc) {
  return h->scope.failed ? h->scope.error : rc == SQLITE_OK ? BG018_OK : BG018_SQL;
}

static Bg018Result exec(Bg018Journal *h, const char *sql) {
  if (!bg018_live(&h->scope)) return h->scope.error;
  BG018_COUNT(&h->scope, sql);
  return result(h, exsqlite3_exec(h->db, sql, NULL, NULL, NULL));
}

Bg018Result bg018_begin(Bg018Journal *h) { return exec(h, "BEGIN IMMEDIATE"); }
Bg018Result bg018_commit(Bg018Journal *h) { return exec(h, "COMMIT"); }
Bg018Result bg018_rollback(Bg018Journal *h) { return exec(h, "ROLLBACK"); }

Bg018Result bg018_stage(Bg018Journal *h, uint64_t expected, const void *payload, size_t size) {
  if ((!payload && size) || size > BG018_PAYLOAD_MAX || expected >= INT64_MAX || exsqlite3_get_autocommit(h->db))
    return BG018_INVALID;
  if (!bg018_live(&h->scope)) return h->scope.error;
  if (!triggers_off(h) || !schema_objects(h))
    return h->scope.failed ? h->scope.error : BG018_SCHEMA;
  exsqlite3_stmt *q = NULL;
  BG018_COUNT(&h->scope, sql);
  int rc = exsqlite3_prepare_v2(h->db, "UPDATE slot SET revision=revision+1, payload=?1 WHERE revision=?2", -1, &q, NULL);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_blob(q, 1, payload ? payload : "", (int)size, SQLITE_TRANSIENT);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_int64(q, 2, (sqlite3_int64)expected);
  if (rc == SQLITE_OK) rc = exsqlite3_step(q);
  int finish = exsqlite3_finalize(q);
  if (rc != SQLITE_DONE || finish != SQLITE_OK) return result(h, SQLITE_ERROR);
  if (!bg018_live(&h->scope)) return h->scope.error;
  return exsqlite3_changes(h->db) == 1 ? BG018_OK : BG018_CONFLICT;
}

Bg018Result bg018_read(Bg018Journal *h, uint64_t *revision, void *payload, size_t *length) {
  if (!revision || !payload || !length) return BG018_INVALID;
  if (!bg018_live(&h->scope)) return h->scope.error;
  exsqlite3_stmt *q = NULL;
  BG018_COUNT(&h->scope, sql);
  int ok = exsqlite3_prepare_v2(h->db, "SELECT revision,payload FROM slot", -1, &q, NULL) == SQLITE_OK &&
           exsqlite3_step(q) == SQLITE_ROW && exsqlite3_column_type(q, 0) == SQLITE_INTEGER &&
           exsqlite3_column_type(q, 1) == SQLITE_BLOB;
  if (ok) {
    sqlite3_int64 rev = exsqlite3_column_int64(q, 0);
    int n = exsqlite3_column_bytes(q, 1);
    const void *data = exsqlite3_column_blob(q, 1);
    ok = rev >= 0 && n >= 0 && (size_t)n <= *length && (unsigned)n <= BG018_PAYLOAD_MAX && (n == 0 || data);
    if (ok) {
      if (n) memcpy(payload, data, (size_t)n);
      *revision = (uint64_t)rev;
      *length = (size_t)n;
      ok = exsqlite3_step(q) == SQLITE_DONE;
    }
  }
  int finish = exsqlite3_finalize(q);
  if (!bg018_live(&h->scope)) return h->scope.error;
  return result(h, ok && finish == SQLITE_OK ? SQLITE_OK : SQLITE_ERROR);
}

Bg018Result bg018_close(Bg018Journal **ptr) {
  Bg018Journal *h = *ptr;
  if (!h) return BG018_OK;
  if (h->db && exsqlite3_close(h->db) != SQLITE_OK) return BG018_SQL;
  h->db = NULL;
  Bg018Result rc = BG018_OK;
  if (h->scope.lock_fd >= 0 && close(h->scope.lock_fd) != 0) rc = BG018_SQL;
  if (h->scope.root_fd >= 0 && close(h->scope.root_fd) != 0) rc = BG018_SQL;
  free((void *)h->scope.root_path);
  free(h);
  *ptr = NULL;
  return rc;
}

#ifdef BG018_HOST_TEST
Bg018Result bg018_test_open(const char *root, const Bg018Seal *seal, const char *id,
                           Bg018Hook hook, void *context, Bg018Observation *obs, Bg018Journal **out) {
  return open_inner(root, seal, id, schema, hook, context, obs, out);
}
void bg018_test_hook(Bg018Journal *h, Bg018Hook hook, void *context) {
  h->scope.hook = hook;
  h->scope.hook_context = context;
}
Bg018Result bg018_test_flush(Bg018Journal *h) {
  if (!bg018_live(&h->scope)) return h->scope.error;
  return result(h, exsqlite3_db_cacheflush(h->db));
}
Bg018Observation bg018_test_observation(Bg018Journal *h) { return h->scope.observation; }
int bg018_test_reopen_owner_denied(Bg018Journal *h) {
  sqlite3 *second = NULL;
  int rc = bg018_vfs_open(&h->scope, &second);
  if (second) { exsqlite3_close(second); return 0; }
  return rc == SQLITE_MISUSE;
}
#endif

// No product fault injection. The host runner alone compiles this separate wrapper variant.
#ifdef BG018_PROVISION_TEST
extern int bg018_provision_checkpoint(int phase);
#define PROVISION_STEP(phase) bg018_provision_checkpoint(phase)
#else
#define PROVISION_STEP(phase) 1
#endif

#define BG018_SEALING ".sealing"

// mkdirat changes the parent's link count; pin its identity, type, owner and mode instead.
static int same_directory(int parent, const char *name, const struct stat *st) {
  struct stat named;
  return fstatat(parent, name, &named, AT_SYMLINK_NOFOLLOW) == 0 && same_inode(st, &named) &&
         st->st_uid == named.st_uid && st->st_mode == named.st_mode;
}

static int create_private_directory(int base, const char *name, const char *path,
                                    const Bg018ProvisionCall *call, struct stat *st) {
  if (mkdirat(base, name, 0700) != 0) return -1;
  int fd = directory_at(base, name, st);
  if (fd < 0) return -1;
  if ((!call->exclude_new || (call->exclude_new(path) && call->is_excluded(path))) &&
      same_directory(base, name, st) && fsync(fd) == 0 && fsync(base) == 0) return fd;
  close(fd);
  return -1;
}

static int create_private_file(int parent, const char *name, const char *bytes, size_t length,
                               struct stat *st) {
  int fd = openat(parent, name, O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
  if (fd < 0) return 0;
  int ok = fstat(fd, st) == 0 && authority_file(st) && st->st_size == 0 &&
           (!length || write(fd, bytes, length) == (ssize_t)length) &&
           fsync(fd) == 0 && still_named(parent, name, st);
  return close(fd) == 0 && ok && fsync(parent) == 0;
}

static int new_installation_id(char id[37]) {
  unsigned char b[16];
  arc4random_buf(b, sizeof(b));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  return snprintf(id, 37, "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
                  b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
                  b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]) == 36;
}

static int empty_product(Bg018Journal *h, const char *id) {
  return product_schema_in_transaction(h, id) &&
         scalar(h, "SELECT count(*) FROM account", NULL, 0) && scalar(h, "SELECT count(*) FROM slot", NULL, 0);
}

static int initialize_product(Bg018Journal *h, const char *id) {
  if (bg018_begin(h) != BG018_OK) return 0;
  int ok = scalar(h, "PRAGMA application_id", NULL, 0) && scalar(h, "PRAGMA user_version", NULL, 0) &&
           scalar(h, "SELECT count(*) FROM sqlite_schema", NULL, 0) &&
           exec(h, installation_ddl) == BG018_OK && exec(h, account_ddl) == BG018_OK &&
           exec(h, slot_ddl) == BG018_OK &&
           exec(h, "PRAGMA application_id=1111968305; PRAGMA user_version=2") == BG018_OK;
  if (ok) {
    exsqlite3_stmt *stmt = NULL;
    int rc = exsqlite3_prepare_v2(h->db, "INSERT INTO installation(id) VALUES(?1)", -1, &stmt, NULL);
    if (rc == SQLITE_OK) rc = exsqlite3_bind_text(stmt, 1, id, -1, SQLITE_TRANSIENT);
    if (rc == SQLITE_OK) rc = exsqlite3_step(stmt);
    ok = exsqlite3_finalize(stmt) == SQLITE_OK && rc == SQLITE_DONE;
  }
  if (ok && empty_product(h, id))
    return bg018_commit(h) == BG018_OK && attested(h) && bg018_live(&h->scope) && clean_inventory(&h->scope);
  (void)bg018_rollback(h);
  return 0;
}

// Only provisioning can borrow the held installation lock to open this read guardian.
// Both one-shot scopes use the same private amalgamation's Unix inode lock bookkeeping.
static int open_guardian(Bg018Journal *writer, const char *id, Bg018Journal **out) {
  Bg018Journal *g = calloc(1, sizeof(*g));
  if (!g) return 0;
  *out = g; // The caller closes it on every exit, even if opening failed.
  const Bg018Scope *w = &writer->scope;
  Bg018Scope *s = &g->scope;
  s->root_fd = fcntl(w->root_fd, F_DUPFD_CLOEXEC, 3);
  s->lock_fd = fcntl(w->lock_fd, F_DUPFD_CLOEXEC, 3);
  s->root_path = strdup(w->root_path);
  s->root = w->root;
  s->main = w->main;
  s->lock = w->lock;
  // authorized remains zero: the VFS will not write, sync or create sidecars on this handle.
  return s->root_fd >= 0 && s->lock_fd >= 0 && s->root_path && bg018_live(s) && clean_inventory(s) &&
         bg018_vfs_init(s) == SQLITE_OK && bg018_vfs_open(s, &g->db) == SQLITE_OK &&
         attested(g) && configure_product_connection(g, id) && exec(g, "PRAGMA query_only=ON") == BG018_OK &&
         scalar(g, "PRAGMA query_only", NULL, 1) && exec(g, "BEGIN") == BG018_OK && empty_product(g, id) &&
         exsqlite3_txn_state(g->db, "main") == SQLITE_TXN_READ && attested(g) && bg018_live(s);
}

static int stage_ready(int authority, const ReadyInstallation *ready, struct stat *staged) {
  char text[192];
  int n = format_ready(ready, text, sizeof(text));
  if (n <= 0 || (size_t)n >= sizeof(text) ||
      !create_private_file(authority, BG018_SEALING, text, (size_t)n, staged)) return 0;
  return linkat(authority, BG018_SEALING, authority, "ready", 0) == 0 && PROVISION_STEP(3) &&
         fsync(authority) == 0 && PROVISION_STEP(4);
}

static Bg018StorageResult release_ready(int authority, const struct stat *staged) {
  struct stat proof;
  if (fstatat(authority, "ready", &proof, AT_SYMLINK_NOFOLLOW) != 0 || !same_inode(staged, &proof) ||
      proof.st_mode != staged->st_mode || proof.st_uid != staged->st_uid ||
      proof.st_nlink != 2 || !still_named(authority, BG018_SEALING, &proof) ||
      unlinkat(authority, BG018_SEALING, 0) != 0) return BG018_STORAGE_UNAVAILABLE;
  // If the final directory sync fails, ready itself is already durable. The blocker may
  // reappear after a crash. Report uncertainty, never retry or remove evidence on reopen.
  return fsync(authority) == 0 ? BG018_STORAGE_OK : BG018_STORAGE_UNCERTAIN;
}

Bg018StorageResult bg018_provision(const char *base, const Bg018ProvisionCall *call) {
  if (!call || !call->consume_new || (!!call->is_excluded != !!call->exclude_new) ||
      !call->consume_new(call->context)) return BG018_STORAGE_INVALID;
  ReadyInstallation ready = {0};
  Bg018StorageResult previous = inspect_installation(base, call->is_excluded, &ready);
  if (previous != BG018_STORAGE_UNUSED)
    return previous == BG018_STORAGE_OK ? BG018_STORAGE_CONFLICT : BG018_STORAGE_UNAVAILABLE;
  char markers[PATH_MAX];
  int n = snprintf(markers, sizeof(markers), "%s/" AUTHORITY, base);
  if (n <= 0 || (size_t)n >= sizeof(markers)) return BG018_STORAGE_UNAVAILABLE;
  Bg018StorageResult result = BG018_STORAGE_UNAVAILABLE;
  int parent = open(base, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC), mark = -1, journal = -1;
  if (parent < 0) return result;
  struct stat parent_st, mark_st, journal_st, issued_st, lock_st, main_st;
  Bg018Journal *h = NULL, *guardian = NULL;
  int closed;
  if (!authority_base(parent, call->is_excluded, &parent_st) || !same_directory(AT_FDCWD, base, &parent_st) ||
      !missing_at(parent, AUTHORITY) || !missing_at(parent, JOURNAL) || !new_installation_id(ready.id)) goto done;
  mark = create_private_directory(parent, AUTHORITY, markers, call, &mark_st);
  if (mark < 0 || !create_private_file(mark, "issued", ready.id, 36, &issued_st) ||
      !PROVISION_STEP(0) || !same_directory(AT_FDCWD, base, &parent_st) ||
      !same_directory(parent, AUTHORITY, &mark_st) || !missing_at(parent, JOURNAL)) goto done;
  journal = create_private_directory(parent, JOURNAL, ready.journal, call, &journal_st);
  if (journal < 0 || !create_private_file(journal, BG018_INSTALL_LOCK, NULL, 0, &lock_st) ||
      !create_private_file(journal, BG018_MAIN, NULL, 0, &main_st) || !PROVISION_STEP(1) ||
      !authority_folder(journal, &journal_st) || !same_directory(parent, JOURNAL, &journal_st) ||
      !same_directory(AT_FDCWD, base, &parent_st) || !same_directory(parent, AUTHORITY, &mark_st) ||
      !still_named(mark, "issued", &issued_st)) goto done;
  ready.seal = (Bg018Seal){bg018_proof(&journal_st), bg018_proof(&main_st), bg018_proof(&lock_st)};
  if (open_inner(ready.journal, &ready.seal, ready.id, configure_product_connection,
#ifdef BG018_HOST_TEST
                 NULL, NULL, NULL,
#endif
                 &h) != BG018_OK || !initialize_product(h, ready.id) || !PROVISION_STEP(5)) goto done;
  // Hold a real SQLite writer lock from revalidation through the durable seal. The flock
  // only fences cooperating callers. Readers still reject the extra .sealing entry.
  if (bg018_begin(h) != BG018_OK || exsqlite3_txn_state(h->db, "main") != SQLITE_TXN_WRITE ||
      !empty_product(h, ready.id) || !attested(h) ||
      (call->is_excluded && (!call->is_excluded(markers) || !call->is_excluded(ready.journal))) ||
      !bg018_live(&h->scope) || !clean_inventory(&h->scope) ||
      !same_directory(AT_FDCWD, base, &parent_st) || !same_directory(parent, AUTHORITY, &mark_st) ||
      !same_directory(parent, JOURNAL, &journal_st) || !still_named(mark, "issued", &issued_st) ||
      inventory_at(mark, "issued", "ready") != 1) goto done;
  char issued[37];
  if (!read_marker_at(mark, "issued", issued, sizeof(issued)) || strcmp(issued, ready.id) || fsync(parent) != 0) goto done;
  struct stat staged;
  if (!PROVISION_STEP(6) || !open_guardian(h, ready.id, &guardian) ||
      !stage_ready(mark, &ready, &staged) || exsqlite3_txn_state(h->db, "main") != SQLITE_TXN_WRITE ||
      !attested(h) || !bg018_live(&h->scope) || exsqlite3_close(h->db) != SQLITE_OK) goto done;
  h->db = NULL;
#ifdef BG018_PROVISION_TEST
  if (!PROVISION_STEP(7)) (void)bg018_rollback(guardian);
#endif
  // The initializer's FULL/fullfsync COMMIT already synced main. Never open/close a raw
  // main FD here: that could release process locks outside SQLite's inode bookkeeping.
  if (!PROVISION_STEP(2) || exsqlite3_txn_state(guardian->db, "main") != SQLITE_TXN_READ ||
      !attested(guardian) || !bg018_live(&guardian->scope) || !empty_product(guardian, ready.id) || fsync(journal) != 0 ||
      (call->is_excluded && (!call->is_excluded(markers) || !call->is_excluded(ready.journal))) ||
      !bg018_live(&h->scope) || !clean_inventory(&h->scope) ||
      !same_directory(AT_FDCWD, base, &parent_st) || !same_directory(parent, AUTHORITY, &mark_st) ||
      !same_directory(parent, JOURNAL, &journal_st) || !still_named(mark, "issued", &issued_st) ||
      !read_marker_at(mark, "issued", issued, sizeof(issued)) || strcmp(issued, ready.id)) goto done;
  result = release_ready(mark, &staged);

done:
  closed = bg018_close(&guardian) == BG018_OK;
  if (bg018_close(&h) != BG018_OK) closed = 0;
  if (journal >= 0 && close(journal) != 0) closed = 0;
  if (mark >= 0 && close(mark) != 0) closed = 0;
  if (close(parent) != 0) closed = 0;
  return !closed && result == BG018_STORAGE_OK ? BG018_STORAGE_UNCERTAIN : result;
}

#undef PROVISION_STEP

// Inspection-only subset of the vetted bg018-journal-authority-temp marker protocol.
// This backend is shared by Swift and Kotlin so the on-disk decisions cannot drift.
#include <inttypes.h>
#include <stdio.h>

#define AUTHORITY "BG018ProductAuthority"
#define JOURNAL "BG018ProductSQLite"

typedef struct {
  char journal[PATH_MAX], id[37];
  Bg018Seal seal;
} ReadyInstallation;

static int authority_folder(int fd, struct stat *st) {
  return fstat(fd, st) == 0 && S_ISDIR(st->st_mode) && st->st_uid == geteuid() &&
         (st->st_mode & 0777) == S_IRWXU;
}

static int authority_file(const struct stat *st) {
  return bg018_private_file(st) && (st->st_mode & S_IRUSR);
}

static int still_named(int parent, const char *name, const struct stat *st) {
  struct stat named;
  return fstatat(parent, name, &named, AT_SYMLINK_NOFOLLOW) == 0 && same_inode(st, &named) &&
         st->st_mode == named.st_mode && st->st_uid == named.st_uid && st->st_nlink == named.st_nlink;
}

// A dangling symlink or an inaccessible entry is not absence.
static int missing_at(int parent, const char *name) {
  struct stat ignored;
  return fstatat(parent, name, &ignored, AT_SYMLINK_NOFOLLOW) < 0 && errno == ENOENT;
}

static int directory_at(int root, const char *name, struct stat *st) {
  int fd = openat(root, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return -1;
  if (authority_folder(fd, st) && still_named(root, name, st)) return fd;
  close(fd);
  return -1;
}

// Only these two names are allowed in either directory. Returns their presence bits.
static int inventory_at(int fd, const char *one, const char *two) {
  int copy = openat(fd, ".", O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
  if (copy < 0) return -1;
  DIR *d = fdopendir(copy);
  if (!d) { close(copy); return -1; }
  int bits = 0;
  for (;;) {
    errno = 0;
    struct dirent *entry = readdir(d);
    if (!entry) { if (errno) bits = -1; break; }
    const char *name = entry->d_name;
    if (!strcmp(name, ".") || !strcmp(name, "..")) continue;
    if (!strcmp(name, one)) bits |= 1;
    else if (!strcmp(name, two)) bits |= 2;
    else { bits = -1; break; }
  }
  return closedir(d) == 0 ? bits : -1;
}

static int read_marker_at(int fd, const char *name, char *bytes, size_t capacity) {
  int file = openat(fd, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC);
  if (file < 0) return 0;
  struct stat st;
  int ok = fstat(file, &st) == 0 && authority_file(&st) && st.st_size > 0 &&
           (uintmax_t)st.st_size < capacity;
  if (ok) {
    ssize_t n = read(file, bytes, capacity);
    ok = n == st.st_size && memchr(bytes, 0, (size_t)n) == NULL && fsync(file) == 0 &&
         still_named(fd, name, &st);
    if (ok) bytes[n] = '\0';
  }
  return close(file) == 0 && ok;
}

static int valid_installation_id(const char *id) {
  if (strlen(id) != 36) return 0;
  for (size_t i = 0; i < 36; ++i) {
    char c = id[i];
    if (i == 8 || i == 13 || i == 18 || i == 23) { if (c != '-') return 0; }
    else if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return 0;
  }
  return 1;
}

static int format_ready(const ReadyInstallation *ready, char *out, size_t capacity) {
  const Bg018Seal *s = &ready->seal;
  return snprintf(out, capacity, "%s\n%" PRIu64 ":%" PRIu64 "\n%" PRIu64 ":%" PRIu64
                   "\n%" PRIu64 ":%" PRIu64, ready->id, s->root.dev, s->root.ino,
                   s->main.dev, s->main.ino, s->lock.dev, s->lock.ino);
}

static int authority_base(int fd, Bg018CheckExclusion excluded, struct stat *st) {
  return fstat(fd, st) == 0 && S_ISDIR(st->st_mode) && st->st_uid == geteuid() &&
         (st->st_mode & S_IRWXU) == S_IRWXU && !(st->st_mode & 0002) &&
         (!(st->st_mode & 0020) || (!excluded && st->st_gid == geteuid()));
}

static Bg018StorageResult inspect_installation(const char *base, Bg018CheckExclusion excluded,
                                                ReadyInstallation *ready) {
  char canonical[PATH_MAX], markers[PATH_MAX];
  if (!base || !realpath(base, canonical) || strcmp(base, canonical)) return BG018_STORAGE_UNAVAILABLE;
  int marker_len = snprintf(markers, sizeof(markers), "%s/" AUTHORITY, base);
  int journal_len = snprintf(ready->journal, sizeof(ready->journal), "%s/" JOURNAL, base);
  if (marker_len < 0 || (size_t)marker_len >= sizeof(markers) || journal_len < 0 ||
      (size_t)journal_len >= sizeof(ready->journal)) return BG018_STORAGE_UNAVAILABLE;
  int root = open(base, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC), mark = -1, db = -1;
  if (root < 0) return BG018_STORAGE_UNAVAILABLE;
  struct stat root_st, marker_st, db_st, main_st, lock_st;
  Bg018StorageResult outcome = BG018_STORAGE_UNAVAILABLE;
  if (!authority_base(root, excluded, &root_st)) {
    close(root);
    return outcome;
  }
  int no_mark = missing_at(root, AUTHORITY), no_db = missing_at(root, JOURNAL);
  if (no_mark && no_db) { outcome = BG018_STORAGE_UNUSED; goto done; }
  mark = directory_at(root, AUTHORITY, &marker_st);
  if (mark < 0 || (excluded && !excluded(markers))) goto done;
  int marks = inventory_at(mark, "issued", "ready");
  if ((marks != 1 && marks != 3) || !read_marker_at(mark, "issued", ready->id, sizeof(ready->id)) ||
      !valid_installation_id(ready->id)) goto done;
  if (!no_db) {
    db = directory_at(root, JOURNAL, &db_st);
    if (db < 0 || (excluded && !excluded(ready->journal))) goto done;
    int files = inventory_at(db, BG018_MAIN, BG018_INSTALL_LOCK);
    if (files < 0) goto done;
    if ((files & 1) && (fstatat(db, BG018_MAIN, &main_st, AT_SYMLINK_NOFOLLOW) ||
                        !authority_file(&main_st))) goto done;
    if ((files & 2) && (fstatat(db, BG018_INSTALL_LOCK, &lock_st, AT_SYMLINK_NOFOLLOW) ||
                        !authority_file(&lock_st))) goto done;
    if (marks == 3 && files != 3) goto done;
  }
  if (marks == 1) { outcome = BG018_STORAGE_ISSUED; goto done; }
  if (db < 0) goto done;
  char actual[192], expected[192];
  ready->seal = (Bg018Seal){bg018_proof(&db_st), bg018_proof(&main_st), bg018_proof(&lock_st)};
  int n = format_ready(ready, expected, sizeof(expected));
  if (n < 0 || (size_t)n >= sizeof(expected) || !read_marker_at(mark, "ready", actual, sizeof(actual)) ||
      strcmp(actual, expected) || fsync(mark) || fsync(db) || fsync(root)) goto done;
  outcome = BG018_STORAGE_OK;

done:
  if (!still_named(AT_FDCWD, base, &root_st) ||
      (mark >= 0 && !still_named(root, AUTHORITY, &marker_st)) ||
      (db >= 0 && !still_named(root, JOURNAL, &db_st))) outcome = BG018_STORAGE_UNAVAILABLE;
  if (db >= 0 && close(db)) outcome = BG018_STORAGE_UNAVAILABLE;
  if (mark >= 0 && close(mark)) outcome = BG018_STORAGE_UNAVAILABLE;
  return close(root) == 0 ? outcome : BG018_STORAGE_UNAVAILABLE;
}

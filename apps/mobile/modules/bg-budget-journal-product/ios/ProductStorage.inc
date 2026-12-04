#include "ProductStorage.h"
#include "ProductAuthority.inc"

#define SAFE_INT 9007199254740991ULL

static const char installation_ddl[] =
  "CREATE TABLE installation (id TEXT PRIMARY KEY NOT NULL) STRICT";
static const char account_ddl[] =
  "CREATE TABLE account (\n"
  "            uid TEXT PRIMARY KEY NOT NULL, epoch INTEGER NOT NULL CHECK (epoch > 0),\n"
  "            state TEXT NOT NULL CHECK (state IN ('active', 'pending', 'purged', 'blocked'))\n"
  "          ) STRICT";
static const char slot_ddl[] =
  "CREATE TABLE slot (\n"
  "            uid TEXT NOT NULL REFERENCES account(uid), draft_key TEXT NOT NULL CHECK (draft_key = 'budget'),\n"
  "            revision INTEGER NOT NULL CHECK (revision > 0), editable TEXT,\n"
  "            prepared TEXT, prepared_revision INTEGER,\n"
  "            CHECK ((prepared IS NULL) = (prepared_revision IS NULL)),\n"
  "            CHECK (prepared_revision BETWEEN 1 AND revision),\n"
  "            PRIMARY KEY (uid, draft_key)\n"
  "          ) STRICT";

static int configure_product_connection(Bg018Journal *h, const char *id) {
  (void)id;
  return exsqlite3_db_readonly(h->db, "main") == 0 &&
         exsqlite3_db_config(h->db, SQLITE_DBCONFIG_DEFENSIVE, 1, NULL) == SQLITE_OK &&
         exsqlite3_db_config(h->db, SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0, NULL) == SQLITE_OK &&
         exsqlite3_db_config(h->db, SQLITE_DBCONFIG_ENABLE_TRIGGER, 0, NULL) == SQLITE_OK &&
         exec(h, "PRAGMA synchronous=FULL; PRAGMA fullfsync=ON; PRAGMA secure_delete=ON") == BG018_OK &&
         scalar(h, "PRAGMA synchronous", NULL, 2) && scalar(h, "PRAGMA fullfsync", NULL, 1) &&
         scalar(h, "PRAGMA secure_delete", NULL, 1);
}

static int product_schema_in_transaction(Bg018Journal *h, const char *id) {
  return !exsqlite3_get_autocommit(h->db) && triggers_off(h) &&
         scalar(h, "PRAGMA application_id", NULL, 0x42474a31) &&
         scalar(h, "PRAGMA user_version", NULL, 2) &&
         scalar(h, "PRAGMA encoding", "UTF-8", 0) &&
         scalar(h, "SELECT count(*) FROM sqlite_schema", NULL, 6) &&
         scalar(h, "SELECT sql FROM sqlite_schema WHERE name='installation' AND tbl_name='installation' AND type='table' AND rootpage>0",
                installation_ddl, 0) &&
         scalar(h, "SELECT sql FROM sqlite_schema WHERE name='account' AND tbl_name='account' AND type='table' AND rootpage>0",
                account_ddl, 0) &&
         scalar(h, "SELECT sql FROM sqlite_schema WHERE name='slot' AND tbl_name='slot' AND type='table' AND rootpage>0",
                slot_ddl, 0) &&
         scalar(h, "SELECT count(*) FROM sqlite_schema WHERE type='index' AND sql IS NULL AND rootpage>0 "
                   "AND ((name='sqlite_autoindex_installation_1' AND tbl_name='installation') "
                   "OR (name='sqlite_autoindex_account_1' AND tbl_name='account') "
                   "OR (name='sqlite_autoindex_slot_1' AND tbl_name='slot'))", NULL, 3) &&
         scalar(h, "SELECT id FROM installation", id, 0) &&
         scalar(h, "PRAGMA quick_check(1)", "ok", 0) &&
         scalar(h, "SELECT NOT EXISTS(SELECT 1 FROM pragma_foreign_key_check)", NULL, 1);
}

// Reject truncated, overlong and surrogate code points even if SQLite JSON accepts them.
static int valid_utf8(const char *text, size_t n) {
  const unsigned char *p = (const unsigned char *)text;
  for (size_t i = 0; i < n; ) {
    unsigned char first = p[i++];
    if (first < 0x80) continue;
    int tail = first >= 0xc2 && first <= 0xdf ? 1 : first >= 0xe0 && first <= 0xef ? 2 :
               first >= 0xf0 && first <= 0xf4 ? 3 : 0;
    if (!tail || (size_t)tail > n - i ||
        (first == 0xe0 && p[i] < 0xa0) || (first == 0xed && p[i] >= 0xa0) ||
        (first == 0xf0 && p[i] < 0x90) || (first == 0xf4 && p[i] >= 0x90)) return 0;
    while (tail--) if ((p[i++] & 0xc0) != 0x80) return 0;
  }
  return 1;
}

static int valid_identifier(const char *uid) {
  if (!uid) return 0;
  size_t n = strnlen(uid, 1501);
  if (!n || n > 1500 || uid[0] == ' ' || uid[n-1] == ' ' || !strcmp(uid, ".") ||
      !strcmp(uid, "..") ||
      (n >= 4 && !memcmp(uid, "__", 2) && !memcmp(uid+n-2, "__", 2))) return 0;
  for (size_t i = 0; i < n; ++i) {
    unsigned char c = (unsigned char)uid[i];
    if (c < 32 || c == 127 || c == '/') return 0;
  }
  return valid_utf8(uid, n);
}

static int valid_uid(const char *uid) { return valid_identifier(uid) && strcmp(uid, "null"); }

static int read_number(exsqlite3_stmt *stmt, int col, uint64_t *out) {
  if (exsqlite3_column_type(stmt, col) != SQLITE_INTEGER) return 0;
  sqlite3_int64 n = exsqlite3_column_int64(stmt, col);
  if (n <= 0 || (uint64_t)n > SAFE_INT) return 0;
  *out = (uint64_t)n;
  return 1;
}

static Bg018StorageResult read_account(Bg018Journal *h, const char *uid, Bg018StorageOutput *out) {
  exsqlite3_stmt *q = NULL;
  Bg018StorageResult rc = BG018_STORAGE_UNAVAILABLE;
  if (exsqlite3_prepare_v2(h->db, "SELECT epoch,state FROM account WHERE uid=?1", -1, &q, NULL) == SQLITE_OK &&
      exsqlite3_bind_text(q, 1, uid, -1, SQLITE_TRANSIENT) == SQLITE_OK) {
    int step = exsqlite3_step(q);
    if (step == SQLITE_DONE) rc = BG018_STORAGE_MISSING;
    if (step == SQLITE_ROW && read_number(q, 0, &out->epoch) && exsqlite3_column_type(q, 1) == SQLITE_TEXT) {
      const unsigned char *state = exsqlite3_column_text(q, 1);
      int n = exsqlite3_column_bytes(q, 1);
      if (state && n == 6 && !memcmp(state, "active", 6)) out->state = BG018_ACTIVE;
      if (state && n == 7 && !memcmp(state, "pending", 7)) out->state = BG018_PENDING;
      if (state && n == 6 && !memcmp(state, "purged", 6)) out->state = BG018_PURGED;
      if (state && n == 7 && !memcmp(state, "blocked", 7)) out->state = BG018_BLOCKED;
      if (out->state && exsqlite3_step(q) == SQLITE_DONE) rc = BG018_STORAGE_OK;
    }
  }
  return exsqlite3_finalize(q) == SQLITE_OK ? rc : BG018_STORAGE_UNAVAILABLE;
}

// Storage boundary only: ordinary draft envelope and byte bound. Domain/document validation
// remains with app-core before a future caller may use this data. No attempt is sent here.
static int editable_envelope(Bg018Journal *h, const char *value, int bytes) {
  if (!valid_utf8(value, (size_t)bytes)) return 0;
  static const char sql[] =
    "SELECT CASE WHEN json_valid(?1) THEN json_type(?1)='object' "
    "AND (SELECT count(DISTINCT key)=6 AND count(*)=6 FROM json_each(?1) "
    "WHERE (key IN ('id','createdAt','updatedAt') AND type='text' AND value='') "
    "OR (key IN ('revision','number') AND type='integer' AND value=0) "
    "OR (key='document' AND type='object')) AND (SELECT count(*)=6 FROM json_each(?1)) ELSE 0 END";
  exsqlite3_stmt *q = NULL;
  int ok = exsqlite3_prepare_v2(h->db, sql, -1, &q, NULL) == SQLITE_OK &&
           exsqlite3_bind_text(q, 1, value, bytes, SQLITE_TRANSIENT) == SQLITE_OK &&
           exsqlite3_step(q) == SQLITE_ROW && exsqlite3_column_int(q, 0) == 1 &&
           exsqlite3_step(q) == SQLITE_DONE;
  return exsqlite3_finalize(q) == SQLITE_OK && ok;
}

static Bg018StorageResult read_slot(Bg018Journal *h, const Bg018StorageCall *call, Bg018StorageOutput *out) {
  exsqlite3_stmt *q = NULL;
  Bg018StorageResult rc = BG018_STORAGE_UNAVAILABLE;
  if (exsqlite3_prepare_v2(h->db,
      "SELECT revision,editable,prepared,prepared_revision FROM slot WHERE uid=?1 AND draft_key='budget'",
      -1, &q, NULL) != SQLITE_OK || exsqlite3_bind_text(q, 1, call->uid, -1, SQLITE_TRANSIENT) != SQLITE_OK)
    goto done;
  int step = exsqlite3_step(q);
  if (step == SQLITE_DONE) { rc = BG018_STORAGE_MISSING; goto done; }
  if (step != SQLITE_ROW || !read_number(q, 0, &out->revision)) goto done;
  int prepared_type = exsqlite3_column_type(q, 2);
  if (prepared_type != SQLITE_NULL) {
    if (prepared_type != SQLITE_TEXT || !read_number(q, 3, &out->prepared_generation) ||
        out->prepared_generation > out->revision || exsqlite3_column_bytes(q, 2) <= 0) goto done;
    out->has_prepared = 1;
  } else if (exsqlite3_column_type(q, 3) != SQLITE_NULL) goto done;
  if (exsqlite3_column_type(q, 1) != SQLITE_NULL) {
    if (exsqlite3_column_type(q, 1) != SQLITE_TEXT) goto done;
    const char *editable = (const char *)exsqlite3_column_text(q, 1);
    int n = exsqlite3_column_bytes(q, 1);
    if (!editable || n <= 0 || n > BG018_STORAGE_EDITABLE_MAX || memchr(editable, 0, (size_t)n) ||
        !editable_envelope(h, editable, n)) goto done;
    out->has_editable = 1;
    out->editable_size = (size_t)n;
    if (call->operation == BG018_READ_SLOT) {
      if ((size_t)n >= call->capacity) goto done;
      memcpy(call->output, editable, (size_t)n + 1);
    }
  }
  if (exsqlite3_step(q) == SQLITE_DONE) rc = BG018_STORAGE_OK;
done:
  return exsqlite3_finalize(q) == SQLITE_OK ? rc : BG018_STORAGE_UNAVAILABLE;
}

static Bg018StorageResult cas_editable(Bg018Journal *h, const Bg018StorageCall *call, Bg018StorageOutput *out) {
  if (out->has_prepared) return BG018_STORAGE_OCCUPIED;
  if (out->revision != call->expected_revision) return BG018_STORAGE_CONFLICT;
  if (call->editable && !editable_envelope(h, call->editable, (int)strlen(call->editable))) return BG018_STORAGE_INVALID;
  exsqlite3_stmt *q = NULL;
  int rc = exsqlite3_prepare_v2(h->db, "UPDATE slot SET revision=revision+1, editable=?1 "
      "WHERE uid=?2 AND draft_key='budget' AND revision=?3 AND prepared IS NULL "
      "AND EXISTS(SELECT 1 FROM account WHERE uid=?2 AND epoch=?4 AND state='active')", -1, &q, NULL);
  if (rc == SQLITE_OK) rc = call->editable ? exsqlite3_bind_text(q, 1, call->editable, -1, SQLITE_TRANSIENT) : exsqlite3_bind_null(q, 1);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_text(q, 2, call->uid, -1, SQLITE_TRANSIENT);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_int64(q, 3, (sqlite3_int64)call->expected_revision);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_int64(q, 4, (sqlite3_int64)call->epoch);
  if (rc == SQLITE_OK) rc = exsqlite3_step(q);
  int finish = exsqlite3_finalize(q);
  if (rc != SQLITE_DONE || finish != SQLITE_OK || !bg018_live(&h->scope)) return BG018_STORAGE_UNAVAILABLE;
  if (exsqlite3_changes(h->db) != 1) return BG018_STORAGE_CONFLICT;
  ++out->revision;
  return BG018_STORAGE_OK;
}

#include "ProductDispatch.inc"
#include "ProductPurge.inc"

static int seal_equal(const ReadyInstallation *a, const ReadyInstallation *b) {
  return !strcmp(a->id, b->id) && !strcmp(a->journal, b->journal) &&
         !memcmp(&a->seal, &b->seal, sizeof(a->seal));
}

static Bg018StorageResult storage_inner(const char *base, Bg018CheckExclusion excluded,
    const Bg018StorageCall *call, Bg018StorageOutput *out, const ReadyInstallation *expected_installation,
    D3Phase phase, Bg018AccountState disposition) {
  if (!call || !out) return BG018_STORAGE_INVALID;
  *out = (Bg018StorageOutput){0};
  int prepare = call->operation == BG018_PREPARE_DISPATCH;
  int back = call->operation == BG018_READ_BACK;
  int confirm = call->operation == BG018_MARK_CONFIRMED;
  int edit = call->operation == BG018_CAS_EDITABLE;
  int capture = call->operation == BG018_CAPTURE_EXIT;
  int purge = call->operation == BG018_PURGE_EXIT;
  int slot_write = edit || prepare || confirm;
  int write = slot_write || (purge && phase != D3_PROVE);
  int slot = slot_write || back || call->operation == BG018_READ_SLOT;
  int inspect = call->operation == BG018_INSPECT;
  if ((!inspect && !slot && !capture && !purge && call->operation != BG018_READ_ACCOUNT) ||
      (!inspect && !valid_uid(call->uid)) || ((slot || capture || purge) && (!call->epoch || call->epoch > SAFE_INT)) ||
      ((call->operation == BG018_READ_SLOT || back || prepare) && (!call->output || !call->capacity)) ||
      ((slot_write || back) && (!call->expected_revision || call->expected_revision > SAFE_INT ||
                               (slot_write && call->expected_revision == SAFE_INT))) ||
      ((capture || purge) && call->expected_revision > SAFE_INT) ||
      (edit && call->editable && strnlen(call->editable, BG018_STORAGE_EDITABLE_MAX + 1) > BG018_STORAGE_EDITABLE_MAX) ||
      ((prepare || confirm) && !call->attempt) ||
      ((prepare || confirm || back) && call->attempt &&
       strnlen(call->attempt, BG018_STORAGE_ATTEMPT_MAX + 1) > BG018_STORAGE_ATTEMPT_MAX) ||
      (confirm && (!call->prepared_generation || call->prepared_generation > call->expected_revision ||
                   (call->discard != 0 && call->discard != 1))) ||
      ((confirm || purge) && (!call->installation_id || !valid_installation_id(call->installation_id))))
    return BG018_STORAGE_INVALID;
  ReadyInstallation ready = {0}, seen = {0};
  Bg018StorageResult rc = inspect_installation(base, excluded, &ready);
  if (rc != BG018_STORAGE_OK) return rc;
  if ((expected_installation && !seal_equal(&ready, expected_installation)) ||
      ((confirm || purge) && strcmp(call->installation_id, ready.id))) return BG018_STORAGE_STALE;
  Bg018Journal *h = NULL;
  if (open_inner(ready.journal, &ready.seal, ready.id, configure_product_connection,
#ifdef BG018_HOST_TEST
                 NULL, NULL, NULL,
#endif
                 &h) != BG018_OK) return BG018_STORAGE_UNAVAILABLE;
  rc = BG018_STORAGE_UNAVAILABLE;
  int committed = 0;
  if (inspect_installation(base, excluded, &seen) != BG018_STORAGE_OK || !seal_equal(&ready, &seen)) goto done;
  if (exec(h, write ? "BEGIN IMMEDIATE" : "BEGIN") != BG018_OK) goto done;
  // An attested inode can still change in place. Validate the schema and installation ID
  // in the same SQLite snapshot as the typed operation, not during connection setup.
  if (product_schema_in_transaction(h, ready.id)) {
    rc = inspect ? BG018_STORAGE_OK : read_account(h, call->uid, out);
    if ((capture || purge) && rc == BG018_STORAGE_MISSING) rc = BG018_STORAGE_STALE;
    if (slot && (rc == BG018_STORAGE_MISSING ||
        (rc == BG018_STORAGE_OK && (out->state != BG018_ACTIVE || out->epoch != call->epoch)))) rc = BG018_STORAGE_STALE;
    if (slot && rc == BG018_STORAGE_OK) rc = read_slot(h, call, out);
    if ((prepare || confirm || back) && rc == BG018_STORAGE_OK && out->revision != call->expected_revision)
      rc = BG018_STORAGE_CONFLICT;
    if (rc == BG018_STORAGE_OK) {
      if (edit) rc = cas_editable(h, call, out);
      else if (prepare || confirm) rc = change_dispatch(h, call, out);
      else if (back) rc = read_back(h, call, out);
      else if (capture || purge) rc = d3_step(h, call, out, phase, disposition);
    }
  }
  if (rc == BG018_STORAGE_OK) {
    if (bg018_commit(h) != BG018_OK) rc = write ? BG018_STORAGE_UNCERTAIN : BG018_STORAGE_UNAVAILABLE;
    else committed = write;
  } else if (bg018_rollback(h) != BG018_OK) rc = BG018_STORAGE_UNAVAILABLE;
  // The installation may have changed during the operation, including after a durable commit.
  if (!attested(h) || !bg018_live(&h->scope) ||
      inspect_installation(base, excluded, &seen) != BG018_STORAGE_OK || !seal_equal(&ready, &seen))
    rc = committed || rc == BG018_STORAGE_UNCERTAIN ? BG018_STORAGE_UNCERTAIN : BG018_STORAGE_UNAVAILABLE;
done:
  if (bg018_close(&h) != BG018_OK)
    rc = committed || rc == BG018_STORAGE_UNCERTAIN ? BG018_STORAGE_UNCERTAIN : BG018_STORAGE_UNAVAILABLE;
  if (rc == BG018_STORAGE_OK && prepare) {
    // A successful write is not a receipt. Reopen without CREATE on the same attested seal,
    // recheck the active account and generation, and compare the exact submitted bytes.
    Bg018StorageCall verify = *call;
    verify.operation = BG018_READ_BACK;
    verify.expected_revision = verify.prepared_generation = out->revision;
    if (storage_inner(base, excluded, &verify, out, &ready, D3_FENCE, 0) != BG018_STORAGE_OK)
      rc = BG018_STORAGE_UNCERTAIN;
  }
  if (rc == BG018_STORAGE_OK && purge && phase != D3_PROVE) {
    D3Phase next = phase == D3_FENCE ? D3_ERASE : D3_PROVE;
    Bg018AccountState next_disposition = out->state;
    // Neither internal phase is exported or retried. Once the fence commits, failure to
    // erase or attest the exact terminal outcome must not masquerade as an empty result.
    if (!D3_CHECKPOINT(phase == D3_FENCE ? 0 : 2) ||
        storage_inner(base, excluded, call, out, &ready, next, next_disposition) != BG018_STORAGE_OK)
      rc = BG018_STORAGE_UNCERTAIN;
  }
  if (rc == BG018_STORAGE_OK && (back || capture)) memcpy(out->installation_id, ready.id, sizeof(ready.id));
  if (rc != BG018_STORAGE_OK) {
    if (call->operation == BG018_READ_SLOT && out->editable_size < call->capacity && out->editable_size)
      memset(call->output, 0, out->editable_size + 1);
    if ((back || prepare) && out->attempt_size < call->capacity && out->attempt_size)
      memset(call->output, 0, out->attempt_size + 1);
    *out = (Bg018StorageOutput){0};
  }
  return rc;
}

Bg018StorageResult bg018_storage(const char *base, Bg018CheckExclusion excluded,
                                 const Bg018StorageCall *call, Bg018StorageOutput *out) {
  return storage_inner(base, excluded, call, out, NULL, D3_FENCE, 0);
}

#undef D3_CHECKPOINT
#include "ProductProvision.inc"
#include "ProductAdmission.inc"

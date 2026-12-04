// No provision, migration, backend dispatch or recovery path is reachable from admission.
#ifdef BG018_ADMISSION_TEST
extern int bg018_admission_before_receipt(void);
#define ADMISSION_RECEIPT() bg018_admission_before_receipt()
#else
#define ADMISSION_RECEIPT() 1
#endif

static int admission_expectation(Bg018ExpectedAccount expected) {
  switch (expected.state) {
    case BG018_EXPECT_ABSENT: return !expected.epoch && !expected.generation;
    case BG018_EXPECT_ACTIVE_EMPTY:
      return expected.epoch && expected.epoch <= SAFE_INT && expected.generation && expected.generation < SAFE_INT;
    case BG018_EXPECT_PURGED: return expected.epoch && expected.epoch < SAFE_INT && !expected.generation;
    default: return 0;
  }
}

static int admission_same_installation(const char *base, Bg018CheckExclusion excluded, const ReadyInstallation *ready) {
  ReadyInstallation seen = {0};
  return inspect_installation(base, excluded, &seen) == BG018_STORAGE_OK && seal_equal(ready, &seen);
}

static int admission_open(const ReadyInstallation *ready, Bg018Journal **h) {
  // open_inner uses the attested VFS and never passes SQLITE_OPEN_CREATE for main.
  return open_inner(ready->journal, &ready->seal, ready->id, configure_product_connection,
#ifdef BG018_HOST_TEST
                    NULL, NULL, NULL,
#endif
                    h) == BG018_OK;
}

static int admission_write(Bg018Journal *h, const char *sql, const char *uid, uint64_t epoch, const char *editable) {
  exsqlite3_stmt *q = NULL;
  int rc = exsqlite3_prepare_v2(h->db, sql, -1, &q, NULL);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_text(q, 1, uid, -1, SQLITE_TRANSIENT);
  if (rc == SQLITE_OK && epoch) rc = exsqlite3_bind_int64(q, 2, (sqlite3_int64)epoch);
  else if (rc == SQLITE_OK && editable) rc = exsqlite3_bind_text(q, 2, editable, -1, SQLITE_TRANSIENT);
  if (rc == SQLITE_OK) rc = exsqlite3_step(q);
  return exsqlite3_finalize(q) == SQLITE_OK && rc == SQLITE_DONE && exsqlite3_changes(h->db) == 1;
}

static Bg018StorageResult admit_in_transaction(Bg018Journal *h, const char *uid, Bg018ExpectedAccount expected,
    const char *editable, size_t length, Bg018AdmissionReceipt *receipt) {
  Bg018StorageOutput account = {0}, slot = {0};
  Bg018StorageResult state = read_account(h, uid, &account);
  if (state != BG018_STORAGE_OK && state != BG018_STORAGE_MISSING) return BG018_STORAGE_UNAVAILABLE;
  if (expected.state == BG018_EXPECT_ABSENT ? state != BG018_STORAGE_MISSING :
      state != BG018_STORAGE_OK || account.epoch != expected.epoch ||
      account.state != (expected.state == BG018_EXPECT_PURGED ? BG018_PURGED : BG018_ACTIVE)) return BG018_STORAGE_STALE;

  Bg018StorageCall call = {.operation = BG018_CAS_EDITABLE, .uid = uid, .epoch = expected.epoch,
                           .expected_revision = expected.generation, .editable = editable};
  Bg018StorageResult found = read_slot(h, &call, &slot);
  if (found != BG018_STORAGE_OK && found != BG018_STORAGE_MISSING) return BG018_STORAGE_UNAVAILABLE;
  if (found == BG018_STORAGE_OK && (slot.has_editable || slot.has_prepared)) return BG018_STORAGE_OCCUPIED;
  if (expected.state == BG018_EXPECT_ACTIVE_EMPTY) {
    if (found != BG018_STORAGE_OK || slot.revision != expected.generation) return BG018_STORAGE_STALE;
    Bg018StorageResult rc = cas_editable(h, &call, &slot);
    if (rc == BG018_STORAGE_OK) *receipt = (Bg018AdmissionReceipt){expected.epoch, slot.revision};
    return rc;
  }
  if (found != BG018_STORAGE_MISSING) return BG018_STORAGE_CONFLICT;
  if (!editable_envelope(h, editable, (int)length)) return BG018_STORAGE_INVALID;
  int changed = expected.state == BG018_EXPECT_ABSENT ?
    admission_write(h, "INSERT INTO account(uid,epoch,state) VALUES(?1,1,'active')", uid, 0, NULL) :
    admission_write(h, "UPDATE account SET epoch=epoch+1,state='active' WHERE uid=?1 AND epoch=?2 AND state='purged'",
                    uid, expected.epoch, NULL);
  if (!changed || !admission_write(h, "INSERT INTO slot(uid,draft_key,revision,editable) VALUES(?1,'budget',1,?2)",
                                  uid, 0, editable)) return BG018_STORAGE_UNAVAILABLE;
  *receipt = (Bg018AdmissionReceipt){expected.epoch + 1, 1};
  return BG018_STORAGE_OK;
}

static int admission_exact_receipt(Bg018Journal *h, const char *uid, const char *editable, Bg018AdmissionReceipt receipt) {
  static const char sql[] = "SELECT 1 FROM account JOIN slot USING(uid) WHERE uid=?1 AND epoch=?2 AND state='active' "
    "AND draft_key='budget' AND revision=?3 AND prepared IS NULL AND prepared_revision IS NULL "
    "AND CAST(editable AS BLOB)=CAST(?4 AS BLOB)";
  exsqlite3_stmt *q = NULL;
  int ok = exsqlite3_prepare_v2(h->db, sql, -1, &q, NULL) == SQLITE_OK &&
           exsqlite3_bind_text(q, 1, uid, -1, SQLITE_TRANSIENT) == SQLITE_OK &&
           exsqlite3_bind_int64(q, 2, (sqlite3_int64)receipt.epoch) == SQLITE_OK &&
           exsqlite3_bind_int64(q, 3, (sqlite3_int64)receipt.generation) == SQLITE_OK &&
           exsqlite3_bind_text(q, 4, editable, -1, SQLITE_TRANSIENT) == SQLITE_OK &&
           exsqlite3_step(q) == SQLITE_ROW && exsqlite3_step(q) == SQLITE_DONE;
  return exsqlite3_finalize(q) == SQLITE_OK && ok;
}

static int prove_admission(const char *base, Bg018CheckExclusion excluded, const ReadyInstallation *ready,
    const char *uid, const char *editable, Bg018AdmissionReceipt receipt) {
  Bg018Journal *h = NULL;
  if (!admission_same_installation(base, excluded, ready) || !admission_open(ready, &h)) return 0;
  h->scope.authorized = 0;
  int ok = exec(h, "PRAGMA query_only=ON; BEGIN") == BG018_OK && scalar(h, "PRAGMA query_only", NULL, 1) &&
           product_schema_in_transaction(h, ready->id) && admission_exact_receipt(h, uid, editable, receipt) &&
           exsqlite3_txn_state(h->db, "main") == SQLITE_TXN_READ && attested(h) && bg018_live(&h->scope) &&
           bg018_commit(h) == BG018_OK && attested(h) && admission_same_installation(base, excluded, ready) &&
           bg018_live(&h->scope);
  return bg018_close(&h) == BG018_OK && ok;
}

Bg018StorageResult bg018_admit_ordinary_budget(const char *base, Bg018CheckExclusion excluded,
    const Bg018AdmissionPermission *permission, const char *uid, Bg018ExpectedAccount expected,
    const char *initial_editable, Bg018AdmissionReceipt *out) {
  if (!out) return BG018_STORAGE_INVALID;
  *out = (Bg018AdmissionReceipt){0};
  if (!permission || !permission->consume || !valid_uid(uid) || !admission_expectation(expected) || !initial_editable)
    return BG018_STORAGE_INVALID;
  size_t n = strnlen(initial_editable, BG018_STORAGE_EDITABLE_MAX + 1);
  if (!n || n > BG018_STORAGE_EDITABLE_MAX || !valid_utf8(initial_editable, n)) return BG018_STORAGE_INVALID;

  ReadyInstallation ready = {0};
  Bg018StorageResult installation = inspect_installation(base, excluded, &ready);
  if (!permission->consume(permission->context, uid, expected)) return BG018_STORAGE_INVALID;
  Bg018Journal *h = NULL;
  Bg018StorageResult rc = BG018_STORAGE_UNAVAILABLE;
  Bg018AdmissionReceipt written = {0};
  if (installation != BG018_STORAGE_OK || !admission_same_installation(base, excluded, &ready) ||
      !admission_open(&ready, &h)) return rc;
  if (bg018_begin(h) == BG018_OK) {
    if (exsqlite3_txn_state(h->db, "main") == SQLITE_TXN_WRITE &&
        attested(h) && admission_same_installation(base, excluded, &ready) &&
        bg018_live(&h->scope) && product_schema_in_transaction(h, ready.id))
      rc = admit_in_transaction(h, uid, expected, initial_editable, n, &written);
    if (rc == BG018_STORAGE_OK && (!attested(h) || !bg018_live(&h->scope))) rc = BG018_STORAGE_UNAVAILABLE;
    if (rc == BG018_STORAGE_OK) {
      if (bg018_commit(h) != BG018_OK || !attested(h) || !bg018_live(&h->scope)) rc = BG018_STORAGE_UNCERTAIN;
    } else if (bg018_rollback(h) != BG018_OK) rc = BG018_STORAGE_UNAVAILABLE;
  }
  if (bg018_close(&h) != BG018_OK)
    return rc == BG018_STORAGE_OK || rc == BG018_STORAGE_UNCERTAIN ? BG018_STORAGE_UNCERTAIN : BG018_STORAGE_UNAVAILABLE;
  if (rc != BG018_STORAGE_OK) return rc;
  if (!ADMISSION_RECEIPT() || !prove_admission(base, excluded, &ready, uid, initial_editable, written))
    return BG018_STORAGE_UNCERTAIN;
  *out = written;
  return BG018_STORAGE_OK;
}

#undef ADMISSION_RECEIPT

// The v1 app-core prepared envelope is kept byte-for-byte; domain validation and
// remote confirmation belong to the future authenticated binder, not this storage port.
static char *attempt_snapshot(Bg018Journal *h, const char *uid, const char *raw, size_t length) {
  static const char sql[] =
    "SELECT CASE WHEN json_valid(?1) THEN json_type(?1)='object' AND "
    "(SELECT count(*)=7 AND count(DISTINCT key)=7 FROM json_each(?1) WHERE "
    "(key='uid' AND type='text' AND value=?2) OR "
    "(key='draftKey' AND type='text' AND value='budget') OR "
    "(key='phase' AND type='text' AND value='prepared') OR "
    "(key='version' AND type='integer' AND value=1) OR "
    "(key IN ('attemptId','snapshot') AND type='text') OR "
    "(key='totalBudgetsCreatedBefore' AND type='integer' AND value BETWEEN 0 AND 9007199254740991)) "
    "AND (SELECT count(*)=7 FROM json_each(?1)) ELSE 0 END, "
    "CASE WHEN json_valid(?1) THEN json_extract(?1,'$.attemptId') END, "
    "CASE WHEN json_valid(?1) THEN json_extract(?1,'$.snapshot') END";
  if (!length || length > BG018_STORAGE_ATTEMPT_MAX || memchr(raw, 0, length) || !valid_utf8(raw, length)) return NULL;
  char *out = NULL;
  exsqlite3_stmt *q = NULL;
  if (exsqlite3_prepare_v2(h->db, sql, -1, &q, NULL) == SQLITE_OK &&
      exsqlite3_bind_text(q, 1, raw, (int)length, SQLITE_TRANSIENT) == SQLITE_OK &&
      exsqlite3_bind_text(q, 2, uid, -1, SQLITE_TRANSIENT) == SQLITE_OK &&
      exsqlite3_step(q) == SQLITE_ROW && exsqlite3_column_int(q, 0) == 1) {
    const char *id = (const char *)exsqlite3_column_text(q, 1);
    int id_length = exsqlite3_column_bytes(q, 1);
    const char *snapshot = (const char *)exsqlite3_column_text(q, 2);
    int n = exsqlite3_column_bytes(q, 2);
    if (id && id_length > 0 && !memchr(id, 0, (size_t)id_length) && valid_identifier(id) &&
        snapshot && n > 0 && n <= BG018_STORAGE_EDITABLE_MAX && !memchr(snapshot, 0, (size_t)n) &&
        editable_envelope(h, snapshot, n)) {
      out = malloc((size_t)n + 1);
      if (out) memcpy(out, snapshot, (size_t)n + 1);
    }
  }
  if (exsqlite3_finalize(q) != SQLITE_OK) { free(out); out = NULL; }
  return out;
}

static Bg018StorageResult read_back(Bg018Journal *h, const Bg018StorageCall *call, Bg018StorageOutput *out) {
  if (!out->has_prepared) return BG018_STORAGE_MISSING;
  const char *sql = "SELECT prepared FROM slot WHERE uid=?1 AND draft_key='budget' AND revision=?2 AND prepared_revision=?3";
  exsqlite3_stmt *q = NULL;
  Bg018StorageResult status = BG018_STORAGE_UNAVAILABLE;
  if (exsqlite3_prepare_v2(h->db, sql, -1, &q, NULL) == SQLITE_OK &&
      exsqlite3_bind_text(q, 1, call->uid, -1, SQLITE_TRANSIENT) == SQLITE_OK &&
      exsqlite3_bind_int64(q, 2, (sqlite3_int64)out->revision) == SQLITE_OK &&
      exsqlite3_bind_int64(q, 3, (sqlite3_int64)out->prepared_generation) == SQLITE_OK &&
      exsqlite3_step(q) == SQLITE_ROW && exsqlite3_column_type(q, 0) == SQLITE_TEXT) {
    const char *raw = (const char *)exsqlite3_column_text(q, 0);
    int n = exsqlite3_column_bytes(q, 0);
    if (raw && n > 0 && (size_t)n < call->capacity) {
      char *snapshot = attempt_snapshot(h, call->uid, raw, (size_t)n);
      if (snapshot) {
        if ((!call->attempt || (strlen(call->attempt) == (size_t)n && !memcmp(call->attempt, raw, (size_t)n))) &&
            (!call->prepared_generation || call->prepared_generation == out->prepared_generation)) {
          memcpy(call->output, raw, (size_t)n + 1);
          out->attempt_size = (size_t)n;
          if (exsqlite3_step(q) == SQLITE_DONE) status = BG018_STORAGE_OK;
        } else status = BG018_STORAGE_CONFLICT;
      }
      free(snapshot);
    }
  }
  return exsqlite3_finalize(q) == SQLITE_OK ? status : BG018_STORAGE_UNAVAILABLE;
}

static Bg018StorageResult change_dispatch(Bg018Journal *h, const Bg018StorageCall *call, Bg018StorageOutput *out) {
  int prepare = call->operation == BG018_PREPARE_DISPATCH;
  if (prepare && out->has_prepared) return BG018_STORAGE_OCCUPIED;
  if (!prepare && (!out->has_prepared || out->prepared_generation != call->prepared_generation))
    return BG018_STORAGE_CONFLICT;
  char *snapshot = attempt_snapshot(h, call->uid, call->attempt, strlen(call->attempt));
  if (!snapshot) return BG018_STORAGE_INVALID;
  const char *sql = prepare ?
    "UPDATE slot SET revision=revision+1,prepared=?1,prepared_revision=revision+1 "
    "WHERE uid=?2 AND draft_key='budget' AND revision=?3 AND prepared IS NULL "
    "AND EXISTS(SELECT 1 FROM account WHERE uid=?2 AND epoch=?4 AND state='active') "
    "AND CAST(editable AS BLOB)=CAST(?5 AS BLOB)" :
    "UPDATE slot SET revision=revision+1,editable=NULL,prepared=NULL,prepared_revision=NULL "
    "WHERE uid=?2 AND draft_key='budget' AND revision=?3 AND prepared_revision=?6 "
    "AND EXISTS(SELECT 1 FROM account WHERE uid=?2 AND epoch=?4 AND state='active') "
    "AND CAST(prepared AS BLOB)=CAST(?1 AS BLOB) AND "
    "((revision=prepared_revision AND CAST(editable AS BLOB)=CAST(?5 AS BLOB)) OR (?7=1 AND editable IS NULL))";
  exsqlite3_stmt *q = NULL;
  int rc = exsqlite3_prepare_v2(h->db, sql, -1, &q, NULL);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_text(q, 1, call->attempt, -1, SQLITE_TRANSIENT);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_text(q, 2, call->uid, -1, SQLITE_TRANSIENT);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_int64(q, 3, (sqlite3_int64)call->expected_revision);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_int64(q, 4, (sqlite3_int64)call->epoch);
  if (rc == SQLITE_OK) rc = exsqlite3_bind_text(q, 5, snapshot, -1, SQLITE_TRANSIENT);
  if (!prepare && rc == SQLITE_OK) rc = exsqlite3_bind_int64(q, 6, (sqlite3_int64)call->prepared_generation);
  if (!prepare && rc == SQLITE_OK) rc = exsqlite3_bind_int(q, 7, call->discard);
  if (rc == SQLITE_OK) rc = exsqlite3_step(q);
  int finish = exsqlite3_finalize(q);
  free(snapshot);
  if (rc != SQLITE_DONE || finish != SQLITE_OK || !bg018_live(&h->scope)) return BG018_STORAGE_UNAVAILABLE;
  if (exsqlite3_changes(h->db) != 1) return BG018_STORAGE_CONFLICT;
  ++out->revision;
  return BG018_STORAGE_OK;
}

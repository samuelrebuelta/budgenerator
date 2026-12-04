// Test injection is linked only in a separate host harness, never in the app SDK artifacts.
#ifdef BG018_D3_TEST
extern int bg018_d3_checkpoint(int phase);
#define D3_CHECKPOINT(phase) bg018_d3_checkpoint(phase)
#else
#define D3_CHECKPOINT(phase) 1
#endif

// Internal phases. Only capture and the composite purge are callable from the native wrappers.
typedef enum { D3_FENCE, D3_ERASE, D3_PROVE } D3Phase;

static Bg018StorageResult d3_facts(Bg018Journal *h, const char *uid, uint64_t *revision, int *clean) {
  static const char sql[] = "SELECT revision,editable,prepared IS NOT NULL,prepared_revision IS NOT NULL "
                            "FROM slot WHERE uid=?1 AND draft_key='budget'";
  exsqlite3_stmt *q = NULL;
  Bg018StorageResult status = BG018_STORAGE_UNAVAILABLE;
  if (exsqlite3_prepare_v2(h->db, sql, -1, &q, NULL) == SQLITE_OK &&
      exsqlite3_bind_text(q, 1, uid, -1, SQLITE_TRANSIENT) == SQLITE_OK) {
    int step = exsqlite3_step(q);
    if (step == SQLITE_DONE) { *revision = 0; *clean = 1; status = BG018_STORAGE_OK; }
    if (step == SQLITE_ROW && read_number(q, 0, revision)) {
      // Presence is evidence even when the prepared envelope is empty or cannot be decoded.
      *clean = !exsqlite3_column_int(q, 2) && !exsqlite3_column_int(q, 3);
      int editable_type = exsqlite3_column_type(q, 1);
      if (*clean && editable_type != SQLITE_NULL) {
        const char *text = (const char *)exsqlite3_column_text(q, 1);
        int n = exsqlite3_column_bytes(q, 1);
        *clean = editable_type == SQLITE_TEXT && text && n > 0 && n <= BG018_STORAGE_EDITABLE_MAX &&
                 !memchr(text, 0, (size_t)n) && editable_envelope(h, text, n);
      }
      if (exsqlite3_step(q) == SQLITE_DONE) status = BG018_STORAGE_OK;
    }
  }
  return exsqlite3_finalize(q) == SQLITE_OK ? status : BG018_STORAGE_UNAVAILABLE;
}

static const char *d3_state_name(Bg018AccountState state) {
  switch (state) {
    case BG018_ACTIVE: return "active";
    case BG018_PENDING: return "pending";
    case BG018_PURGED: return "purged";
    case BG018_BLOCKED: return "blocked";
  }
  return NULL;
}

static int d3_transition(Bg018Journal *h, const Bg018StorageCall *call, Bg018AccountState from, Bg018AccountState to) {
  exsqlite3_stmt *q = NULL;
  int status = exsqlite3_prepare_v2(h->db, "UPDATE account SET state=?1 WHERE uid=?2 AND epoch=?3 AND state=?4",
                                   -1, &q, NULL);
  if (status == SQLITE_OK) status = exsqlite3_bind_text(q, 1, d3_state_name(to), -1, SQLITE_STATIC);
  if (status == SQLITE_OK) status = exsqlite3_bind_text(q, 2, call->uid, -1, SQLITE_TRANSIENT);
  if (status == SQLITE_OK) status = exsqlite3_bind_int64(q, 3, (sqlite3_int64)call->epoch);
  if (status == SQLITE_OK) status = exsqlite3_bind_text(q, 4, d3_state_name(from), -1, SQLITE_STATIC);
  if (status == SQLITE_OK) status = exsqlite3_step(q);
  return exsqlite3_finalize(q) == SQLITE_OK && status == SQLITE_DONE && exsqlite3_changes(h->db) == 1 && bg018_live(&h->scope);
}

static int d3_delete_slot(Bg018Journal *h, const Bg018StorageCall *call) {
  exsqlite3_stmt *q = NULL;
  int status = exsqlite3_prepare_v2(h->db, "DELETE FROM slot WHERE uid=?1 AND draft_key='budget' AND revision=?2",
                                   -1, &q, NULL);
  if (status == SQLITE_OK) status = exsqlite3_bind_text(q, 1, call->uid, -1, SQLITE_TRANSIENT);
  if (status == SQLITE_OK) status = exsqlite3_bind_int64(q, 2, (sqlite3_int64)call->expected_revision);
  if (status == SQLITE_OK) status = exsqlite3_step(q);
  return exsqlite3_finalize(q) == SQLITE_OK && status == SQLITE_DONE &&
         exsqlite3_changes(h->db) == (call->expected_revision != 0) && bg018_live(&h->scope);
}

static Bg018StorageResult d3_step(Bg018Journal *h, const Bg018StorageCall *call, Bg018StorageOutput *out,
                                 D3Phase phase, Bg018AccountState previous) {
  Bg018AccountState required = phase == D3_FENCE ? BG018_ACTIVE : phase == D3_ERASE ? BG018_PENDING : previous;
  if (out->state != required || out->epoch != call->epoch) return BG018_STORAGE_STALE;
  int clean = 0;
  Bg018StorageResult status = d3_facts(h, call->uid, &out->revision, &clean);
  if (status != BG018_STORAGE_OK) return status;
  if (phase == D3_PROVE) return out->revision == 0 ? BG018_STORAGE_OK : BG018_STORAGE_CONFLICT;
  if (out->revision != call->expected_revision) return BG018_STORAGE_CONFLICT;
  if (call->operation == BG018_CAPTURE_EXIT) return BG018_STORAGE_OK;
  Bg018AccountState final = clean && previous != BG018_BLOCKED ? BG018_PURGED : BG018_BLOCKED;
  // The earlier observation of debt is monotone across the two commits. No failure or
  // newer apparent emptiness can turn previously uncertain evidence into a clean purge.
  int ok = phase == D3_FENCE ? d3_transition(h, call, BG018_ACTIVE, BG018_PENDING) :
    d3_delete_slot(h, call) && D3_CHECKPOINT(1) && d3_transition(h, call, BG018_PENDING, final);
  if (!ok) return BG018_STORAGE_UNAVAILABLE;
  out->state = final;
  return BG018_STORAGE_OK;
}

"""Host-only seeds. Production storage never executes DDL or creates these paths."""
import json
from pathlib import Path
import sqlite3
import sys

ROOT = Path(sys.argv[1]).resolve()
ID = "5654eebb-89b7-4e1f-bfbf-860cbd5ba370"
SCHEMA = """
          CREATE TABLE account (
            uid TEXT PRIMARY KEY NOT NULL, epoch INTEGER NOT NULL CHECK (epoch > 0),
            state TEXT NOT NULL CHECK (state IN ('active', 'pending', 'purged', 'blocked'))
          ) STRICT;
          CREATE TABLE slot (
            uid TEXT NOT NULL REFERENCES account(uid), draft_key TEXT NOT NULL CHECK (draft_key = 'budget'),
            revision INTEGER NOT NULL CHECK (revision > 0), editable TEXT,
            prepared TEXT, prepared_revision INTEGER,
            CHECK ((prepared IS NULL) = (prepared_revision IS NULL)),
            CHECK (prepared_revision BETWEEN 1 AND revision),
            PRIMARY KEY (uid, draft_key)
          ) STRICT;
          PRAGMA application_id=1111968305; PRAGMA user_version=2;
          CREATE TABLE installation (id TEXT PRIMARY KEY NOT NULL) STRICT;
"""


def marker(path, content):
    path.write_text(content, encoding="ascii")
    path.chmod(0o600)


def identity(path):
    st = path.stat()
    return f"{st.st_dev & (2**64 - 1)}:{st.st_ino}"


for variant in sys.argv[2:]:
    base = ROOT / variant
    base.mkdir(mode=0o700)
    if variant == "unused":
        continue
    marks = base / "BG018ProductAuthority"
    marks.mkdir(mode=0o700)
    marker(marks / "issued", ID)
    if variant == "issued":
        continue
    journal = base / "BG018ProductSQLite"
    journal.mkdir(mode=0o700)
    main = journal / "budget-creation.sqlite"
    lock = journal / ".bg018.lock"
    marker(lock, "")
    db = sqlite3.connect(main)
    db.executescript(SCHEMA)
    db.execute("INSERT INTO installation VALUES (?)", (ID if variant != "wrong-id" else ID[::-1],))
    db.executemany("INSERT INTO account VALUES (?,?,?)", [("A", 7, "active"), ("B", 8, "active"),
                                                        ("C", 9, "blocked"), ("D", 10, "active")])
    snapshot = json.dumps(dict(id="", revision=0, number=0, createdAt="", updatedAt="", document=dict(name="original")))
    db.executemany("INSERT INTO slot VALUES (?,'budget',1,?,?,?)", [("A", snapshot, None, None), ("B", snapshot, "debt", 1)])
    if variant == "old-schema":
        db.execute("PRAGMA user_version=1")
    if variant == "invalid-utf8":
        malformed = snapshot.encode("ascii").replace(b"original", b"\xff")
        db.execute("UPDATE slot SET editable=CAST(? AS TEXT) WHERE uid='A'", (malformed,))
    if variant == "trigger":
        db.execute("CREATE TRIGGER unwanted AFTER UPDATE ON slot BEGIN DELETE FROM account; END")
    db.commit()
    db.close()
    main.chmod(0o600)
    marker(marks / "ready", "\n".join([ID, identity(journal), identity(main), identity(lock)]))
    if variant == "missing":
        main.unlink()
    if variant == "replaced":
        lock.rename(base / "former-lock")
        marker(lock, "")
    if variant == "hot":
        marker(journal / "budget-creation.sqlite-journal", "unexpected")
    if variant == "old-ready":
        marker(marks / "ready", f"{ID}\n{identity(main)}")
    if variant == "no-markers":
        (marks / "ready").unlink()
        (marks / "issued").unlink()
        marks.rmdir()
    if variant == "authority-ro":
        marks.chmod(0o500)
    if variant == "journal-ro":
        journal.chmod(0o500)
    if variant == "main-ro":
        main.chmod(0o400)
    if variant == "lock-ro":
        lock.chmod(0o400)

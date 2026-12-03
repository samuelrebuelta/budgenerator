import Foundation

@main
struct ProductStorageHost {
  static func main() throws {
    func home(_ i: Int) -> URL { URL(fileURLWithPath: CommandLine.arguments[i], isDirectory: true) }
    let unused = try ProductJournalStorage(home: home(1)).installation()
    precondition(unused == .unused)
    func applicationSupport(_ i: Int) -> URL {
      home(i).appendingPathComponent("Library", isDirectory: true)
        .appendingPathComponent("Application Support", isDirectory: true)
    }
    let library = applicationSupport(2)
    let readyLibrary = applicationSupport(3)
    func exclude(_ parent: URL, _ name: String) throws {
      var dir = parent.appendingPathComponent(name, isDirectory: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try dir.setResourceValues(values)
    }
    let legacy = home(4).appendingPathComponent("Library", isDirectory: true)
    try exclude(legacy, "BG018ProductAuthority")
    try exclude(legacy, "BG018ProductSQLite")
    let legacyState = try ProductJournalStorage(home: home(4)).installation()
    if legacyState != .unused {
      FileHandle.standardError.write(Data("FAIL: consulted legacy Library despite an empty Application Support\n".utf8))
      exit(1)
    }
    let legacySupport = applicationSupport(4)
    let remaining = try FileManager.default.contentsOfDirectory(atPath: legacySupport.path)
    precondition(remaining.isEmpty)
    try FileManager.default.removeItem(at: legacySupport)
    do { _ = try ProductJournalStorage(home: home(4)).installation(); fatalError("missing support accepted") }
    catch ProductJournalStorage.Failure.unavailable { }
    precondition(!FileManager.default.fileExists(atPath: legacySupport.path))
    print("PASS: iOS Library/Application Support only; legacy ignored and missing path not created")
    try exclude(library, "BG018ProductAuthority")
    let issued = ProductJournalStorage(home: home(2))
    let issuedState = try issued.installation()
    precondition(issuedState == .issued)
    do { _ = try issued.account(uid: "A"); fatalError("issued storage accessible") }
    catch ProductJournalStorage.Failure.unavailable { }
    let storage = ProductJournalStorage(home: home(3))
    do { _ = try storage.installation(); fatalError("unexcluded storage accessible") }
    catch ProductJournalStorage.Failure.unavailable { }
    try exclude(readyLibrary, "BG018ProductAuthority")
    try exclude(readyLibrary, "BG018ProductSQLite")
    let state = try storage.installation()
    precondition(state == .ready)
    let account = try storage.account(uid: "A")
    precondition(account?.epoch == 7 && account?.state == .active)
    let lease = ProductJournalStorage.Lease(uid: "A", epoch: 7)
    let initial = try storage.slot(lease)
    precondition(initial?.revision == 1 && initial?.editable?.contains("original") == true)
    let updated = try storage.compareAndSetEditable(lease, revision: 1, editable: nil)
    precondition(updated == 2)
    let cleared = try storage.slot(lease)
    precondition(cleared?.revision == 2 && cleared?.editable == nil)
    do { _ = try storage.compareAndSetEditable(lease, revision: 1, editable: nil); fatalError("stale CAS") }
    catch ProductJournalStorage.Failure.conflict { }
    print("PASS: Swift host → exclusion check → same native SQLite read and CAS")
    guard let draft = initial?.editable else { fatalError("missing fixture") }
    let restored = try storage.compareAndSetEditable(lease, revision: 2, editable: draft)
    let canonical = try JSONSerialization.data(withJSONObject: [
      "uid": "A", "draftKey": "budget", "version": 1, "phase": "prepared",
      "attemptId": "swift-attempt", "snapshot": draft, "totalBudgetsCreatedBefore": 2,
    ])
    let proof = try storage.prepareDispatch(lease, generation: restored, canonical: canonical)
    precondition(proof.generation == 4 && proof.preparedGeneration == 4 && proof.canonicalBytes == canonical)
    let reopen = ProductJournalStorage(home: home(3))
    let saved = try reopen.readBack(lease, generation: 4)
    precondition(saved?.canonicalBytes == canonical)
    let finished = try reopen.markConfirmed(proof, currentGeneration: 4)
    let gone = try reopen.readBack(lease, generation: 5)
    precondition(finished == 5 && gone == nil)
    print("PASS: Swift exact prepared receipt, reopen and confirm")
    let b = ProductJournalStorage.Lease(uid: "B", epoch: 8)
    let exitB = try reopen.captureExit(b, generation: 1)
    let bOutcome = try reopen.purgeExiting(exitB)
    let retainedA = try reopen.slot(lease)
    precondition(bOutcome == .blocked && retainedA?.revision == 5)
    do { _ = try reopen.captureExit(b, generation: 1); fatalError("blocked scope reopened") }
    catch ProductJournalStorage.Failure.stale { }
    let exitA = try reopen.captureExit(lease, generation: 5)
    let aOutcome = try storage.purgeExiting(exitA)
    precondition(aOutcome == .purged)
    print("PASS: Swift exact exit scopes return only blocked/purged; stale scope rejected")
  }
}

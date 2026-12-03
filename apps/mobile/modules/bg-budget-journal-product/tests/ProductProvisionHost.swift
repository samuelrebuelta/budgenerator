import Foundation

@main
struct ProductProvisionHost {
  static func main() throws {
    let home = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let support = home.appendingPathComponent("Library/Application Support", isDirectory: true)
    let storage = ProductJournalStorage(home: home)
    let other = ProductJournalStorage(home: home)
    func invalid(_ action: () throws -> Void) throws {
      do { try action(); fatalError("permission unexpectedly accepted") }
      catch ProductJournalStorage.Failure.invalid { }
    }
    var calls = 0
    let denied = storage.permissionForNew { calls += 1; return false }
    try invalid { try storage.provision(denied) }
    try invalid { try storage.provision(denied) }
    let empty = try FileManager.default.contentsOfDirectory(atPath: support.path)
    precondition(calls == 1 && empty.isEmpty)
    var grant: ProductJournalStorage.NewPermission?
    grant = storage.permissionForNew {
      calls += 1
      do { try invalid { try storage.provision(grant!) } }
      catch { fatalError("reentrant permit allowed") }
      return true
    }
    try invalid { try other.provision(grant!) }
    precondition(calls == 1)
    try storage.provision(grant!)
    try invalid { try storage.provision(grant!) }
    let state = try storage.installation()
    precondition(state == .ready && calls == 2)
    for name in ["BG018ProductAuthority", "BG018ProductSQLite"] {
      let excluded = try support.appendingPathComponent(name).resourceValues(forKeys: [.isExcludedFromBackupKey])
      precondition(excluded.isExcludedFromBackup == true)
    }
    print("PASS: Swift permission denied/one-shot/reentrant/wrong scope; provisioned and checked host exclusion metadata")
    let uid = "fixture:ñ🛠"
    let initial = #"{"id":"","revision":0,"number":0,"createdAt":"","updatedAt":"","document":{"name":"ñ🛠"}}"#
    var admission: ProductJournalStorage.AdmissionPermission?
    admission = storage.permissionForOrdinaryBudget(uid: uid, expectedAccount: .absent) {
      calls += 1
      do { try invalid { _ = try storage.admitOrdinaryBudget(admission!, uid: uid, expectedAccount: .absent, initialEditable: initial) } }
      catch { fatalError("reentrant admission allowed") }
      return true
    }
    try invalid { _ = try other.admitOrdinaryBudget(admission!, uid: uid, expectedAccount: .absent, initialEditable: initial) }
    try invalid { _ = try storage.admitOrdinaryBudget(admission!, uid: "wrong", expectedAccount: .absent, initialEditable: initial) }
    try invalid { _ = try storage.admitOrdinaryBudget(admission!, uid: "fixture:n\u{303}🛠", expectedAccount: .absent, initialEditable: initial) }
    try invalid { _ = try storage.admitOrdinaryBudget(admission!, uid: uid, expectedAccount: .purged(epoch: 1), initialEditable: initial) }
    precondition(calls == 2)
    let admitted = try storage.admitOrdinaryBudget(admission!, uid: uid, expectedAccount: .absent, initialEditable: initial)
    try invalid { _ = try storage.admitOrdinaryBudget(admission!, uid: uid, expectedAccount: .absent, initialEditable: initial) }
    let slot = try other.slot(.init(uid: uid, epoch: 1))
    precondition(calls == 3 && admitted.epoch == 1 && admitted.generation == 1 && slot?.editable == initial)
    print("PASS: Swift private admission scopes UID, expectation and storage; one use and exact UTF-8 read-back")
  }
}

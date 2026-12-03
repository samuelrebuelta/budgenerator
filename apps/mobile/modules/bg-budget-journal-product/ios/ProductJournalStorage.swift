// Keep the pod-only Clang module out of the serialized Swift dependencies.
@_implementationOnly import BG018ProductStoragePrivate
import Darwin
import Foundation

/// Private native storage. Nothing in the Expo module instantiates or calls this type.
struct ProductJournalStorage {
  enum Installation { case unused, issued, ready }
  enum AccountState { case active, pending, purged, blocked }
  enum Failure: Error, Equatable { case unavailable, invalid, missing, stale, conflict, occupied, uncertain }
  struct Account { let epoch: UInt64; let state: AccountState }
  struct Lease { let uid: String; let epoch: UInt64 }
  struct Slot { let revision: UInt64; let editable: String?; let hasPrepared: Bool }
  enum ExpectedAccount: Equatable {
    case absent, activeEmpty(epoch: UInt64, generation: UInt64), purged(epoch: UInt64)

    fileprivate var native: Bg018ExpectedAccount {
      switch self {
      case .absent: return Bg018ExpectedAccount(state: BG018_EXPECT_ABSENT, epoch: 0, generation: 0)
      case let .activeEmpty(epoch, generation):
        return Bg018ExpectedAccount(state: BG018_EXPECT_ACTIVE_EMPTY, epoch: epoch, generation: generation)
      case let .purged(epoch): return Bg018ExpectedAccount(state: BG018_EXPECT_PURGED, epoch: epoch, generation: 0)
      }
    }
  }
  struct AdmissionReceipt { let epoch: UInt64; let generation: UInt64 }
  struct PreparedReceipt {
    fileprivate let lease: Lease
    let generation: UInt64
    let preparedGeneration: UInt64
    fileprivate let installation: String
    let canonicalBytes: Data
  }
  enum PurgeOutcome { case purged, blocked }
  struct ExitScope {
    fileprivate let lease: Lease
    fileprivate let generation: UInt64
    fileprivate let installation: String
  }

  fileprivate final class Scope { }
  final class NewPermission {
    private let scope: Scope
    private let lock = NSLock()
    private var validate: (() -> Bool)?

    fileprivate init(scope: Scope, validate: @escaping () -> Bool) {
      self.scope = scope
      self.validate = validate
    }

    fileprivate func consume(for owner: Scope) -> Bool {
      guard owner === scope else { return false }
      let action = lock.withLock {
        let current = validate
        validate = nil
        return current
      }
      return action?() == true
    }
  }

  final class AdmissionPermission {
    private let scope: Scope
    private let uid: String
    private let expected: ExpectedAccount
    private let lock = NSLock()
    private var validate: (() -> Bool)?

    fileprivate init(scope: Scope, uid: String, expected: ExpectedAccount, validate: @escaping () -> Bool) {
      self.scope = scope
      self.uid = uid
      self.expected = expected
      self.validate = validate
    }

    fileprivate func take(for owner: Scope, uid: String, expected: ExpectedAccount) -> (() -> Bool)? {
      // Swift String equality folds canonically equivalent spellings; SQLite UID comparison does not.
      guard owner === scope, self.uid.utf8.elementsEqual(uid.utf8), self.expected == expected else { return nil }
      return lock.withLock {
        let current = validate
        validate = nil
        return current
      }
    }
  }

  private let home: URL
  private let scope = Scope()

  init(home: URL = URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)) {
    self.home = home
  }

  /// The future trusted caller must validate the explicit New gesture and legacy absence.
  /// Capturing a verifier does not call it or touch disk; it runs once, at the provision attempt.
  func permissionForNew(validating validate: @escaping () -> Bool) -> NewPermission {
    NewPermission(scope: scope, validate: validate)
  }

  func provision(_ permission: NewPermission) throws {
    guard permission.consume(for: scope) else { throw Failure.invalid }
    var call = Bg018ProvisionCall(consume_new: { _ in 1 }, context: nil,
                                 is_excluded: Self.isExcluded, exclude_new: Self.excludeNew)
    let result = try base().path.withCString { bg018_provision($0, &call) }
    try Self.check(result)
  }

  /// The future trusted authority supplies the gesture, current session and exact legacy absence verifier.
  /// Provision permission cannot admit; this captures no evidence and never touches disk.
  func permissionForOrdinaryBudget(uid: String, expectedAccount: ExpectedAccount,
                                   validating validate: @escaping () -> Bool) -> AdmissionPermission {
    AdmissionPermission(scope: scope, uid: uid, expected: expectedAccount, validate: validate)
  }

  func admitOrdinaryBudget(_ permission: AdmissionPermission, uid: String, expectedAccount: ExpectedAccount,
                           initialEditable: String) throws -> AdmissionReceipt {
    guard let validate = permission.take(for: scope, uid: uid, expected: expectedAccount),
          initialEditable.utf8.count <= BG018_STORAGE_EDITABLE_MAX, !initialEditable.utf8.contains(0) else {
      throw Failure.invalid
    }
    return try withUid(uid) { actor in
      try base().path.withCString { path in
        try initialEditable.withCString { editable in
          try withUnsafePointer(to: validate) { context in
            var call = Bg018AdmissionPermission(consume: { value, _, _ in
              value?.assumingMemoryBound(to: (() -> Bool).self).pointee() == true ? 1 : 0
            }, context: UnsafeMutableRawPointer(mutating: context))
            var receipt = Bg018AdmissionReceipt()
            try Self.check(bg018_admit_ordinary_budget(path, Self.isExcluded, &call, actor, expectedAccount.native,
                                                       editable, &receipt))
            return AdmissionReceipt(epoch: receipt.epoch, generation: receipt.generation)
          }
        }
      }
    }
  }

  func installation() throws -> Installation {
    let (result, _) = try invoke(Self.request(BG018_INSPECT))
    switch result {
    case BG018_STORAGE_UNUSED: return .unused
    case BG018_STORAGE_ISSUED: return .issued
    default: try Self.check(result); return .ready
    }
  }

  func account(uid: String) throws -> Account? {
    let (result, out) = try withUid(uid) { uid in
      try invoke(Self.request(BG018_READ_ACCOUNT, uid: uid))
    }
    if result == BG018_STORAGE_MISSING { return nil }
    try Self.check(result)
    let state: AccountState
    switch out.state {
    case BG018_ACTIVE: state = .active
    case BG018_PENDING: state = .pending
    case BG018_PURGED: state = .purged
    case BG018_BLOCKED: state = .blocked
    default: throw Failure.unavailable
    }
    return Account(epoch: out.epoch, state: state)
  }

  func slot(_ lease: Lease) throws -> Slot? {
    var buffer = [CChar](repeating: 0, count: Int(BG018_STORAGE_EDITABLE_MAX) + 1)
    let (result, out) = try withUid(lease.uid) { uid in
      try buffer.withUnsafeMutableBufferPointer { data in
        try invoke(Self.request(BG018_READ_SLOT, uid: uid, epoch: lease.epoch,
                                output: data.baseAddress, capacity: data.count))
      }
    }
    if result == BG018_STORAGE_MISSING { return nil }
    try Self.check(result)
    let editable: String?
    if out.has_editable != 0 {
      editable = String(bytes: buffer.prefix(out.editable_size).map { UInt8(bitPattern: $0) }, encoding: .utf8)
      guard editable != nil else { throw Failure.unavailable }
    } else { editable = nil }
    return Slot(revision: out.revision, editable: editable, hasPrepared: out.has_prepared != 0)
  }

  func compareAndSetEditable(_ lease: Lease, revision: UInt64, editable: String?) throws -> UInt64 {
    try withUid(lease.uid) { uid in
      func update(_ value: UnsafePointer<CChar>?) throws -> UInt64 {
        var call = Self.request(BG018_CAS_EDITABLE, uid: uid, epoch: lease.epoch, generation: revision)
        call.editable = value
        let (result, out) = try invoke(call)
        try Self.check(result)
        return out.revision
      }
      guard let editable else { return try update(nil) }
      guard editable.utf8.count <= BG018_STORAGE_EDITABLE_MAX, !editable.utf8.contains(0) else { throw Failure.invalid }
      return try editable.withCString(update)
    }
  }

  /// Local durable receipt only. This operation never dispatches anything.
  func prepareDispatch(_ lease: Lease, generation: UInt64, canonical: Data) throws -> PreparedReceipt {
    try withAttempt(canonical) { attempt in
      guard let result = try receipt(BG018_PREPARE_DISPATCH, lease, generation, attempt, canonical.count + 1) else {
        throw Failure.unavailable
      }
      return result
    }
  }

  func readBack(_ lease: Lease, generation: UInt64) throws -> PreparedReceipt? {
    try receipt(BG018_READ_BACK, lease, generation, nil, Int(BG018_STORAGE_ATTEMPT_MAX) + 1)
  }

  /// Invoke only after exact external confirmation. Discard never removes another editable draft.
  func markConfirmed(_ receipt: PreparedReceipt, currentGeneration: UInt64, discard: Bool = false) throws -> UInt64 {
    try withUid(receipt.lease.uid) { uid in
      try withAttempt(receipt.canonicalBytes) { attempt in
        try receipt.installation.withCString { installation in
          var call = Self.request(BG018_MARK_CONFIRMED, uid: uid, epoch: receipt.lease.epoch, generation: currentGeneration)
          call.attempt = attempt
          call.installation_id = installation
          call.prepared_generation = receipt.preparedGeneration
          call.discard = discard ? 1 : 0
          let (result, out) = try invoke(call)
          try Self.check(result)
          return out.revision
        }
      }
    }
  }

  /// Capture the exact already-admitted exit; generation 0 means the slot must be absent.
  func captureExit(_ lease: Lease, generation: UInt64) throws -> ExitScope {
    let (result, out) = try withUid(lease.uid) { uid in
      try invoke(Self.request(BG018_CAPTURE_EXIT, uid: uid, epoch: lease.epoch, generation: generation))
    }
    try Self.check(result)
    return ExitScope(lease: lease, generation: out.revision, installation: Self.installationId(out))
  }

  /// The trusted caller must fence its session before invoking this local purge.
  func purgeExiting(_ exit: ExitScope) throws -> PurgeOutcome {
    let (result, out) = try withUid(exit.lease.uid) { uid in
      try exit.installation.withCString { installation in
        var call = Self.request(BG018_PURGE_EXIT, uid: uid, epoch: exit.lease.epoch, generation: exit.generation)
        call.installation_id = installation
        return try invoke(call)
      }
    }
    try Self.check(result)
    switch out.state {
    case BG018_PURGED: return .purged
    case BG018_BLOCKED: return .blocked
    default: throw Failure.unavailable
    }
  }

  private func receipt(_ operation: Bg018StorageOperation, _ lease: Lease, _ generation: UInt64,
                       _ attempt: UnsafePointer<CChar>?, _ capacity: Int) throws -> PreparedReceipt? {
    var buffer = [CChar](repeating: 0, count: capacity)
    let (result, out) = try withUid(lease.uid) { uid in
      try buffer.withUnsafeMutableBufferPointer { data in
        var call = Self.request(operation, uid: uid, epoch: lease.epoch, generation: generation,
                                output: data.baseAddress, capacity: data.count)
        call.attempt = attempt
        return try invoke(call)
      }
    }
    if operation == BG018_READ_BACK && result == BG018_STORAGE_MISSING { return nil }
    try Self.check(result)
    let installation = Self.installationId(out)
    let raw = buffer.withUnsafeBytes { Data($0.prefix(out.attempt_size)) }
    return PreparedReceipt(lease: lease, generation: out.revision, preparedGeneration: out.prepared_generation,
                           installation: installation, canonicalBytes: raw)
  }

  private static func installationId(_ out: Bg018StorageOutput) -> String {
    withUnsafeBytes(of: out.installation_id) { String(decoding: $0.prefix(36), as: UTF8.self) }
  }

  private func withAttempt<T>(_ canonical: Data, _ body: (UnsafePointer<CChar>) throws -> T) throws -> T {
    guard !canonical.isEmpty, canonical.count <= Int(BG018_STORAGE_ATTEMPT_MAX), !canonical.contains(0) else {
      throw Failure.invalid
    }
    var terminated = canonical
    terminated.append(0)
    return try terminated.withUnsafeBytes { bytes in try body(bytes.bindMemory(to: CChar.self).baseAddress!) }
  }

  private static func request(_ operation: Bg018StorageOperation, uid: UnsafePointer<CChar>? = nil, epoch: UInt64 = 0,
                              generation: UInt64 = 0, output: UnsafeMutablePointer<CChar>? = nil,
                              capacity: Int = 0) -> Bg018StorageCall {
    var call = Bg018StorageCall()
    call.operation = operation
    call.uid = uid
    call.epoch = epoch
    call.expected_revision = generation
    call.output = output
    call.capacity = capacity
    return call
  }

  private func withUid<T>(_ uid: String, _ body: (UnsafePointer<CChar>) throws -> T) throws -> T {
    guard uid.utf8.count <= 1500, uid == uid.trimmingCharacters(in: .whitespacesAndNewlines),
          !uid.utf8.contains(0) else { throw Failure.invalid }
    return try uid.withCString(body)
  }

  private func base() throws -> URL {
    // The only product location is Library/Application Support. No legacy lookup or creation.
    // Canonicalize only the platform home; the engine rejects symlinked descendants.
    guard let canonical = realpath(home.path, nil) else { throw Failure.unavailable }
    defer { free(canonical) }
    return URL(fileURLWithPath: String(cString: canonical), isDirectory: true)
      .appendingPathComponent("Library", isDirectory: true)
      .appendingPathComponent("Application Support", isDirectory: true)
  }

  private static let isExcluded: Bg018CheckExclusion = { name in
    guard let name else { return 0 }
    let directory = URL(fileURLWithPath: String(cString: name), isDirectory: true)
    return (try? directory.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup) == true ? 1 : 0
  }

  private static let excludeNew: Bg018CheckExclusion = { name in
    guard let name else { return 0 }
    var directory = URL(fileURLWithPath: String(cString: name), isDirectory: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    do { try directory.setResourceValues(values); return 1 }
    catch { return 0 }
  }

  private func invoke(_ call: Bg018StorageCall) throws -> (Bg018StorageResult, Bg018StorageOutput) {
    var request = call
    var out = Bg018StorageOutput()
    let result = try base().path.withCString { path in
      bg018_storage(path, Self.isExcluded, &request, &out)
    }
    return (result, out)
  }

  private static func check(_ result: Bg018StorageResult) throws {
    switch result {
    case BG018_STORAGE_OK: return
    case BG018_STORAGE_INVALID: throw Failure.invalid
    case BG018_STORAGE_MISSING: throw Failure.missing
    case BG018_STORAGE_STALE: throw Failure.stale
    case BG018_STORAGE_CONFLICT: throw Failure.conflict
    case BG018_STORAGE_OCCUPIED: throw Failure.occupied
    case BG018_STORAGE_UNCERTAIN: throw Failure.uncertain
    default: throw Failure.unavailable
    }
  }
}

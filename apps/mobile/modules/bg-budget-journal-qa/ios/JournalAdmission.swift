import Darwin
import Foundation

/// A synthetic fixture supplies the one-time ticket from a verified clean installation.
/// Backed markers are deliberately outside the backup-excluded journal directory.
struct JournalAdmission {
  private static let proof = Data("BG018_JOURNAL_FRESH_INSTALL_V1".utf8)
  private let home: URL
  private let library: URL
  private var issued: URL { library.appendingPathComponent("bg018-journal-qa-issued") }
  private var ready: URL { library.appendingPathComponent("bg018-journal-qa-ready") }
  private var cache: URL { library.appendingPathComponent("Caches", isDirectory: true) }
  private var ticket: URL { cache.appendingPathComponent("bg018-journal-qa-first-install") }

  init(home: URL) throws {
    self.home = URL(fileURLWithPath: try JournalLocation.canonicalPath(home), isDirectory: true)
    library = self.home.appendingPathComponent("Library", isDirectory: true)
    _ = try JournalLocation.inspect(library, directory: true)
  }

  func canProvision() throws -> Bool {
    let support = library.appendingPathComponent("Application Support", isDirectory: true)
    if try !Self.absent(support) { _ = try JournalLocation.inspect(support, directory: true) }
    if try Self.absent(cache) { return false }
    _ = try JournalLocation.inspect(cache, directory: true)
    return try Self.absent(issued) && Self.absent(ready) &&
      Self.absent(support.appendingPathComponent("BG018Journal")) && Self.isProof(ticket)
  }

  func provision() throws -> JournalLocation.Snapshot {
    guard try canProvision() else { throw JournalLocation.Failure.unavailable }
    try Self.writeProof(issued)
    guard unlink(ticket.path) == 0 else { throw JournalLocation.Failure.unavailable }
    return try JournalLocation.resolve(home: home, create: true)
  }

  func seal() throws {
    guard try Self.isProof(issued),
          try JournalLocation.resolve(home: home).entries.contains("budget-creation.sqlite") else {
      throw JournalLocation.Failure.unavailable
    }
    try Self.writeProof(ready)
  }

  func resolve() throws -> JournalLocation.Snapshot {
    guard try Self.isProof(issued), try Self.isProof(ready) else {
      throw JournalLocation.Failure.unavailable
    }
    return try JournalLocation.resolve(home: home)
  }

  func consumeAckFault() throws -> Bool {
    _ = try resolve()
    if try Self.absent(cache) { return false }
    _ = try JournalLocation.inspect(cache, directory: true)
    let fault = cache.appendingPathComponent("bg018-journal-qa-drop-next-ack-a")
    if try Self.absent(fault) { return false }
    guard try Self.isProof(fault), unlink(fault.path) == 0 else { throw JournalLocation.Failure.unavailable }
    return true
  }

  private static func absent(_ url: URL) throws -> Bool {
    var status = stat()
    if lstat(url.path, &status) == 0 { return false }
    guard errno == ENOENT else { throw JournalLocation.Failure.unavailable }
    return true
  }

  private static func isProof(_ url: URL) throws -> Bool {
    if try absent(url) { return false }
    let status = try JournalLocation.inspect(url, directory: false)
    guard status.st_size == Int64(proof.count) else { return false }
    return try Data(contentsOf: url) == proof
  }

  private static func writeProof(_ url: URL) throws {
    let fd = open(url.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
    guard fd >= 0 else { throw JournalLocation.Failure.unavailable }
    defer { _ = close(fd) }
    guard proof.withUnsafeBytes({ Darwin.write(fd, $0.baseAddress, $0.count) }) == proof.count,
          fsync(fd) == 0 else { throw JournalLocation.Failure.unavailable }
  }
}

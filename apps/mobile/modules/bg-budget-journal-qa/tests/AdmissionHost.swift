import Foundation

@main enum AdmissionHost {
  static func main() throws {
    let home = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: home) }
    let library = home.appendingPathComponent("Library")
    let cache = library.appendingPathComponent("Caches")
    try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
    let ticket = cache.appendingPathComponent("bg018-journal-qa-first-install")
    let admission = try JournalAdmission(home: home)
    try check(!admission.canProvision())
    try rejects { _ = try admission.resolve() }
    try check(!FileManager.default.fileExists(atPath: library.appendingPathComponent("Application Support").path))

    try Data("true".utf8).write(to: ticket)
    try check(!admission.canProvision())
    let proof = Data("BG018_JOURNAL_FRESH_INSTALL_V1".utf8)
    try proof.write(to: ticket)
    try check(admission.canProvision())
    let directory = try admission.provision()
    try check(directory.entries.isEmpty)
    try check(!admission.canProvision())
    try rejects { _ = try admission.resolve() }
    try rejects { try admission.seal() }
    let file = URL(fileURLWithPath: directory.dirname).appendingPathComponent("budget-creation.sqlite")
    // This fixture checks admission and POSIX only; SQLite/COMMIT runs in the separate Vitest suite.
    try Data("synthetic".utf8).write(to: file)
    try admission.seal()
    let reopened = try admission.resolve()
    try check(reopened.entries == [file.lastPathComponent] && reopened.identity != nil)
    try rejects { try admission.seal() }

    let fault = cache.appendingPathComponent("bg018-journal-qa-drop-next-ack-a")
    try check(!admission.consumeAckFault())
    try Data("true".utf8).write(to: fault)
    try rejects { _ = try admission.consumeAckFault() }
    try proof.write(to: fault)
    try check(admission.consumeAckFault())
    try check(!admission.consumeAckFault())

    try FileManager.default.removeItem(at: URL(fileURLWithPath: directory.dirname))
    try proof.write(to: ticket)
    try check(!admission.canProvision())
    try rejects { _ = try admission.resolve() }
    try rejects { _ = try admission.provision() }
    try check(!FileManager.default.fileExists(atPath: directory.dirname))
    print("BG018_QA_ADMISSION_HOST_OK")
  }

  private static func check(_ actual: Bool) throws {
    guard actual else { throw JournalLocation.Failure.unavailable }
  }

  private static func rejects(_ work: () throws -> Void) throws {
    do { try work() }
    catch JournalLocation.Failure.unavailable { return }
    throw NSError(domain: "BG018_QA_ADMISSION_HOST", code: 1)
  }
}

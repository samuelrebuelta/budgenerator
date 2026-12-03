import Darwin
import Foundation

/// Native provider candidate. It never opens SQLite or receives a UID or a draft.
enum JournalLocation {
  enum Failure: Error { case unavailable }

  struct Snapshot {
    let dirname: String
    let entries: [String]
    let identity: String?
  }

  private static let filenames: Set<String> = [
    "budget-creation.sqlite", "budget-creation.sqlite-journal", "budget-creation.sqlite-wal",
    "budget-creation.sqlite-shm",
  ]

  // Only the OS container root may have an alias (e.g. /var → /private/var).
  static func resolve(home: URL, create: Bool = false) throws -> Snapshot {
    do {
      let root = URL(fileURLWithPath: try canonicalPath(home), isDirectory: true)
      _ = try inspect(root, directory: true)
      let library = root.appendingPathComponent("Library", isDirectory: true)
      let libraryStat = try inspect(library, directory: true)
      let support = library.appendingPathComponent("Application Support", isDirectory: true)
      if create && mkdir(support.path, 0o700) != 0 && errno != EEXIST { throw Failure.unavailable }
      let supportStat = try inspect(support, directory: true)
      var directory = support.appendingPathComponent("BG018Journal", isDirectory: true)
      if create && mkdir(directory.path, 0o700) != 0 { throw Failure.unavailable }
      let directoryStat = try inspect(directory, directory: true)

      if create {
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try directory.setResourceValues(values)
      }
      // Discard Foundation's cached resource values; a failed/unknown readback is not success.
      let verified = URL(fileURLWithPath: directory.path, isDirectory: true)
      guard try verified.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true else {
        throw Failure.unavailable
      }

      let entries = try FileManager.default.contentsOfDirectory(atPath: verified.path)
      var identity: String?
      for name in entries {
        guard filenames.contains(name) else { throw Failure.unavailable }
        let file = try inspect(verified.appendingPathComponent(name), directory: false)
        if name == "budget-creation.sqlite" { identity = "\(file.st_dev):\(file.st_ino)" }
      }
      try ensureUnchanged(library, libraryStat)
      try ensureUnchanged(support, supportStat)
      try ensureUnchanged(verified, directoryStat)
      return Snapshot(dirname: verified.path, entries: entries.sorted(), identity: identity)
    } catch {
      // Foundation errors can contain private paths. Do not propagate them across the boundary.
      throw Failure.unavailable
    }
  }

  static func inspect(_ url: URL, directory: Bool) throws -> stat {
    var status = stat()
    guard lstat(url.path, &status) == 0,
          status.st_uid == geteuid(), status.st_mode & 0o022 == 0,
          status.st_mode & S_IFMT == (directory ? S_IFDIR : S_IFREG),
          directory || status.st_nlink == 1,
          try canonicalPath(url) == url.path else {
      throw Failure.unavailable
    }
    return status
  }

  static func canonicalPath(_ url: URL) throws -> String {
    guard let resolved = realpath(url.path, nil) else { throw Failure.unavailable }
    defer { free(resolved) }
    return String(cString: resolved)
  }

  private static func ensureUnchanged(_ url: URL, _ original: stat) throws {
    let current = try inspect(url, directory: true)
    guard current.st_dev == original.st_dev && current.st_ino == original.st_ino else {
      throw Failure.unavailable
    }
  }
}

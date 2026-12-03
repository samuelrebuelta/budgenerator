import Foundation

enum Creation { case opened(Int32), collision, failed }
enum CopyResult: String, Sendable { case completed, revoked, collision, failed, cleanupUnconfirmed }

protocol CopyIO: Sendable {
    func startScope() -> Bool
    func openDirectory() -> Int32?
    func create(_ directory: Int32) -> Creation
    func identity(_ file: Int32) -> FolderPOSIX.FileIdentity?
    func matches(_ directory: Int32, identity: FolderPOSIX.FileIdentity) -> Bool
    func write(_ file: Int32, _ block: Data) -> Bool
    func close(_ fd: Int32) -> Bool
    func stopScope()
}

enum CopyEngine {
    static let maxBytes = 40_000_000
    private static let blockSize = 64 * 1024

    static func run(_ arbiter: Arbiter, _ ticket: Arbiter.Ticket, _ io: some CopyIO, bytes: Data) -> CopyResult {
        var scoped = false
        var directory: Int32?
        var file: Int32?
        var identity: FolderPOSIX.FileIdentity?
        var collision = false

        func copy() -> Bool {
            guard !bytes.isEmpty, bytes.count <= maxBytes else { return false }
            guard arbiter.run(ticket, .acquire, { scoped = io.startScope(); return scoped }) else { return false }
            guard arbiter.run(ticket, .openDirectory, { directory = io.openDirectory(); return directory != nil }),
                  let directory else { return false }
            guard arbiter.run(ticket, .create, {
                switch io.create(directory) {
                case let .opened(fd): file = fd; return true
                case .collision: collision = true; return false
                case .failed: return false
                }
            }), let file else { return false }
            guard arbiter.run(ticket, .captureIdentity, { identity = io.identity(file); return identity != nil }) else { return false }
            var start = bytes.startIndex
            while start < bytes.endIndex {
                let end = min(start + blockSize, bytes.endIndex)
                guard arbiter.run(ticket, .writeBlock, { io.write(file, bytes[start..<end]) }) else { return false }
                start = end
            }
            return true
        }

        let allBlocksWritten = copy()
        switch arbiter.cleanup(ticket, allBlocksWritten: allBlocksWritten, {
            let fileClosed = file.map(io.close) ?? true
            var verified = false
            if fileClosed, allBlocksWritten, let directory, let identity {
                verified = arbiter.observeFinalName(ticket) { io.matches(directory, identity: identity) }
            }
            let directoryClosed = directory.map(io.close) ?? true
            if scoped { io.stopScope() }
            return fileClosed && directoryClosed ? .released(success: verified) : .unconfirmed
        }) {
        case .completed: return .completed
        case .revoked: return .revoked
        case .failed: return collision ? .collision : .failed
        case .cleanupUnconfirmed, nil: return .cleanupUnconfirmed
        }
    }
}

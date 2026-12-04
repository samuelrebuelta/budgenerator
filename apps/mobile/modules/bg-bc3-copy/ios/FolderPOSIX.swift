import Darwin
import Foundation

enum FolderPOSIX {
    struct FileIdentity: Equatable {
        let device: dev_t
        let inode: ino_t

        fileprivate init?(_ info: stat) {
            guard info.st_mode & S_IFMT == S_IFREG else { return nil }
            device = info.st_dev
            inode = info.st_ino
        }

        init(device: dev_t, inode: ino_t) { self.device = device; self.inode = inode }
    }

    static func validBasename(_ name: String) -> Bool {
        guard name.hasSuffix(".bc3"), (5...84).contains(name.utf8.count) else { return false }
        return name.utf8.allSatisfy {
            (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) ||
            $0 == 45 || $0 == 46 || $0 == 95
        }
    }

    static func openDirectory(_ url: URL) -> Int32? {
        url.withUnsafeFileSystemRepresentation { path in
            guard let path else { return nil }
            let fd = Darwin.open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
            return fd >= 0 ? fd : nil
        }
    }

    static func create(_ directory: Int32, basename: String) -> Creation {
        guard validBasename(basename) else { return .failed }
        return basename.withCString { name in
            let fd = Darwin.openat(directory, name, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, mode_t(0o600))
            if fd >= 0 { return .opened(fd) }
            return errno == EEXIST ? .collision : .failed
        }
    }

    static func write(_ file: Int32, _ block: Data) -> Bool {
        block.withUnsafeBytes { bytes in
            Darwin.write(file, bytes.baseAddress, bytes.count) == bytes.count // Sin retry en parcial/EINTR/error.
        }
    }

    static func identity(_ file: Int32) -> FileIdentity? {
        var info = stat()
        guard Darwin.fstat(file, &info) == 0 else { return nil }
        return FileIdentity(info)
    }

    static func matches(_ directory: Int32, basename: String, identity: FileIdentity) -> Bool {
        guard validBasename(basename) else { return false }
        return basename.withCString { name in
            var info = stat()
            guard Darwin.fstatat(directory, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else { return false }
            return FileIdentity(info) == identity
        }
    }

    static func close(_ fd: Int32) -> Bool { Darwin.close(fd) == 0 }
}

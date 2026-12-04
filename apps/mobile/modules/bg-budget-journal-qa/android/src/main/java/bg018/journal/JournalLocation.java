package bg018.journal;

import java.io.IOException;
import java.nio.file.DirectoryStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.GroupPrincipal;
import java.nio.file.attribute.PosixFileAttributes;
import java.nio.file.attribute.PosixFilePermissions;
import java.nio.file.attribute.UserPrincipal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** Filesystem checks shared by the Android candidate and the POSIX host harness. */
final class JournalLocation {
  private static final List<String> FILENAMES = Arrays.asList(
      "budget-creation.sqlite", "budget-creation.sqlite-journal",
      "budget-creation.sqlite-wal", "budget-creation.sqlite-shm");

  static final class Snapshot {
    final String dirname;
    final List<String> entries;
    final String identity;

    Snapshot(Path dirname, List<String> entries, String identity) {
      this.dirname = dirname.toString();
      this.entries = Collections.unmodifiableList(entries);
      this.identity = identity;
    }
  }

  static final class Unavailable extends IOException {
    Unavailable() { super("BG018_JOURNAL_LOCATION_UNAVAILABLE"); }
  }

  static Snapshot resolve(Path dataDir, Path noBackupDir, boolean create) throws Unavailable {
    try {
      if (!dataDir.isAbsolute() || !noBackupDir.isAbsolute() || noBackupDir.getParent() == null) {
        throw new Unavailable();
      }
      Path data = dataDir.toRealPath();
      Path root = data.resolve("no_backup");
      // Resolve only the OS-owned parent alias. Never follow the final no_backup component.
      if (!noBackupDir.getParent().toRealPath().resolve(noBackupDir.getFileName()).equals(root)) {
        throw new Unavailable();
      }
      PosixFileAttributes container = Files.readAttributes(data, PosixFileAttributes.class);
      UserPrincipal owner = container.owner();
      GroupPrincipal appGroup = container.group();
      BasicFileAttributes rootBefore = inspect(root, owner, true, appGroup);
      Path directory = root.resolve("BG018Journal");
      if (create) {
        Files.createDirectory(directory, PosixFilePermissions.asFileAttribute(
            PosixFilePermissions.fromString("rwx------")));
      }
      BasicFileAttributes directoryBefore = inspect(directory, owner, true, null);
      List<String> entries = new ArrayList<>();
      String identity = "";
      try (DirectoryStream<Path> listed = Files.newDirectoryStream(directory)) {
        for (Path path : listed) {
          String name = path.getFileName().toString();
          if (!FILENAMES.contains(name)) throw new Unavailable();
          BasicFileAttributes file = inspect(directory.resolve(name), owner, false, null);
          if ("budget-creation.sqlite".equals(name)) identity = file.fileKey().toString();
          entries.add(name);
        }
      }
      if (!rootBefore.fileKey().equals(inspect(root, owner, true, appGroup).fileKey())
          || !directoryBefore.fileKey().equals(inspect(directory, owner, true, null).fileKey())) {
        throw new Unavailable();
      }
      Collections.sort(entries);
      return new Snapshot(directory, entries, identity);
    } catch (IOException | RuntimeException error) {
      // Never pass paths or filesystem causes to a future bridge.
      throw new Unavailable();
    }
  }

  static BasicFileAttributes inspect(
      Path path, UserPrincipal owner, boolean directory, GroupPrincipal allowedGroup)
      throws IOException {
    LinkOption noFollow = LinkOption.NOFOLLOW_LINKS;
    PosixFileAttributes attributes = Files.readAttributes(path, PosixFileAttributes.class, noFollow);
    if (attributes.isSymbolicLink() || attributes.fileKey() == null
        || !(directory ? attributes.isDirectory() : attributes.isRegularFile())
        || !path.equals(path.toRealPath()) || !owner.equals(attributes.owner())) {
      throw new Unavailable();
    }
    Map<String, Object> unix = Files.readAttributes(path, "unix:mode,nlink", noFollow);
    if (!(unix.get("mode") instanceof Integer)) throw new Unavailable();
    int mode = (Integer) unix.get("mode");
    // ContextImpl creates no_backup with 0771; only its own app group may have write access.
    if ((mode & 0002) != 0 || ((mode & 0020) != 0 && !attributes.group().equals(allowedGroup))
        || (!directory && !Integer.valueOf(1).equals(unix.get("nlink")))) {
      throw new Unavailable();
    }
    return attributes;
  }
}

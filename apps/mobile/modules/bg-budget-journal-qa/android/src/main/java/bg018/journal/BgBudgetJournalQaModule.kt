package bg018.journal

import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.system.StructStat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.FileDescriptor
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.StandardOpenOption.CREATE_NEW
import java.nio.file.StandardOpenOption.WRITE
import java.nio.file.attribute.BasicFileAttributes
import java.nio.file.attribute.PosixFileAttributes

class BgBudgetJournalQaModule : Module() {
  private companion object {
    val admissionLock = Any()
  }

  override fun definition() = ModuleDefinition {
    Name("BgBudgetJournalQa")
    Function("isQaBuild") { try { qaContext(); true } catch (_: Exception) { false } }
    Function("canProvision") { checked { it.canProvision() } }
    Function("provision") { checked { it.provision().dto() } }
    Function("seal") { checked { it.seal() } }
    Function("resolve") { checked { it.resolve().dto() } }
    Function("consumeAckFault") { checked { it.consumeAckFault() } }
  }

  private fun JournalLocation.Snapshot.dto() = mapOf("dirname" to dirname, "entries" to entries, "identity" to identity)

  @Suppress("DEPRECATION")
  private fun qaContext(): Context {
    val context = appContext.reactContext?.applicationContext ?: throw JournalLocation.Unavailable()
    val info = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
    if (Build.VERSION.SDK_INT < 26 || context.isDeviceProtectedStorage ||
      context.packageName != "com.budgenerator.app.dev.journalqa" ||
      (info.flags and ApplicationInfo.FLAG_DEBUGGABLE) == 0 || info.metaData?.getBoolean("BG018JournalQA") != true
    ) throw JournalLocation.Unavailable()
    return context
  }

  private fun <T> checked(action: (Admission) -> T): T = try {
    synchronized(admissionLock) { action(Admission(qaContext())) }
  } catch (_: Exception) {
    throw JournalLocation.Unavailable()
  }
}

private class Admission(context: Context) {
  private val data = context.dataDir.toPath().toRealPath()
  private val noBackup = context.noBackupFilesDir.toPath()
  private val owner = Files.getOwner(data)
  private val group = Files.readAttributes(data, PosixFileAttributes::class.java).group()
  private val files = data.resolve("files")
  private val root = data.resolve("no_backup")
  private val ticketDir = root.resolve("BG018JournalTickets")
  private val freshName = "bg018-journal-qa-first-install"
  private val faultName = "bg018-journal-qa-drop-next-ack-a"
  private val issued = files.resolve("bg018-journal-qa-issued")
  private val ready = files.resolve("bg018-journal-qa-ready")
  private val proof = "BG018_JOURNAL_FRESH_INSTALL_V1".toByteArray(Charsets.UTF_8)

  init {
    // Let Context prepare only its standard app-owned parent, never the journal itself.
    if (context.filesDir.toPath().toRealPath() != files) throw JournalLocation.Unavailable()
    JournalLocation.inspect(files, owner, true, group)
  }

  private fun isUnused() = absent(issued) && absent(ready) && absent(root.resolve("BG018Journal"))

  fun canProvision(): Boolean = isUnused() && withTickets { fresh, _ -> fresh != null }

  fun provision(): JournalLocation.Snapshot = withTickets { fresh, _ ->
    if (fresh == null || !isUnused()) throw JournalLocation.Unavailable()
    writeProof(issued)
    fresh.consume()
    JournalLocation.resolve(data, noBackup, true)
  }

  fun seal() {
    if (!isProof(issued) || !JournalLocation.resolve(data, noBackup, false).entries.contains("budget-creation.sqlite"))
      throw JournalLocation.Unavailable()
    writeProof(ready)
  }

  fun resolve(): JournalLocation.Snapshot {
    if (!isProof(issued) || !isProof(ready)) throw JournalLocation.Unavailable()
    return JournalLocation.resolve(data, noBackup, false)
  }

  fun consumeAckFault(): Boolean {
    resolve()
    return withTickets { fresh, fault ->
      if (fresh != null) throw JournalLocation.Unavailable()
      fault?.consume()
      fault != null
    }
  }

  private data class TicketScope(val rootKey: Any, val directoryKey: Any, val names: Set<String>)

  private fun ticketScope(): TicketScope? {
    if (!noBackup.isAbsolute || noBackup.parent?.toRealPath()?.resolve(noBackup.fileName) != root)
      throw JournalLocation.Unavailable()
    val rootKey = JournalLocation.inspect(root, owner, true, group).fileKey()
    if (absent(ticketDir)) return null
    val directoryKey = JournalLocation.inspect(ticketDir, owner, true, null).fileKey()
    val stat = Os.lstat(ticketDir.toString())
    if (!OsConstants.S_ISDIR(stat.st_mode) || stat.st_uid != Os.getuid() || stat.st_mode and 0xFFF != 0x1C0)
      throw JournalLocation.Unavailable() // Exactly 0700, independently of root's trusted app group.
    val names = Files.newDirectoryStream(ticketDir).use { entries -> entries.map { it.fileName.toString() }.toSet() }
    if (names.any { it != freshName && it != faultName } ||
      JournalLocation.inspect(root, owner, true, group).fileKey() != rootKey ||
      JournalLocation.inspect(ticketDir, owner, true, null).fileKey() != directoryKey
    ) throw JournalLocation.Unavailable()
    return TicketScope(rootKey, directoryKey, names)
  }

  private fun <T> withTickets(action: (Ticket?, Ticket?) -> T): T {
    val scope = ticketScope() ?: return action(null, null)
    return withTicket(scope, freshName) { fresh ->
      withTicket(scope, faultName) { fault ->
        if (scope != ticketScope()) throw JournalLocation.Unavailable()
        // Verify all supplied proofs before a caller may mark or consume one of them.
        fresh?.verify()
        fault?.verify()
        action(fresh, fault)
      }
    }
  }

  private fun <T> withTicket(scope: TicketScope, name: String, action: (Ticket?) -> T): T {
    if (name !in scope.names) return action(null)
    val file = ticketDir.resolve(name)
    val before = Os.lstat(file.toString())
    checkProofStat(before)
    // O_NONBLOCK prevents waiting even if the entry changes to a FIFO between lstat and open.
    val fd = Os.open(file.toString(), OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or
      OsConstants.O_NONBLOCK or OsConstants.O_CLOEXEC, 0)
    try { return action(Ticket(scope, file, fd, before)) }
    finally { Os.close(fd) }
  }

  private fun checkProofStat(stat: StructStat) {
    if (!OsConstants.S_ISREG(stat.st_mode) || stat.st_uid != Os.getuid() ||
      stat.st_mode and 0xFFF != 0x180 || stat.st_nlink != 1L || stat.st_size != proof.size.toLong()
    ) throw JournalLocation.Unavailable() // Exactly 0600, one link, and bounded size.
  }

  private inner class Ticket(
    private val scope: TicketScope,
    private val file: Path,
    private val fd: FileDescriptor,
    private val before: StructStat,
  ) {
    private fun checkIdentity() {
      for (stat in listOf(Os.fstat(fd), Os.lstat(file.toString()))) {
        checkProofStat(stat)
        if (stat.st_dev != before.st_dev || stat.st_ino != before.st_ino)
          throw JournalLocation.Unavailable()
      }
    }

    fun verify() {
      checkIdentity()
      val bytes = ByteArray(proof.size + 1)
      var length = 0
      while (length < bytes.size) {
        val count = Os.pread(fd, bytes, length, bytes.size - length, length.toLong())
        if (count == 0) break
        length += count
      }
      if (length != proof.size || !bytes.copyOf(length).contentEquals(proof))
        throw JournalLocation.Unavailable()
      checkIdentity()
    }

    fun consume() {
      if (scope != ticketScope()) throw JournalLocation.Unavailable()
      verify()
      Files.delete(file)
      if (Os.fstat(fd).st_nlink != 0L) throw JournalLocation.Unavailable()
      try {
        Os.lstat(file.toString())
        throw JournalLocation.Unavailable()
      } catch (error: ErrnoException) {
        if (error.errno != OsConstants.ENOENT) throw error
      }
    }
  }

  private fun absent(path: Path): Boolean = try {
    Files.readAttributes(path, BasicFileAttributes::class.java, NOFOLLOW_LINKS)
    false
  } catch (_: NoSuchFileException) { true }

  private fun isProof(path: Path): Boolean = !absent(path) &&
    JournalLocation.inspect(path, owner, false, null).size() == proof.size.toLong() &&
    Files.readAllBytes(path).contentEquals(proof)

  private fun writeProof(path: Path) {
    FileChannel.open(path, CREATE_NEW, WRITE, NOFOLLOW_LINKS).use { channel ->
      val bytes = ByteBuffer.wrap(proof)
      while (bytes.hasRemaining()) if (channel.write(bytes) <= 0) throw JournalLocation.Unavailable()
      channel.force(true)
    }
  }
}

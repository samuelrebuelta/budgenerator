package com.budgenerator.bg018.share

import java.io.File
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.util.UUID

/**
 * Verified BC3 copies for the share sheet, only under app-private `cache/bc3-share/`.
 *
 * - `pending/<token>/`: written exclusively (never overwritten), forced to disk, read back and
 *   compared with the SHA-256 of the bytes handed in by JavaScript. Never exposed by the
 *   FileProvider. Tokens are one-shot and live only in this process.
 * - `shared/<token>/`: the only folder the FileProvider can serve. A copy moves here atomically
 *   right before the share intent is launched; it then belongs to the user's choice.
 *
 * [isolation] gives exact, durable evidence for the session authority: a pending copy that no
 * live token owns (e.g. left by a previous process) is deleted, and anything that cannot be
 * deleted makes the answer `unknown`.
 */
class Bc3ShareStore(private val cacheDir: File, private val now: () -> Long = System::currentTimeMillis) {
  private val root = File(cacheDir, ROOT)
  private val pendingRoot = File(root, PENDING)
  private val sharedRoot = File(root, SHARED)
  private val verified = HashMap<String, File>()

  @Synchronized
  fun prepare(basename: String, bytes: ByteArray, expectedSha256: String): String? {
    if (!isSafeBasename(basename) || !SHA256.matches(expectedSha256)) return null
    if (sha256(bytes) != expectedSha256) return null
    discardAll()
    pruneShared()
    val token = UUID.randomUUID().toString()
    val folder = File(pendingRoot, token)
    if (!folder.mkdirs()) return null
    val target = File(folder, basename)
    try {
      FileChannel.open(
        target.toPath(),
        StandardOpenOption.CREATE_NEW,
        StandardOpenOption.WRITE,
        LinkOption.NOFOLLOW_LINKS,
      ).use { channel ->
        val buffer = ByteBuffer.wrap(bytes)
        while (buffer.hasRemaining()) channel.write(buffer)
        channel.force(true)
      }
      val written = Files.readAllBytes(target.toPath())
      if (written.size != bytes.size || sha256(written) != expectedSha256) {
        folder.deleteRecursively()
        return null
      }
    } catch (_: Exception) {
      folder.deleteRecursively()
      return null
    }
    verified[token] = target
    return token
  }

  /**
   * One-shot hand-off: moves the verified copy to `shared/` and returns it for the share intent.
   * `null` if the token is unknown or the move fails (the pending copy is then deleted).
   */
  @Synchronized
  fun take(token: String): File? {
    val file = verified.remove(token) ?: return null
    val folder = file.parentFile ?: return null
    if (!file.isFile || folder.parentFile != pendingRoot) {
      folder.deleteRecursively()
      return null
    }
    if (!sharedRoot.isDirectory && !sharedRoot.mkdirs()) {
      folder.deleteRecursively()
      return null
    }
    val handedOff = File(sharedRoot, folder.name)
    if (!folder.renameTo(handedOff)) {
      folder.deleteRecursively()
      return null
    }
    handedOff.setLastModified(now())
    val shared = File(handedOff, file.name)
    return if (shared.isFile) shared else null
  }

  /** Before hand-off only: a copy that was never offered to another app is deleted. */
  @Synchronized
  fun discard(token: String): Boolean {
    val file = verified.remove(token) ?: return true
    return file.parentFile?.deleteRecursively() ?: false
  }

  @Synchronized
  fun discardAll(): Boolean {
    var ok = true
    for (token in verified.keys.toList()) ok = discard(token) && ok
    return ok
  }

  /** Removes a copy that failed to launch after [take]. */
  @Synchronized
  fun dropShared(file: File) {
    val folder = file.parentFile ?: return
    if (folder.parentFile == sharedRoot) folder.deleteRecursively()
  }

  /**
   * `clear`: no pending copy exists except those owned by a live token of this process (which the
   * JS fence discards). `unknown`: an orphan pending copy could not be removed.
   */
  @Synchronized
  fun isolation(): String {
    val live = verified.values.mapNotNull { it.parentFile?.name }.toSet()
    val entries = pendingRoot.listFiles() ?: return if (pendingRoot.exists()) UNKNOWN else CLEAR
    for (entry in entries) {
      if (entry.name in live) continue
      if (!entry.deleteRecursively()) return UNKNOWN
    }
    return CLEAR
  }

  /**
   * Handed-off copies stay readable for the receiving app while it runs; they are removed once
   * older than [HANDED_OFF_TTL_MS], on the next preparation. Never touched on sign-out.
   */
  private fun pruneShared() {
    val cutoff = now() - HANDED_OFF_TTL_MS
    sharedRoot.listFiles()?.forEach { folder ->
      if (folder.isDirectory && folder.lastModified() < cutoff) folder.deleteRecursively()
    }
  }

  companion object {
    const val ROOT = "bc3-share"
    const val PENDING = "pending"
    const val SHARED = "shared"
    const val CLEAR = "clear"
    const val UNKNOWN = "unknown"
    const val HANDED_OFF_TTL_MS = 60L * 60L * 1000L
    private val SHA256 = Regex("^[0-9a-f]{64}$")
    private val BASENAME = Regex("^[A-Za-z0-9][A-Za-z0-9 _.-]{0,99}\\.bc3$")

    fun isSafeBasename(name: String) = BASENAME.matches(name) && !name.contains("..")

    fun sha256(bytes: ByteArray): String =
      MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
  }
}

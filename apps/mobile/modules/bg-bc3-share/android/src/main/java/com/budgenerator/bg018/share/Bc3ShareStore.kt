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
 * Verified BC3 copies for the share sheet, only under `cache/bc3-share/<random>/`.
 * A copy is created exclusively (never overwritten), forced to disk, read back and compared with
 * the SHA-256 of the bytes handed in by JavaScript before it can be offered to another app.
 * Tokens are one-shot and live only in this process: nothing is resumed after a restart.
 */
class Bc3ShareStore(private val cacheDir: File, private val now: () -> Long = System::currentTimeMillis) {
  private val root = File(cacheDir, ROOT)
  private val verified = HashMap<String, File>()

  @Synchronized
  fun prepare(basename: String, bytes: ByteArray, expectedSha256: String): String? {
    if (!isSafeBasename(basename) || !SHA256.matches(expectedSha256)) return null
    if (sha256(bytes) != expectedSha256) return null
    discardAll()
    pruneHandedOff()
    val token = UUID.randomUUID().toString()
    val folder = File(root, token)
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

  /** One-shot: the caller hands this file to the share intent, or discards it. */
  @Synchronized
  fun take(token: String): File? {
    val file = verified.remove(token) ?: return null
    return if (file.isFile && file.parentFile?.parentFile == root) file else null
  }

  /** Before hand-off only: a copy that was never offered to another app is deleted. */
  @Synchronized
  fun discard(token: String): Boolean {
    val file = verified.remove(token) ?: return true
    return file.parentFile?.deleteRecursively() ?: false
  }

  @Synchronized
  fun discardAll() {
    for (token in verified.keys.toList()) discard(token)
  }

  /**
   * Handed-off copies stay readable for the receiving app while it runs; they are removed once
   * older than [HANDED_OFF_TTL_MS], on the next preparation. Never touched on sign-out.
   */
  private fun pruneHandedOff() {
    val cutoff = now() - HANDED_OFF_TTL_MS
    root.listFiles()?.forEach { folder ->
      if (folder.isDirectory && folder.lastModified() < cutoff) folder.deleteRecursively()
    }
  }

  companion object {
    const val ROOT = "bc3-share"
    const val HANDED_OFF_TTL_MS = 60L * 60L * 1000L
    private val SHA256 = Regex("^[0-9a-f]{64}$")
    private val BASENAME = Regex("^[A-Za-z0-9][A-Za-z0-9 _.-]{0,99}\\.bc3$")

    fun isSafeBasename(name: String) = BASENAME.matches(name) && !name.contains("..")

    fun sha256(bytes: ByteArray): String =
      MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
  }
}

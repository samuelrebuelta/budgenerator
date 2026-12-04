package com.budgenerator.bg018.downloads

import java.io.InputStream
import java.security.MessageDigest
import java.text.Normalizer
import java.util.UUID

internal data class VolumeSnapshot(val version: String, val generation: Long)
internal data class DownloadTarget(val path: String, val name: String)
internal data class DownloadRow(
  val id: Long,
  val owner: String,
  val path: String,
  val name: String,
  val pending: Int,
  val trashed: Int,
  val generation: Long,
  val size: Long,
)

internal interface DownloadSink {
  fun isEmptyRegular(): Boolean
  fun write(bytes: ByteArray, offset: Int, length: Int): Int
  fun close()
}

internal interface DownloadsDisk {
  val owner: String
  fun snapshot(): VolumeSnapshot
  fun insert(target: DownloadTarget): String?
  fun read(uri: String): DownloadRow?
  fun open(uri: String): DownloadSink?
  fun publish(uri: String, pending: DownloadRow): Int
  fun openFinal(uri: String): InputStream?
  fun deletePending(uri: String, pending: DownloadRow): Int
}

internal const val DOWNLOADS_MIN_API = 33
private const val MAX_BYTES = 40_000_000
private const val BLOCK_BYTES = 64 * 1024
private val component = Regex("[\\p{L}\\p{M}\\p{N} _.-]+")
private val exactItem = Regex("content://media/external_primary/downloads/([1-9][0-9]{0,18})")
internal fun itemId(uri: String): Long? = exactItem.matchEntire(uri)?.groupValues?.get(1)?.toLongOrNull()

private fun validComponent(value: String): Boolean =
  value.length in 1..100 && value.toByteArray(Charsets.UTF_8).size <= 100 &&
    value.first() !in ". " && value.last() !in ". " &&
    Normalizer.isNormalized(value, Normalizer.Form.NFC) && component.matches(value)

internal class DownloadsAuthority(private val nameId: () -> UUID = UUID::randomUUID) {
  class Owner { internal var destroyed = false }
  data class Choice(val token: String, val name: String)
  private data class Selection(val token: String, val requestedName: String, val target: DownloadTarget)
  private enum class Phase { RESERVED, WRITING, PUBLISHING, DRAINED, UNCONFIRMED }
  private class Lease(val owner: Owner, val id: String) {
    var phase = Phase.RESERVED
    var revoked = false
    var selection: Selection? = null
  }

  private val lock = Any()
  private var foregroundOwner: Owner? = null
  private var lease: Lease? = null
  private var fenced = false
  private var quarantined = false

  fun isAvailable(owner: Owner, api: Int): Boolean = synchronized(lock) {
    api >= DOWNLOADS_MIN_API && admitsLocked(owner)
  }

  private fun admitsLocked(owner: Owner): Boolean =
    foregroundOwner === owner && !owner.destroyed && !fenced && !quarantined &&
      lease?.let { it.revoked && it.phase == Phase.DRAINED } != false

  fun enterForeground(owner: Owner) = synchronized(lock) {
    if (owner.destroyed || fenced || quarantined) return@synchronized
    val previous = foregroundOwner
    if (previous !== owner) {
      lease?.takeIf { it.owner === previous }?.let(::revokeLocked)
      foregroundOwner = owner
    }
  }

  fun reserve(owner: Owner, api: Int): String? {
    if (api < DOWNLOADS_MIN_API) return null
    val id = UUID.randomUUID().toString()
    return synchronized(lock) {
      if (!admitsLocked(owner)) return null
      lease = Lease(owner, id)
      id
    }
  }

  fun choose(owner: Owner, id: String, subfolder: String, basename: String): Choice? {
    if (!validComponent(subfolder) || basename.length !in 5..104 || !basename.endsWith(".bc3")) return null
    val stem = basename.dropLast(4)
    if (!validComponent(stem)) return null
    val name = "$stem-${nameId().toString().replace("-", "")}.bc3"
    val token = UUID.randomUUID().toString()
    return synchronized(lock) {
      val current = exact(owner, id) ?: return null
      if (current.revoked || current.phase != Phase.RESERVED || current.selection != null) return null
      current.selection = Selection(token, basename, DownloadTarget("Download/$subfolder/", name))
      Choice(token, name)
    }
  }

  fun isCurrent(owner: Owner, id: String): Boolean = synchronized(lock) {
    !quarantined && exact(owner, id)?.let { !it.revoked } == true
  }

  fun revoke(owner: Owner, id: String): Boolean = synchronized(lock) {
    val current = exact(owner, id) ?: return false
    revokeLocked(current)
    true
  }

  fun revokeOwner(owner: Owner, destroy: Boolean = false) = synchronized(lock) {
    if (destroy) owner.destroyed = true
    if (foregroundOwner === owner) foregroundOwner = null
    lease?.takeIf { it.owner === owner }?.let(::revokeLocked)
  }

  fun retirement(owner: Owner, id: String): String = synchronized(lock) { retirementLocked(exact(owner, id)) }

  fun fence(): String = synchronized(lock) {
    fenced = true
    foregroundOwner = null
    lease?.let(::revokeLocked)
    processStatusLocked()
  }

  fun processStatus(): String = synchronized(lock) { processStatusLocked() }

  private fun processStatusLocked(): String = if (!fenced) "unknown" else retirementLocked(lease)

  private fun exact(owner: Owner, id: String): Lease? = lease?.takeIf { it.owner === owner && it.id == id }

  private fun retirementLocked(current: Lease?): String = when {
    current == null -> "unknown"
    current.phase == Phase.UNCONFIRMED -> "unconfirmed"
    current.phase == Phase.DRAINED -> "drained"
    current.revoked -> "revoked"
    else -> "unknown"
  }

  private fun revokeLocked(current: Lease) {
    current.revoked = true
    current.selection = null
    if (current.phase == Phase.RESERVED) current.phase = Phase.DRAINED
  }

  fun write(owner: Owner, id: String, token: String, basename: String, bytes: ByteArray, disk: DownloadsDisk): String {
    val (current, selection) = synchronized(lock) {
      val current = exact(owner, id) ?: return "revoked"
      val selection = current.selection ?: return "revoked"
      if (current.revoked || current.phase != Phase.RESERVED ||
        selection.token != token || selection.requestedName != basename
      ) return "revoked"
      current.selection = null
      current.phase = Phase.WRITING
      current to selection
    }
    var status = "cleanupUnconfirmed"
    try {
      status = if (bytes.size in 1..MAX_BYTES) save(current, selection.target, bytes, disk) else "failed"
      return status
    } finally {
      synchronized(lock) {
        current.phase = if (status == "cleanupUnconfirmed") Phase.UNCONFIRMED else Phase.DRAINED
        if (current.phase == Phase.UNCONFIRMED) quarantined = true
      }
    }
  }

  private fun canWrite(current: Lease): Boolean = synchronized(lock) {
    !current.revoked && current.phase == Phase.WRITING
  }

  // The competing revoke uses the same lock. No provider call takes place under it.
  private fun claimPublish(current: Lease): Boolean = synchronized(lock) {
    if (current.revoked || current.phase != Phase.WRITING) return false
    current.phase = Phase.PUBLISHING
    true
  }

  private fun save(current: Lease, target: DownloadTarget, bytes: ByteArray, disk: DownloadsDisk): String {
    if (!canWrite(current)) return "revoked"
    val expectedDigest = MessageDigest.getInstance("SHA-256").digest(bytes)
    val snapshot = attempt(disk::snapshot) ?: return "failed"
    if (snapshot.version.isEmpty() || snapshot.generation < 0) return "failed"
    if (!canWrite(current)) return "revoked"
    val uri = attempt { disk.insert(target) } ?: return "cleanupUnconfirmed"
    val id = itemId(uri) ?: return "cleanupUnconfirmed"
    val row = attempt { disk.read(uri) } ?: return "cleanupUnconfirmed"
    if (row.id != id || row.owner != disk.owner || row.path != target.path || row.name != target.name ||
      row.pending != 1 || row.trashed != 0 || row.generation <= snapshot.generation ||
      !sameVersion(disk, snapshot)
    ) return "cleanupUnconfirmed"

    fun pending(): DownloadRow? {
      val observed = attempt { disk.read(uri) } ?: return null
      return observed.takeIf { it == row.copy(size = it.size) && sameVersion(disk, snapshot) }
    }

    fun cleanup(status: String): String {
      val exact = pending() ?: return "cleanupUnconfirmed"
      if (attempt { disk.deletePending(uri, exact) } != 1) return "cleanupUnconfirmed"
      return if (attempt { disk.read(uri) == null } == true && sameVersion(disk, snapshot)) status else "cleanupUnconfirmed"
    }

    if (pending() == null) return "cleanupUnconfirmed"
    if (!canWrite(current)) return cleanup("revoked")
    val sink = attempt { disk.open(uri) } ?: return cleanup("failed")
    var offset = 0
    var closed = false
    var safe = false
    try {
      // Revalidate after opening, before the first byte. The write handle is never reopened.
      safe = attempt { sink.isEmptyRegular() } == true && pending() != null
      if (safe) {
        while (offset < bytes.size && canWrite(current)) {
          val length = minOf(BLOCK_BYTES, bytes.size - offset)
          val count = attempt { sink.write(bytes, offset, length) } ?: break
          if (count !in 1..length) break
          offset += count
        }
      }
    } finally {
      closed = attempt { sink.close(); true } == true
    }
    if (!closed || !safe) return "cleanupUnconfirmed"
    if (offset != bytes.size) return cleanup(if (canWrite(current)) "failed" else "revoked")

    val beforePublish = pending() ?: return "cleanupUnconfirmed"
    if (!claimPublish(current)) return cleanup("revoked")
    // From here even 0, an exception or an unexpected observation can be ambiguous.
    if (attempt { disk.publish(uri, beforePublish) } != 1) return "cleanupUnconfirmed"

    val final = row.copy(pending = 0, size = bytes.size.toLong())
    fun matchesFinal() = attempt { disk.read(uri) } == final && sameVersion(disk, snapshot)
    // Collection visibility can lag independently. Verify only the exact published item.
    if (!matchesFinal()) return "cleanupUnconfirmed"
    val verified = attempt {
      disk.openFinal(uri)?.use { matchesBytes(it, bytes.size, expectedDigest) }
    }
    return if (verified == true && matchesFinal()) "completed" else "cleanupUnconfirmed"
  }

  private fun matchesBytes(stream: InputStream, size: Int, expectedDigest: ByteArray): Boolean {
    val actual = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(minOf(BLOCK_BYTES, size))
    var remaining = size
    while (remaining > 0) {
      val length = minOf(buffer.size, remaining)
      val count = stream.read(buffer, 0, length)
      if (count !in 1..length) return false
      actual.update(buffer, 0, count)
      remaining -= count
    }
    return stream.read() == -1 && actual.digest().contentEquals(expectedDigest)
  }

  private fun sameVersion(disk: DownloadsDisk, snapshot: VolumeSnapshot): Boolean =
    attempt(disk::snapshot)?.version == snapshot.version

  private inline fun <T> attempt(operation: () -> T): T? = try {
    operation()
  } catch (_: Exception) {
    null
  }
}

package bg018.productjournal

import android.content.Context
import java.io.File
import java.nio.CharBuffer
import java.nio.charset.CharacterCodingException
import java.util.function.BooleanSupplier

/** Private native storage. Only an explicit invocation loads the binary, never Expo discovery. */
internal class ProductJournalStorage internal constructor(private val base: File) {
  enum class Installation { UNUSED, ISSUED, READY }
  enum class AccountState { ACTIVE, PENDING, PURGED, BLOCKED }
  enum class Reason { UNAVAILABLE, INVALID, MISSING, STALE, CONFLICT, OCCUPIED, UNCERTAIN }
  class Failure(val reason: Reason) : Exception("BG018_JOURNAL_STORAGE")
  data class Account(val epoch: Long, val state: AccountState)
  data class Lease(val uid: String, val epoch: Long)
  data class Slot(val revision: Long, val editable: String?, val hasPrepared: Boolean)
  sealed interface ExpectedAccount {
    data object Absent : ExpectedAccount
    data class ActiveEmpty(val epoch: Long, val generation: Long) : ExpectedAccount
    data class Purged(val epoch: Long) : ExpectedAccount
  }
  data class AdmissionReceipt(val epoch: Long, val generation: Long)
  class PreparedReceipt internal constructor(internal val lease: Lease, val generation: Long,
                                             val preparedGeneration: Long, internal val installation: String,
                                             private val bytes: ByteArray) {
    fun canonicalBytes(): ByteArray = bytes.copyOf()
  }
  enum class PurgeOutcome { PURGED, BLOCKED }
  class ExitScope internal constructor(internal val lease: Lease, internal val generation: Long,
                                       internal val installation: String)

  private val scope = Any()

  class NewPermission internal constructor(private val scope: Any, private var validate: (() -> Boolean)?) {
    internal fun consume(owner: Any): Boolean {
      if (scope !== owner) return false
      val action = synchronized(this) { validate.also { validate = null } }
      return try { action?.invoke() == true } catch (_: Exception) { false }
    }
  }

  class AdmissionPermission internal constructor(private val scope: Any, private val uid: String,
                                                 private val expected: ExpectedAccount,
                                                 private var validate: (() -> Boolean)?) {
    internal fun take(owner: Any, uid: String, expected: ExpectedAccount): (() -> Boolean)? {
      if (scope !== owner || this.uid != uid || this.expected != expected) return null
      return synchronized(this) { validate.also { validate = null } }
    }
  }

  /** The future trusted caller confirms the explicit New gesture and legacy absence. */
  fun permissionForNew(validate: () -> Boolean) = NewPermission(scope, validate)

  fun provision(permission: NewPermission) {
    if (!permission.consume(scope)) throw Failure(Reason.INVALID)
    try {
      System.loadLibrary("bg018_budget_journal_product")
      check(nativeProvision(encode(base.path, 4095)))
    } catch (_: LinkageError) { throw Failure(Reason.UNAVAILABLE) }
  }

  /** The future trusted authority supplies the gesture, current session and exact legacy absence verifier. */
  fun permissionForOrdinaryBudget(uid: String, expectedAccount: ExpectedAccount, validate: () -> Boolean) =
    AdmissionPermission(scope, uid, expectedAccount, validate)

  fun admitOrdinaryBudget(permission: AdmissionPermission, uid: String, expectedAccount: ExpectedAccount,
                         initialEditable: String): AdmissionReceipt {
    val validate = permission.take(scope, uid, expectedAccount) ?: throw Failure(Reason.INVALID)
    if (uid.trim() != uid) throw Failure(Reason.INVALID)
    val (state, epoch, generation) = when (expectedAccount) {
      ExpectedAccount.Absent -> Triple(0, 0L, 0L)
      is ExpectedAccount.ActiveEmpty -> Triple(1, expectedAccount.epoch, expectedAccount.generation)
      is ExpectedAccount.Purged -> Triple(2, expectedAccount.epoch, 0L)
    }
    val verifier = BooleanSupplier { try { validate() } catch (_: Exception) { false } }
    val data = LongArray(2)
    try {
      System.loadLibrary("bg018_budget_journal_product")
      check(nativeAdmitOrdinaryBudget(encode(base.path, 4095), verifier, encode(uid, 1500), state, epoch,
                                     generation, encode(initialEditable, EDITABLE_MAX), data))
      return AdmissionReceipt(data[0], data[1])
    } catch (_: LinkageError) { throw Failure(Reason.UNAVAILABLE) }
  }

  fun installation(): Installation {
    val result = invoke(0)
    return when (result.code) {
      1 -> Installation.UNUSED
      2 -> Installation.ISSUED
      else -> { check(result.code); Installation.READY }
    }
  }

  fun account(uid: String): Account? {
    val result = invoke(1, uid)
    if (result.code == 5) return null
    check(result.code)
    val state = AccountState.entries.getOrNull(result.data[0].toInt() - 1) ?: throw Failure(Reason.UNAVAILABLE)
    return Account(result.data[1], state)
  }

  fun slot(lease: Lease): Slot? {
    val bytes = ByteArray(EDITABLE_MAX + 1)
    val result = invoke(2, lease.uid, lease.epoch, output = bytes)
    if (result.code == 5) return null
    check(result.code)
    val length = result.data[3].toInt()
    val editable = if (length == 0) null else try {
      bytes.decodeToString(endIndex = length, throwOnInvalidSequence = true)
    } catch (_: CharacterCodingException) { throw Failure(Reason.UNAVAILABLE) }
    return Slot(result.data[2], editable, result.data[4] != 0L)
  }

  fun compareAndSetEditable(lease: Lease, revision: Long, editable: String?): Long {
    val bytes = editable?.let { encode(it, EDITABLE_MAX) }
    val result = invoke(3, lease.uid, lease.epoch, revision, bytes)
    check(result.code)
    return result.data[2]
  }

  /** Local durable receipt only. This operation never dispatches anything. */
  fun prepareDispatch(lease: Lease, generation: Long, canonical: ByteArray): PreparedReceipt {
    if (canonical.isEmpty() || canonical.size > ATTEMPT_MAX) throw Failure(Reason.INVALID)
    return receipt(4, lease, generation, canonical.copyOf()) ?: throw Failure(Reason.UNAVAILABLE)
  }

  fun readBack(lease: Lease, generation: Long): PreparedReceipt? = receipt(5, lease, generation, null)

  /** Invoke only after exact external confirmation. Discard never removes another editable draft. */
  fun markConfirmed(receipt: PreparedReceipt, currentGeneration: Long, discard: Boolean = false): Long {
    val result = invoke(6, receipt.lease.uid, receipt.lease.epoch, currentGeneration, attempt = receipt.canonicalBytes(),
                        installation = encode(receipt.installation, 36), preparedGeneration = receipt.preparedGeneration,
                        discard = discard)
    check(result.code)
    return result.data[2]
  }

  /** Capture the exact already-admitted exit; generation 0 means the slot must be absent. */
  fun captureExit(lease: Lease, generation: Long): ExitScope {
    val proof = ByteArray(36)
    val result = invoke(7, lease.uid, lease.epoch, generation, proof = proof)
    check(result.code)
    return ExitScope(lease, result.data[2], proof.decodeToString())
  }

  /** The trusted caller must fence its session before invoking this local purge. */
  fun purgeExiting(exit: ExitScope): PurgeOutcome {
    val result = invoke(8, exit.lease.uid, exit.lease.epoch, exit.generation,
                        installation = encode(exit.installation, 36))
    check(result.code)
    return when (result.data[0]) {
      3L -> PurgeOutcome.PURGED
      4L -> PurgeOutcome.BLOCKED
      else -> throw Failure(Reason.UNAVAILABLE)
    }
  }

  private fun receipt(operation: Int, lease: Lease, generation: Long, canonical: ByteArray?): PreparedReceipt? {
    val bytes = ByteArray((canonical?.size ?: ATTEMPT_MAX) + 1)
    val proof = ByteArray(36)
    val result = invoke(operation, lease.uid, lease.epoch, generation, output = bytes, attempt = canonical, proof = proof)
    if (operation == 5 && result.code == 5) return null
    check(result.code)
    return PreparedReceipt(lease, result.data[2], result.data[5], proof.decodeToString(), bytes.copyOf(result.data[3].toInt()))
  }

  private data class Result(val code: Int, val data: LongArray)

  private fun invoke(operation: Int, uid: String? = null, epoch: Long = 0, revision: Long = 0,
                     editable: ByteArray? = null, output: ByteArray? = null, attempt: ByteArray? = null,
                     installation: ByteArray? = null, preparedGeneration: Long = 0, discard: Boolean = false,
                     proof: ByteArray? = null): Result {
    if (uid != null && uid.trim() != uid) throw Failure(Reason.INVALID)
    val actor = uid?.let { encode(it, 1500) }
    val data = LongArray(6)
    return try {
      // System.loadLibrary is deliberately inside the call, not a companion initializer.
      System.loadLibrary("bg018_budget_journal_product")
      Result(nativeStorage(encode(base.path, 4095), operation, actor, epoch, revision, editable, data, output,
                           attempt, installation, preparedGeneration, discard, proof), data)
    } catch (_: LinkageError) { throw Failure(Reason.UNAVAILABLE) }
  }

  private external fun nativeStorage(base: ByteArray, operation: Int, uid: ByteArray?, epoch: Long,
                                     revision: Long, editable: ByteArray?, data: LongArray, output: ByteArray?,
                                     attempt: ByteArray?, installation: ByteArray?, preparedGeneration: Long,
                                     discard: Boolean, proof: ByteArray?): Int
  private external fun nativeProvision(base: ByteArray): Int
  private external fun nativeAdmitOrdinaryBudget(base: ByteArray, verifier: BooleanSupplier, uid: ByteArray,
                                                expectedState: Int, epoch: Long, generation: Long,
                                                editable: ByteArray, data: LongArray): Int

  private fun check(code: Int) {
    if (code != 0) throw Failure(when (code) {
      4 -> Reason.INVALID
      5 -> Reason.MISSING
      6 -> Reason.STALE
      7 -> Reason.CONFLICT
      8 -> Reason.OCCUPIED
      9 -> Reason.UNCERTAIN
      else -> Reason.UNAVAILABLE
    })
  }

  companion object {
    private const val EDITABLE_MAX = 256 * 1024
    private const val ATTEMPT_MAX = 6 * EDITABLE_MAX + 16384

    /** noBackupFilesDir's getter can create the directory; use the existing CE location only. */
    fun forContext(context: Context): ProductJournalStorage = try {
      if (context.isDeviceProtectedStorage) throw Failure(Reason.UNAVAILABLE)
      ProductJournalStorage(File(File(context.applicationInfo.dataDir).canonicalFile, "no_backup"))
    } catch (_: Exception) { throw Failure(Reason.UNAVAILABLE) }

    private fun encode(value: String, max: Int): ByteArray {
      if (value.length > max || '\u0000' in value) throw Failure(Reason.INVALID)
      return try {
        val data = Charsets.UTF_8.newEncoder().encode(CharBuffer.wrap(value))
        if (data.remaining() > max) throw Failure(Reason.INVALID)
        ByteArray(data.remaining()).also { data.get(it) }
      } catch (_: CharacterCodingException) { throw Failure(Reason.INVALID) }
    }
  }
}

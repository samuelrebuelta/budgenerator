package bg018.productjournal

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class BgBudgetJournalProductModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BgBudgetJournalProduct")
    productCapability()?.let { capability ->
      Function("provisionNew") {
        checked { capability.storage.provision(capability.storage.permissionForNew(capability.newIsAuthorized)) }
      }
      Function("readSlot") { uid: String, epoch: Double ->
        checked {
          capability.storage.slot(capability.active(uid, epoch))?.let {
            mapOf("generation" to it.revision.toDouble(), "editable" to it.editable, "hasPrepared" to it.hasPrepared)
          }
        }
      }
      Function("writeEditable") { uid: String, epoch: Double, generation: Double, editable: String? ->
        checked { capability.storage.compareAndSetEditable(capability.active(uid, epoch), exact(generation), editable).toDouble() }
      }
      Function("prepareDispatch") { uid: String, epoch: Double, generation: Double, canonical: String ->
        checked {
          capability.storage.prepareDispatch(capability.active(uid, epoch), exact(generation),
                                             canonical.encodeToByteArray(throwOnInvalidSequence = true)).dto()
        }
      }
      Function("readBack") { uid: String, epoch: Double, generation: Double ->
        checked { capability.storage.readBack(capability.active(uid, epoch), exact(generation))?.dto() }
      }
      Function("markConfirmed") { uid: String, epoch: Double, generation: Double, preparedGeneration: Double, canonical: String ->
        checked {
          val revision = exact(generation)
          val scope = capability.active(uid, epoch)
          val receipt = capability.storage.readBack(scope, revision) ?: throw Unavailable()
          if (receipt.preparedGeneration != exact(preparedGeneration) ||
              !receipt.canonicalBytes().contentEquals(canonical.encodeToByteArray(throwOnInvalidSequence = true)) ||
              !capability.confirmationIsAuthorized(scope, receipt)) throw Unavailable()
          capability.active(uid, epoch)
          capability.storage.markConfirmed(receipt, revision).toDouble()
        }
      }
      Function("purgeExiting") { uid: String, epoch: Double, generation: Double ->
        checked {
          val lease = ProductJournalStorage.Lease(uid, exact(epoch))
          val revision = exact(generation, allowZero = true)
          if (!capability.exitIsAuthorized(lease, revision)) throw Unavailable()
          val exit = capability.storage.captureExit(lease, revision)
          when (capability.storage.purgeExiting(exit)) {
            ProductJournalStorage.PurgeOutcome.PURGED -> "purged"
            ProductJournalStorage.PurgeOutcome.BLOCKED -> "blocked"
          }
        }
      }
    }
  }

  // Deliberately OFF. Discovery performs no context lookup, library load or disk operation.
  private fun productCapability(): ProductCapability? = null

  private class ProductCapability(
    val storage: ProductJournalStorage,
    val activeIsAuthorized: (ProductJournalStorage.Lease) -> Boolean,
    val newIsAuthorized: () -> Boolean,
    val confirmationIsAuthorized: (ProductJournalStorage.Lease, ProductJournalStorage.PreparedReceipt) -> Boolean,
    val exitIsAuthorized: (ProductJournalStorage.Lease, Long) -> Boolean,
  ) {
    fun active(uid: String, epoch: Double): ProductJournalStorage.Lease {
      val lease = ProductJournalStorage.Lease(uid, exact(epoch))
      if (!activeIsAuthorized(lease)) throw Unavailable()
      return lease
    }
  }

  private class Unavailable : Exception("BG018_PRODUCT_UNAVAILABLE")

  private companion object {
    fun exact(number: Double, allowZero: Boolean = false): Long {
      val value = number.toLong()
      if (number < (if (allowZero) 0.0 else 1.0) || number > 9_007_199_254_740_991.0 || value.toDouble() != number)
        throw Unavailable()
      return value
    }

    fun ProductJournalStorage.PreparedReceipt.dto() =
      mapOf("generation" to generation.toDouble(), "preparedGeneration" to preparedGeneration.toDouble(),
            "canonical" to canonicalBytes().decodeToString(throwOnInvalidSequence = true))

    fun <T> checked(action: () -> T): T = try { action() } catch (_: Exception) { throw Unavailable() }
  }
}

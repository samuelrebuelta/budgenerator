package bg018.productjournal

import java.io.File

fun main(args: Array<String>) {
  val unused = ProductJournalStorage(File(args[0]))
  val issued = ProductJournalStorage(File(args[1]))
  val ready = ProductJournalStorage(File(args[2]))
  check(unused.installation() == ProductJournalStorage.Installation.UNUSED)
  check(issued.installation() == ProductJournalStorage.Installation.ISSUED)
  fun rejects(reason: ProductJournalStorage.Reason, block: () -> Unit) {
    val error = runCatching(block).exceptionOrNull() as? ProductJournalStorage.Failure
    check(error?.reason == reason)
  }
  rejects(ProductJournalStorage.Reason.UNAVAILABLE) { issued.account("A") }
  check(ready.installation() == ProductJournalStorage.Installation.READY)
  check(ready.account("A") == ProductJournalStorage.Account(7, ProductJournalStorage.AccountState.ACTIVE))
  rejects(ProductJournalStorage.Reason.INVALID) { ready.account("\uD800") }
  rejects(ProductJournalStorage.Reason.INVALID) { ready.account("A\u0000B") }
  val lease = ProductJournalStorage.Lease("A", 7)
  val text = """{"id":"","revision":0,"number":0,"createdAt":"","updatedAt":"","document":{"name":"ñ🛠"}}"""
  check(ready.slot(lease)?.revision == 1L)
  check(ready.compareAndSetEditable(lease, 1, text) == 2L)
  check(ready.slot(lease) == ProductJournalStorage.Slot(2, text, false))
  rejects(ProductJournalStorage.Reason.CONFLICT) { ready.compareAndSetEditable(lease, 1, null) }
  rejects(ProductJournalStorage.Reason.OCCUPIED) {
    ready.compareAndSetEditable(ProductJournalStorage.Lease("B", 8), 1, null)
  }
  println("PASS: Kotlin/JVM host → JNI UTF-8 → same native SQLite read and CAS")
  val snapshot = text.replace("\"", "\\\"")
  val canonical = """{"uid":"A","draftKey":"budget","version":1,"phase":"prepared","attemptId":"kotlin-attempt","snapshot":"$snapshot","totalBudgetsCreatedBefore":2}""".encodeToByteArray()
  val receipt = ready.prepareDispatch(lease, 2, canonical)
  check(receipt.generation == 3L && receipt.preparedGeneration == 3L && receipt.canonicalBytes().contentEquals(canonical))
  val reopen = ProductJournalStorage(File(args[2]))
  check(reopen.readBack(lease, 3)?.canonicalBytes()?.contentEquals(canonical) == true)
  check(reopen.markConfirmed(receipt, 3) == 4L && reopen.readBack(lease, 4) == null)
  println("PASS: Kotlin exact UTF-8 prepared receipt, reopen and confirm")
  val b = ProductJournalStorage.Lease("B", 8)
  val exitB = reopen.captureExit(b, 1)
  check(reopen.purgeExiting(exitB) == ProductJournalStorage.PurgeOutcome.BLOCKED)
  check(reopen.slot(lease)?.revision == 4L)
  rejects(ProductJournalStorage.Reason.STALE) { reopen.captureExit(b, 1) }
  check(ready.purgeExiting(reopen.captureExit(lease, 4)) == ProductJournalStorage.PurgeOutcome.PURGED)
  println("PASS: Kotlin/JNI exact exit scopes return only blocked/purged; stale scope rejected")
  provisionHost(File(args[3]))
}

private fun provisionHost(base: File) {
  val storage = ProductJournalStorage(base)
  val other = ProductJournalStorage(base)
  fun invalid(block: () -> Unit) {
    check((runCatching(block).exceptionOrNull() as? ProductJournalStorage.Failure)?.reason ==
      ProductJournalStorage.Reason.INVALID)
  }
  var validations = 0
  val denied = storage.permissionForNew { validations++; false }
  invalid { storage.provision(denied) }
  invalid { storage.provision(denied) }
  check(validations == 1 && base.list()?.isEmpty() == true)
  lateinit var grant: ProductJournalStorage.NewPermission
  grant = storage.permissionForNew {
    validations++
    invalid { storage.provision(grant) }
    true
  }
  invalid { other.provision(grant) }
  check(validations == 1)
  storage.provision(grant)
  invalid { storage.provision(grant) }
  check(storage.installation() == ProductJournalStorage.Installation.READY && validations == 2)
  println("PASS: Kotlin permission denied/one-shot/reentrant/wrong scope; JNI provisions real SQLite")
  val uid = "fixture:ñ🛠"
  val initial = """{"id":"","revision":0,"number":0,"createdAt":"","updatedAt":"","document":{"name":"ñ🛠"}}"""
  val absent = ProductJournalStorage.ExpectedAccount.Absent
  lateinit var admission: ProductJournalStorage.AdmissionPermission
  admission = storage.permissionForOrdinaryBudget(uid, absent) {
    validations++
    invalid { storage.admitOrdinaryBudget(admission, uid, absent, initial) }
    true
  }
  invalid { other.admitOrdinaryBudget(admission, uid, absent, initial) }
  invalid { storage.admitOrdinaryBudget(admission, "wrong", absent, initial) }
  invalid { storage.admitOrdinaryBudget(admission, uid, ProductJournalStorage.ExpectedAccount.Purged(1), initial) }
  check(validations == 2)
  val admitted = storage.admitOrdinaryBudget(admission, uid, absent, initial)
  invalid { storage.admitOrdinaryBudget(admission, uid, absent, initial) }
  check(validations == 3 && admitted.epoch == 1L && admitted.generation == 1L)
  check(other.slot(ProductJournalStorage.Lease(uid, 1)) == ProductJournalStorage.Slot(1, initial, false))
  println("PASS: Kotlin/JNI private admission scopes UID, expectation and storage; one use and exact UTF-8 read-back")
}

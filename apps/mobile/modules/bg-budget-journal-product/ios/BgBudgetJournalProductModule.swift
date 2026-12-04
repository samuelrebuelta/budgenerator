import ExpoModulesCore
import Foundation

public final class BgBudgetJournalProductModule: Module {
  public func definition() -> ModuleDefinition {
    let name = Name("BgBudgetJournalProduct")
    guard let capability = Self.productCapability() else { return ModuleDefinitionBuilder.buildBlock(name) }
    return ModuleDefinitionBuilder.buildBlock(
      name,
      Function("provisionNew") {
        try Self.checked { try capability.storage.provision(capability.storage.permissionForNew(validating: capability.newIsAuthorized)) }
      },
      Function("readSlot") { (uid: String, epoch: Double) -> [String: Any]? in
        try Self.checked {
          guard let slot = try capability.storage.slot(capability.active(uid, epoch)) else { return nil }
          return ["generation": Double(slot.revision), "editable": slot.editable as Any? ?? NSNull(),
                  "hasPrepared": slot.hasPrepared]
        }
      },
      Function("writeEditable") { (uid: String, epoch: Double, generation: Double, editable: String?) -> Double in
        try Self.checked {
          Double(try capability.storage.compareAndSetEditable(capability.active(uid, epoch),
                 revision: Self.exact(generation), editable: editable))
        }
      },
      Function("prepareDispatch") { (uid: String, epoch: Double, generation: Double, canonical: String) in
        try Self.checked {
          try Self.dto(capability.storage.prepareDispatch(capability.active(uid, epoch),
                       generation: Self.exact(generation), canonical: Data(canonical.utf8)))
        }
      },
      Function("readBack") { (uid: String, epoch: Double, generation: Double) -> [String: Any]? in
        try Self.checked {
          try capability.storage.readBack(capability.active(uid, epoch), generation: Self.exact(generation)).map(Self.dto)
        }
      },
      Function("markConfirmed") { (uid: String, epoch: Double, generation: Double, preparedGeneration: Double, canonical: String) -> Double in
        try Self.checked {
          let scope = try capability.active(uid, epoch)
          let revision = try Self.exact(generation)
          guard let receipt = try capability.storage.readBack(scope, generation: revision),
                receipt.preparedGeneration == (try Self.exact(preparedGeneration)),
                receipt.canonicalBytes == Data(canonical.utf8),
                capability.confirmationIsAuthorized(scope, receipt) else { throw BridgeFailure.unavailable }
          _ = try capability.active(uid, epoch)
          return Double(try capability.storage.markConfirmed(receipt, currentGeneration: revision))
        }
      },
      Function("purgeExiting") { (uid: String, epoch: Double, generation: Double) -> String in
        try Self.checked {
          let scope = ProductJournalStorage.Lease(uid: uid, epoch: try Self.exact(epoch))
          let revision = try Self.exact(generation, allowZero: true)
          guard capability.exitIsAuthorized(scope, revision) else { throw BridgeFailure.unavailable }
          let exit = try capability.storage.captureExit(scope, generation: revision)
          return try capability.storage.purgeExiting(exit) == .blocked ? "blocked" : "purged"
        }
      }
    )
  }

  // Deliberately OFF. No build flag, JS value, context lookup, or storage access can mint it.
  private static func productCapability() -> ProductCapability? { nil }

  private enum BridgeFailure: Error { case unavailable }
  private struct ProductCapability {
    let storage: ProductJournalStorage
    let activeIsAuthorized: (ProductJournalStorage.Lease) -> Bool
    let newIsAuthorized: () -> Bool
    let confirmationIsAuthorized: (ProductJournalStorage.Lease, ProductJournalStorage.PreparedReceipt) -> Bool
    let exitIsAuthorized: (ProductJournalStorage.Lease, UInt64) -> Bool

    func active(_ uid: String, _ epoch: Double) throws -> ProductJournalStorage.Lease {
      let lease = ProductJournalStorage.Lease(uid: uid, epoch: try exact(epoch))
      guard activeIsAuthorized(lease) else { throw BridgeFailure.unavailable }
      return lease
    }
  }

  private static func exact(_ number: Double, allowZero: Bool = false) throws -> UInt64 {
    guard number >= (allowZero ? 0 : 1), number <= 9_007_199_254_740_991, let value = UInt64(exactly: number) else {
      throw BridgeFailure.unavailable
    }
    return value
  }

  private static func dto(_ receipt: ProductJournalStorage.PreparedReceipt) throws -> [String: Any] {
    guard let canonical = String(data: receipt.canonicalBytes, encoding: .utf8) else { throw BridgeFailure.unavailable }
    return ["generation": Double(receipt.generation), "preparedGeneration": Double(receipt.preparedGeneration),
            "canonical": canonical]
  }

  private static func checked<T>(_ action: () throws -> T) throws -> T {
    do { return try action() }
    catch { throw BridgeFailure.unavailable }
  }
}

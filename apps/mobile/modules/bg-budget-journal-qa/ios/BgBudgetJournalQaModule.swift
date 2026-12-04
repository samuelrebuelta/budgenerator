import ExpoModulesCore
import Foundation

public final class BgBudgetJournalQaModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BgBudgetJournalQa")
    Function("isQaBuild") { Self.isQaBuild() }
    Function("canProvision") { try Self.checked { try $0.canProvision() } }
    Function("provision") { try Self.checked { Self.dto(try $0.provision()) } }
    Function("seal") { try Self.checked { try $0.seal() } }
    Function("resolve") { try Self.checked { Self.dto(try $0.resolve()) } }
    Function("consumeAckFault") { try Self.checked { try $0.consumeAckFault() } }
  }

  private static func checked<T>(_ action: (JournalAdmission) throws -> T) throws -> T {
    do {
      guard isQaBuild() else { throw JournalLocation.Failure.unavailable }
      return try action(JournalAdmission(home: URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true)))
    } catch { throw JournalLocation.Failure.unavailable }
  }

  private static func isQaBuild() -> Bool {
    Bundle.main.bundleIdentifier == "com.budgenerator.app.dev.journalqa" &&
      Bundle.main.object(forInfoDictionaryKey: "BG018JournalQA") as? Bool == true
  }

  private static func dto(_ snapshot: JournalLocation.Snapshot) -> [String: Any] {
    ["dirname": snapshot.dirname, "entries": snapshot.entries, "identity": snapshot.identity ?? ""]
  }
}

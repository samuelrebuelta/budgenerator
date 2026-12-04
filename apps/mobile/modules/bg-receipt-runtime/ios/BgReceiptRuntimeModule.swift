import ExpoModulesCore
import Foundation

public final class BgReceiptRuntimeModule: Module {
    public func definition() -> ModuleDefinition {
        Name("BgReceiptRuntime")

        Function("readIdentity") { () -> [String: String]? in
            let bundle = Bundle.main
            let name = "main.jsbundle"
            let root = bundle.bundleURL
            guard
                let applicationId = bundle.bundleIdentifier,
                let source = bundle.url(forResource: "main", withExtension: "jsbundle"),
                source.absoluteString == root.appendingPathComponent(name, isDirectory: false).absoluteString,
                source.resolvingSymlinksInPath().path ==
                    root.resolvingSymlinksInPath().appendingPathComponent(name, isDirectory: false).path
            else { return nil }
            return ["applicationId": applicationId, "embeddedSourceURL": source.absoluteString]
        }
    }
}

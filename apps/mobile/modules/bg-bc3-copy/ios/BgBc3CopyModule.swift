import ExpoModulesCore
import UIKit

public final class BgBc3CopyModule: Module {
    private let owner = UUID()

    private static var copyEnabled: Bool {
        #if BG018_BC3_COPY_ENABLED
        true
        #else
        false
        #endif
    }

    public func definition() -> ModuleDefinition {
        let owner = self.owner
        let authority = CopyAuthority.shared

        Name("BgBc3Copy")

        Function("isCopyEnabled") { Self.copyEnabled && authority.allowsOpening() }

        Function("reserve") { () -> String? in
            guard Self.copyEnabled else { return nil }
            return authority.reserve(owner: owner)?.uuidString
        }

        Function("isCurrent") { (lease: String) -> Bool in
            guard let id = UUID(uuidString: lease) else { return false }
            return authority.isCurrent(owner: owner, id: id)
        }

        Function("revoke") { (lease: String) -> Bool in
            guard let id = UUID(uuidString: lease) else { return false }
            let ack = authority.revokeExact(owner: owner, id: id)
            Self.invalidate(owner: owner, id: ack.invalidate)
            return ack.accepted
        }

        Function("copyRetirementStatus") { (lease: String) -> String in
            guard let id = UUID(uuidString: lease) else { return CopyRetirementStatus.unknown.rawValue }
            return authority.retirementStatus(owner: owner, id: id).rawValue
        }

        Function("fenceCopyProcess") { () -> String in
            let fence = authority.fenceProcess()
            if let target = fence.invalidate { Self.invalidate(owner: target.owner, id: target.id) }
            return fence.status.rawValue
        }

        Function("processRetirementStatus") { () -> String in
            authority.processRetirementStatus().rawValue
        }

        OnAppEntersBackground { Self.invalidate(owner: owner, id: authority.revoke(owner: owner)) }
        OnDestroy { Self.invalidate(owner: owner, id: authority.revoke(owner: owner)) }

        AsyncFunction("choose") { [weak self] (lease: String, promise: Promise) in
            let context = self?.appContext
            MainActor.assumeIsolated {
                guard let id = UUID(uuidString: lease), authority.isCurrent(owner: owner, id: id) else {
                    promise.resolve(["status": "revoked"])
                    return
                }
                guard let presenter = context?.utilities?.currentViewController() else {
                    promise.resolve(["status": "denied"])
                    return
                }
                IOSFolderPort.shared.selectFolder(from: presenter, owner: owner, id: id) { result in
                    let value: [String: String] = switch result {
                    case let .selected(token): ["status": "selected", "token": token]
                    case .cancelled: ["status": "cancelled"]
                    case .denied: ["status": "denied"]
                    case .revoked: ["status": "revoked"]
                    }
                    promise.resolve(value)
                }
            }
        }.runOnQueue(.main)

        AsyncFunction("write") { (lease: String, token: String, basename: String, bytes: Data, promise: Promise) in
            MainActor.assumeIsolated {
                guard let id = UUID(uuidString: lease) else { promise.resolve(CopyResult.failed.rawValue); return }
                IOSFolderPort.shared.writeCopy(owner: owner, id: id, token: token, basename: basename, bytes: bytes) {
                    promise.resolve($0.rawValue)
                }
            }
        }.runOnQueue(.main)
    }

    private static func invalidate(owner: UUID, id: UUID?) {
        guard let id else { return }
        DispatchQueue.main.async { IOSFolderPort.shared.invalidate(owner: owner, id: id) }
    }
}

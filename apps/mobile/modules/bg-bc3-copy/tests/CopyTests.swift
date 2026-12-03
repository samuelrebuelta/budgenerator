import Foundation

private func expect(_ result: @autoclosure () -> Bool, _ label: String) {
    precondition(result(), label)
}

private final class Disk: CopyIO, @unchecked Sendable {
    var actions: [String] = []
    var bytes = Data()
    var creation = Creation.opened(2)
    var closeOK = true
    var writeOK = true
    var onWrite = {}

    func startScope() -> Bool { actions.append("scope+"); return true }
    func openDirectory() -> Int32? { actions.append("open"); return 1 }
    func create(_ directory: Int32) -> Creation { actions.append("create"); return creation }
    func identity(_ file: Int32) -> FolderPOSIX.FileIdentity? {
        actions.append("identity")
        return .init(device: 1, inode: 2)
    }
    func matches(_ directory: Int32, identity: FolderPOSIX.FileIdentity) -> Bool {
        actions.append("verify")
        return true
    }
    func write(_ file: Int32, _ block: Data) -> Bool {
        actions.append("write:\(block.count)")
        bytes.append(block)
        onWrite()
        return writeOK
    }
    func close(_ fd: Int32) -> Bool { actions.append("close:\(fd)"); return closeOK }
    func stopScope() { actions.append("scope-") }
}

@main struct CopyTests {
    @MainActor static func main() throws {
        if CommandLine.arguments.count == 3 {
            try ReviewTests.run(CommandLine.arguments[2], scratch: CommandLine.arguments[1])
            return
        }
        let a = UUID(), b = UUID()
        let gate = CopyAuthority()
        let flow = SelectionFlow<String>(gate.arbiter)
        let prePicker = gate.reserve(owner: a)!
        expect(gate.revoke(owner: b, id: prePicker) == nil, "owner ajeno no revoca")
        expect(gate.revoke(owner: a, id: prePicker) == prePicker, "revocación antes de presentar")
        expect(gate.claim(owner: a, id: prePicker) == nil, "lease revocado no presenta")
        let cancelled = gate.reserve(owner: a)!
        flow.request(cancelled, ticket: gate.claim(owner: a, id: cancelled)!)
        expect(flow.cancel(cancelled), "cancelar no genera token")
        expect(flow.picked(cancelled, destination: "synthetic") == nil, "callback tardío del picker sin token")
        gate.retire(owner: a, id: cancelled)
        _ = gate.revoke(owner: a, id: cancelled)

        var dismissal = PickerDismissal()
        let gesture = UUID(), forced = UUID()
        expect(dismissal.begin(gesture, required: false), "gesto interactivo")
        expect(!dismissal.begin(forced, required: true), "difiere el cierre durante el gesto")
        expect(dismissal.completed(gesture, cancelled: true, detached: false) == .dismissLater, "revocar durante gesto abortado fuerza cierre posterior")
        expect(!dismissal.acceptsCallbacks && dismissal.beginQueued(gesture, as: forced), "no acepta selección durante el cierre pendiente")
        expect(dismissal.completed(forced, cancelled: false, detached: true) == .closed, "cierre confirmado")

        let id = gate.reserve(owner: a)!
        let ticket = gate.claim(owner: a, id: id)!
        expect(gate.claim(owner: a, id: id) == nil, "una sola presentación por lease")
        flow.request(id, ticket: ticket)
        let token = flow.picked(id, destination: "synthetic")!
        expect(flow.take(UUID(), token: token) == nil, "token ligado al lease")
        expect(flow.take(id, token: token)?.destination == "synthetic", "consumo válido")
        expect(flow.take(id, token: token) == nil, "token de un uso")

        let payload = Data(repeating: 65, count: 65_538)
        let disk = Disk()
        disk.onWrite = {
            expect(gate.revoke(owner: a, id: id) == id, "revoca en un paso admitido")
            expect(!gate.isCurrent(owner: a, id: id), "revocación visible inmediatamente")
            expect(gate.retirementStatus(owner: a, id: id) == .revoked, "un bloque admitido no es drenaje")
            expect(gate.reserve(owner: b) == nil, "todavía no drenado")
        }
        expect(CopyEngine.run(gate.arbiter, ticket, disk, bytes: payload) == .revoked, "no hay éxito tardío")
        expect(disk.actions == ["scope+", "open", "create", "identity", "write:65536", "close:2", "close:1", "scope-"], "sin segundo bloque y con limpieza balanceada")
        flow.invalidate(id)
        expect(!flow.finish(id), "no publica resultado de flow invalidado")
        expect(gate.retirementStatus(owner: a, id: id) == .revoked, "drenó I/O; no hay ACK de MainActor")
        gate.retire(owner: a, id: id)
        expect(gate.retirementStatus(owner: a, id: id) == .drained, "retiro exacto confirmado")

        let next = gate.reserve(owner: b)!
        expect(gate.revoke(owner: a, id: id) == nil && gate.isCurrent(owner: b, id: next), "revocación obsoleta no toca B")
        let success = Disk()
        expect(CopyEngine.run(gate.arbiter, gate.claim(owner: b, id: next)!, success, bytes: payload) == .completed, "éxito tras cleanup")
        expect(success.bytes == payload && success.actions.contains("write:2"), "payload exacto por bloques")
        expect(success.actions.suffix(4) == ["close:2", "verify", "close:1", "scope-"], "comprobación después de cerrar archivo")
        gate.retire(owner: b, id: next)
        _ = gate.revoke(owner: b, id: next)

        let partial = gate.reserve(owner: a)!
        let short = Disk()
        short.writeOK = false
        expect(CopyEngine.run(gate.arbiter, gate.claim(owner: a, id: partial)!, short, bytes: payload) == .failed, "un write parcial no publica éxito")
        expect(short.actions == disk.actions, "sin reintento y limpieza en un parcial")
        gate.retire(owner: a, id: partial)
        _ = gate.revoke(owner: a, id: partial)

        let quarantined = gate.reserve(owner: a)!
        let failed = Disk()
        failed.closeOK = false
        expect(CopyEngine.run(gate.arbiter, gate.claim(owner: a, id: quarantined)!, failed, bytes: payload) == .cleanupUnconfirmed, "close incierto")
        gate.retire(owner: a, id: quarantined)
        _ = gate.revoke(owner: a)
        expect(gate.reserve(owner: b) == nil, "cambio de owner no elimina cuarentena")

        expect(!FolderPOSIX.validBasename("../escape.bc3") && !FolderPOSIX.validBasename("a\u{0}.bc3"), "sin path ni NUL")
        guard CommandLine.arguments.count == 2 else { preconditionFailure("indica el sandbox QA") }
        let tmp = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
            .appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: tmp) }
        let directory = FolderPOSIX.openDirectory(tmp)!
        defer { _ = FolderPOSIX.close(directory) }
        let name = "QA.bc3"
        guard case let .opened(fd) = FolderPOSIX.create(directory, basename: name) else {
            preconditionFailure("creación exclusiva inicial")
        }
        expect(FolderPOSIX.write(fd, payload), "write POSIX real")
        expect(FolderPOSIX.close(fd), "close POSIX real")
        guard case .collision = FolderPOSIX.create(directory, basename: name) else {
            preconditionFailure("la colisión no abre un descriptor")
        }
        let actual = try Data(contentsOf: tmp.appendingPathComponent(name))
        expect(actual == payload, "sentinel intacto")
        print("PASS authority, picker cancellation, token, chunks, revocation/drain, quarantine and exclusive POSIX")
    }
}

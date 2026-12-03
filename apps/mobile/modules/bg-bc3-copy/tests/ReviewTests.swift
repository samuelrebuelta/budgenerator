import Darwin
import Foundation

private struct LocalDisk: CopyIO {
    let url: URL
    let basename: String
    var afterFileClose: @Sendable () -> Void = {}

    // Fixture POSIX propia: no emula ni afirma un grant de Archivos.
    func startScope() -> Bool { true }
    func openDirectory() -> Int32? { FolderPOSIX.openDirectory(url) }
    func create(_ directory: Int32) -> Creation { FolderPOSIX.create(directory, basename: basename) }
    func identity(_ file: Int32) -> FolderPOSIX.FileIdentity? { FolderPOSIX.identity(file) }
    func matches(_ directory: Int32, identity: FolderPOSIX.FileIdentity) -> Bool {
        FolderPOSIX.matches(directory, basename: basename, identity: identity)
    }
    func write(_ file: Int32, _ block: Data) -> Bool { FolderPOSIX.write(file, block) }
    func close(_ fd: Int32) -> Bool {
        var info = stat()
        let isFile = Darwin.fstat(fd, &info) == 0 && info.st_mode & S_IFMT == S_IFREG
        let closed = FolderPOSIX.close(fd)
        if isFile && closed { afterFileClose() }
        return closed
    }
    func stopScope() {}
}

enum ReviewTests {
    @MainActor static func run(_ name: String, scratch: String) throws {
        switch name {
        case "identity": try identity(scratch)
        case "windows": windows()
        case "terminal-picker": terminalPicker()
        case "selection": selection()
        case "retirement": retirement()
        case "global-retirement": globalRetirement()
        case "admissions": admissions()
        default: preconditionFailure("test desconocido")
        }
        print("PASS review \(name)")
    }

    @MainActor private static func admissions() {
        let owner = UUID()
        let early = CopyAuthority()
        precondition(early.allowsOpening())
        let earlyID = early.reserve(owner: owner)!
        precondition(early.fenceProcess().status == .drained)
        precondition(!early.allowsOpening() && early.claim(owner: owner, id: earlyID) == nil)

        let presenter = CopyAuthority()
        let presented = presenter.reserve(owner: owner)!
        precondition(presenter.claim(owner: owner, id: presented) != nil)
        precondition(presenter.fenceProcess().status == .pending)
        precondition(!presenter.admit(.selection, owner: owner, id: presented))
        precondition(!presenter.admit(.token, owner: owner, id: presented))

        let selection = CopyAuthority()
        let id = selection.reserve(owner: owner)!
        let ticket = selection.claim(owner: owner, id: id)!
        let flow = SelectionFlow<String>(selection.arbiter)
        flow.request(id, ticket: ticket)
        precondition(!selection.admit(.worker, owner: owner, id: id), "worker no puede saltar picker/token")
        precondition(selection.admit(.selection, owner: owner, id: id))
        precondition(!selection.admit(.selection, owner: owner, id: id))
        precondition(selection.fenceProcess().status == .pending)
        let lateToken = flow.picked(id, destination: "synthetic")! // callback admitido antes de la cerca
        precondition(!selection.admit(.token, owner: owner, id: id), "el callback tardío no publica token")
        flow.invalidate(id)
        precondition(!flow.isPending(id, token: lateToken))
        selection.retire(owner: owner, id: id)
        precondition(selection.processRetirementStatus() == .drained && selection.reserve(owner: owner) == nil)

        let token = CopyAuthority()
        let tokenID = token.reserve(owner: owner)!
        precondition(token.claim(owner: owner, id: tokenID) != nil)
        precondition(token.admit(.selection, owner: owner, id: tokenID) && token.admit(.token, owner: owner, id: tokenID))
        precondition(!token.admit(.token, owner: owner, id: tokenID))
        precondition(token.fenceProcess().status == .pending)
        precondition(!token.admit(.worker, owner: owner, id: tokenID), "token admitido no autoriza take tras la cerca")

        let worker = CopyAuthority()
        let workerID = worker.reserve(owner: owner)!
        let workerTicket = worker.claim(owner: owner, id: workerID)!
        precondition(worker.admit(.selection, owner: owner, id: workerID) && worker.admit(.token, owner: owner, id: workerID))
        precondition(worker.admit(.worker, owner: owner, id: workerID))
        precondition(!worker.admit(.worker, owner: owner, id: workerID))
        precondition(worker.fenceProcess().status == .pending)
        precondition(!worker.arbiter.run(workerTicket, .acquire) { preconditionFailure("worker admitido no abre scope tras cerca") })
        precondition(worker.arbiter.cleanup(workerTicket, allBlocksWritten: false) { .released(success: true) } == .revoked)
        worker.retire(owner: owner, id: workerID)
        precondition(worker.processRetirementStatus() == .drained)
    }

    @MainActor private static func globalRetirement() {
        let a = UUID(), b = UUID()
        let fresh = CopyAuthority()
        precondition(fresh.fenceProcess().status == .unknown, "un proceso sin prueba positiva no acredita limpieza")
        precondition(fresh.processRetirementStatus() == .unknown && fresh.reserve(owner: a) == nil)

        let unacknowledged = CopyAuthority()
        precondition(unacknowledged.reserve(owner: a) != nil) // El resultado nunca llega a JS.
        precondition(unacknowledged.processRetirementStatus() == .unknown, "sin cerca no hay veredicto global")
        precondition(unacknowledged.fenceProcess().status == .drained, "confirma limpieza de una reserva sin recursos")
        precondition(unacknowledged.reserve(owner: b) == nil, "la cerca no reabre admisiones")
        // Simula un ledger incoherente: un ticket del árbitro sin reserva en la autoridad.
        let orphan = unacknowledged.arbiter.begin(uid: "bc3-copy")!
        precondition(unacknowledged.arbiter.cleanup(orphan, allBlocksWritten: false) { .unconfirmed } == .cleanupUnconfirmed)
        precondition(unacknowledged.processRetirementStatus() == .unknown, "un recibo anterior no cubre otro ticket en cuarentena")

        let gate = CopyAuthority()
        let id = gate.reserve(owner: a)!
        let ticket = gate.claim(owner: a, id: id)!
        let fence = gate.fenceProcess() // B no necesita conocer el lease de A.
        precondition(fence.status == .pending && fence.invalidate?.owner == a && fence.invalidate?.id == id)
        precondition(gate.fenceProcess().invalidate == nil, "reintento no duplica el retiro")
        precondition(!gate.arbiter.run(ticket, .acquire) { preconditionFailure("paso posterior a la cerca") })
        precondition(gate.retirementStatus(owner: b, id: id) == .unknown)
        precondition(gate.arbiter.cleanup(ticket, allBlocksWritten: false) {
            precondition(gate.processRetirementStatus() == .pending)
            return .released(success: true)
        } == .revoked)
        precondition(gate.processRetirementStatus() == .pending, "el callback MainActor aún no llegó")
        gate.retire(owner: b, id: id)
        precondition(gate.processRetirementStatus() == .pending, "otro runtime no confirma")
        gate.retire(owner: a, id: id)
        precondition(gate.processRetirementStatus() == .drained && gate.fenceProcess().status == .drained)
        precondition(gate.reserve(owner: b) == nil)

        let uncertain = CopyAuthority()
        let uncertainId = uncertain.reserve(owner: a)!
        let uncertainTicket = uncertain.claim(owner: a, id: uncertainId)!
        precondition(uncertain.fenceProcess().status == .pending)
        precondition(uncertain.arbiter.cleanup(uncertainTicket, allBlocksWritten: false) { .unconfirmed } == .cleanupUnconfirmed)
        precondition(uncertain.processRetirementStatus() == .unknown)
        uncertain.retire(owner: a, id: uncertainId)
        precondition(uncertain.fenceProcess().status == .unknown && uncertain.reserve(owner: b) == nil)
    }

    @MainActor private static func retirement() {
        let a = UUID(), b = UUID(), missing = UUID(), gate = CopyAuthority()
        precondition(gate.retirementStatus(owner: a, id: missing) == .unknown)
        precondition(!gate.revokeExact(owner: a, id: missing).accepted)
        let unused = gate.reserve(owner: a)!
        precondition(gate.retirementStatus(owner: a, id: unused) == .unknown, "todavía admite")
        precondition(!gate.revokeExact(owner: b, id: unused).accepted)
        precondition(gate.revokeExact(owner: a, id: unused).accepted)
        precondition(gate.retirementStatus(owner: a, id: unused) == .drained, "sin UI ni worker, limpieza exacta")
        precondition(gate.retirementStatus(owner: b, id: unused) == .unknown)
        let stale = gate.revokeExact(owner: a, id: unused)
        precondition(stale.accepted && stale.invalidate == nil, "ACK idempotente sin duplicar invalidación")

        let picking = gate.reserve(owner: a)!
        let flow = SelectionFlow<String>(gate.arbiter)
        let pickingTicket = gate.claim(owner: a, id: picking)!
        flow.request(picking, ticket: pickingTicket)
        let token = flow.picked(picking, destination: "synthetic")!
        _ = gate.revoke(owner: a) // OnDestroy/Background: nuevo runtime B no debe deducir drenaje.
        flow.invalidate(picking)
        precondition(!flow.isPending(picking, token: token))
        precondition(gate.arbiter.status(pickingTicket) == .drained)
        precondition(gate.retirementStatus(owner: a, id: picking) == .revoked)
        precondition(gate.retirementStatus(owner: b, id: picking) == .unknown && gate.reserve(owner: b) == nil)
        var dismiss = PickerDismissal()
        let attempt = UUID()
        precondition(dismiss.begin(attempt, required: true))
        precondition(dismiss.completed(attempt, cancelled: false, detached: false) == .ignore, "completion sin detach no retira")
        precondition(!dismiss.didDismiss(detached: false))
        precondition(gate.retirementStatus(owner: a, id: picking) == .revoked)
        precondition(dismiss.didDismiss(detached: true))
        gate.retire(owner: a, id: picking)
        precondition(gate.retirementStatus(owner: a, id: picking) == .drained)

        let running = gate.reserve(owner: b)!
        let ticket = gate.claim(owner: b, id: running)!
        precondition(gate.revokeExact(owner: b, id: running).accepted)
        let result = gate.arbiter.cleanup(ticket, allBlocksWritten: false) {
            precondition(gate.retirementStatus(owner: b, id: running) == .revoked, "sin bloquear en cleanup")
            return .released(success: true)
        }
        precondition(result == .revoked && gate.arbiter.status(ticket) == .drained)
        precondition(gate.retirementStatus(owner: b, id: running) == .revoked, "falta entrega del worker en main")
        gate.retire(owner: b, id: running)
        precondition(gate.retirementStatus(owner: b, id: running) == .drained)
        precondition(gate.retirementStatus(owner: a, id: picking) == .drained, "otro lease no destruye el recibo")

        let failed = gate.reserve(owner: b)!
        let failedTicket = gate.claim(owner: b, id: failed)!
        precondition(gate.revokeExact(owner: b, id: failed).accepted)
        precondition(gate.arbiter.cleanup(failedTicket, allBlocksWritten: false) { .unconfirmed } == .cleanupUnconfirmed)
        gate.retire(owner: b, id: failed)
        precondition(gate.retirementStatus(owner: b, id: failed) == .unknown, "close incierto nunca es drenaje")
        precondition(gate.revokeExact(owner: b, id: failed).accepted, "la cerca sigue confirmada")
        gate.retire(owner: b, id: running) // Callback obsoleto no libera la cuarentena de otro ticket.
        precondition(gate.reserve(owner: a) == nil && gate.retirementStatus(owner: a, id: failed) == .unknown)
    }

    private static func identity(_ scratch: String) throws {
        let folder = URL(fileURLWithPath: scratch, isDirectory: true).appendingPathComponent(UUID().uuidString)
        let fs = FileManager.default
        try fs.createDirectory(at: folder, withIntermediateDirectories: false)
        defer { try? fs.removeItem(at: folder) }
        let payload = Data("~V|SYNTHETIC|\r\n".utf8)
        func run(_ disk: LocalDisk) -> CopyResult {
            let arbiter = Arbiter(uid: "synthetic")
            return CopyEngine.run(arbiter, arbiter.begin(uid: "synthetic")!, disk, bytes: payload)
        }

        let normal = LocalDisk(url: folder, basename: "normal.bc3")
        precondition(run(normal) == .completed, "archivo regular intacto")
        precondition(run(normal) == .collision, "no sobrescribe el archivo regular")
        let sentinel = folder.appendingPathComponent(normal.basename)
        let link = folder.appendingPathComponent("link.bc3")
        try fs.createSymbolicLink(at: link, withDestinationURL: sentinel)
        precondition(run(LocalDisk(url: folder, basename: "link.bc3")) == .collision, "no sigue el symlink preexistente")
        let saved = try Data(contentsOf: sentinel)
        precondition(saved == payload, "sentinel intacto")

        let renamed = folder.appendingPathComponent("renamed.bc3")
        let parked = folder.appendingPathComponent("parked.bc3")
        precondition(run(LocalDisk(url: folder, basename: "renamed.bc3", afterFileClose: {
            try! FileManager.default.moveItem(at: renamed, to: parked)
            try! Data("replacement".utf8).write(to: renamed)
        })) == .failed, "un archivo reemplazado tras close no puede producir éxito")

        let gone = folder.appendingPathComponent("gone.bc3")
        precondition(run(LocalDisk(url: folder, basename: "gone.bc3", afterFileClose: {
            try! FileManager.default.removeItem(at: gone)
        })) == .failed, "un nombre eliminado tras close no puede producir éxito")

        let swapped = folder.appendingPathComponent("swapped.bc3")
        let moved = folder.appendingPathComponent("moved.bc3")
        precondition(run(LocalDisk(url: folder, basename: "swapped.bc3", afterFileClose: {
            try! FileManager.default.moveItem(at: swapped, to: moved)
            try! FileManager.default.createSymbolicLink(at: swapped, withDestinationURL: moved)
        })) == .failed, "no sigue ni siquiera un symlink al inode correcto")
    }

    @MainActor private static func windows() {
        let a = UUID(), b = UUID(), gate = CopyAuthority()
        let flow = SelectionFlow<String>(gate.arbiter)
        let picking = gate.reserve(owner: a)!
        let pickerTicket = gate.claim(owner: a, id: picking)!
        flow.request(picking, ticket: pickerTicket)
        precondition(gate.revoke(owner: a, id: picking) == picking && !gate.isCurrent(owner: a, id: picking))
        flow.invalidate(picking)
        precondition(gate.arbiter.status(pickerTicket) == .drained)
        precondition(gate.reserve(owner: b) == nil, "ventana 1: drenó el árbitro pero UIKit sigue cerrando")
        var dismiss = PickerDismissal()
        let attempt = UUID(), retry = UUID()
        precondition(dismiss.begin(attempt, required: true))
        precondition(dismiss.completed(attempt, cancelled: true, detached: false) == .dismissLater)
        precondition(gate.reserve(owner: b) == nil, "un gesto abortado no confirma cierre")
        precondition(dismiss.beginQueued(attempt, as: retry))
        precondition(dismiss.completed(retry, cancelled: false, detached: true) == .closed)
        gate.retire(owner: a, id: picking)

        let running = gate.reserve(owner: b)!
        let workerTicket = gate.claim(owner: b, id: running)!
        flow.request(running, ticket: workerTicket)
        let token = flow.picked(running, destination: "synthetic")!
        precondition(flow.take(running, token: token) != nil)
        gate.retire(owner: a, id: picking) // Callback duplicado de UIKit.
        precondition(gate.isCurrent(owner: b, id: running) && !gate.isCurrent(owner: a, id: picking))
        precondition(gate.revoke(owner: b, id: running) == running)
        precondition(!gate.isCurrent(owner: b, id: running))
        precondition(gate.reserve(owner: a) == nil, "no admite mientras el worker siga activo")
        flow.invalidate(running)
        precondition(gate.arbiter.cleanup(workerTicket, allBlocksWritten: false) { .released(success: true) } == .revoked)
        precondition(gate.arbiter.status(workerTicket) == .drained)
        precondition(gate.reserve(owner: a) == nil, "ventana 2: worker drenado, falta retirada en MainActor")
        precondition(!flow.finish(running))
        gate.retire(owner: b, id: running)
        let next = gate.reserve(owner: a)!
        gate.retire(owner: b, id: running) // Callback duplicado del worker.
        precondition(gate.isCurrent(owner: a, id: next) && !gate.isCurrent(owner: b, id: running))
        precondition(gate.revoke(owner: b, id: running) == nil)
    }

    @MainActor private static func terminalPicker() {
        var picker = PickerDismissal()
        precondition(!picker.didReceiveTerminalCallback(detached: true, hasTransition: false), "no llegó a presentarse")
        picker.observePresentation()
        precondition(!picker.didReceiveTerminalCallback(detached: false, hasTransition: false), "aún adjunto")
        precondition(!picker.didReceiveTerminalCallback(detached: true, hasTransition: true), "transición pendiente")
        precondition(picker.acceptsCallbacks)
        precondition(picker.didReceiveTerminalCallback(detached: true, hasTransition: false), "callback terminal ya separado")
        precondition(!picker.didReceiveTerminalCallback(detached: true, hasTransition: false), "delivery único")
        precondition(!picker.didDismiss(detached: true), "otro delegado no repite la entrega")

        let gate = CopyAuthority(), owner = UUID(), nextOwner = UUID()
        let id = gate.reserve(owner: owner)!
        let ticket = gate.claim(owner: owner, id: id)!
        let flow = SelectionFlow<String>(gate.arbiter)
        flow.request(id, ticket: ticket)
        var closingPicker = PickerDismissal()
        closingPicker.observePresentation()
        let attempt = UUID()
        precondition(closingPicker.begin(attempt, required: true))
        precondition(gate.revoke(owner: owner) == id)
        flow.invalidate(id)
        precondition(gate.retirementStatus(owner: owner, id: id) == .revoked && gate.reserve(owner: nextOwner) == nil)
        precondition(closingPicker.didReceiveTerminalCallback(detached: true, hasTransition: false))
        precondition(gate.retirementStatus(owner: owner, id: id) == .revoked, "la señal de UIKit no es el recibo")
        gate.retire(owner: owner, id: id)
        precondition(gate.retirementStatus(owner: owner, id: id) == .drained)
        precondition(closingPicker.completed(attempt, cancelled: false, detached: true) == .ignore)
        let next = gate.reserve(owner: nextOwner)!
        precondition(gate.isCurrent(owner: nextOwner, id: next))
        precondition(gate.retirementStatus(owner: nextOwner, id: id) == .unknown)
    }

    private static func selection() {
        let file = URL(fileURLWithPath: "/synthetic")
        var calls = 0
        let pick: (URL) -> String? = { _ in calls += 1; return "token" }
        precondition(PickerInput.resolve([], current: true, pick: pick) == .denied, "count inválido no es Cancelar")
        precondition(PickerInput.resolve([file, file], current: true, pick: pick) == .denied)
        precondition(PickerInput.resolve([URL(string: "https://example.invalid/synthetic")!], current: true, pick: pick) == .denied)
        precondition(PickerInput.resolve(nil, current: true, pick: pick) == .cancelled)
        precondition(PickerInput.resolve([], current: false, pick: pick) == .revoked)
        precondition(PickerInput.resolve(nil, current: false, pick: pick) == .revoked)
        precondition(calls == 0)
        precondition(PickerInput.resolve([file], current: true, pick: pick) == .selected(token: "token"))
        precondition(PickerInput.resolve([file], current: true, pick: { _ in nil }) == .denied)
    }
}

import Foundation

enum CopyRetirementStatus: String { case unknown, revoked, drained }
enum CopyProcessRetirementStatus: String { case unknown, pending, drained }

// Un árbitro por proceso, aun si se destruye y se vuelve a crear el runtime de Expo.
final class CopyAuthority: @unchecked Sendable {
    static let shared = CopyAuthority()

    enum Admission { case selection, token, worker }

    private enum Phase {
        case reserved, presenting, selecting, tokenOffered, running, retired, uncertain

        var ownedByMain: Bool {
            switch self {
            case .presenting, .selecting, .tokenOffered, .running: true
            default: false
            }
        }
    }

    private struct Reservation {
        let owner: UUID
        let id: UUID
        let ticket: Arbiter.Ticket
        var phase = Phase.reserved
        var revoked = false
    }

    private static let scope = "bc3-copy" // Namespace interno, no una identidad de usuario.
    let arbiter = Arbiter(uid: scope)
    private let lock = NSLock()
    private var reservation: Reservation?
    private var receipts: [(owner: UUID, id: UUID)] = []
    private static let maxReceipts = 64
    private var processFenced = false

    func allowsOpening() -> Bool { lock.withLock { !processFenced } }

    func reserve(owner: UUID) -> UUID? {
        lock.withLock {
            guard !processFenced, reservation == nil, let ticket = arbiter.begin(uid: Self.scope) else { return nil }
            let id = UUID()
            reservation = Reservation(owner: owner, id: id, ticket: ticket)
            return id
        }
    }

    func claim(owner: UUID, id: UUID) -> Arbiter.Ticket? {
        lock.withLock {
            guard !processFenced, let reservation, reservation.owner == owner, reservation.id == id,
                  reservation.phase == .reserved, !reservation.revoked else { return nil }
            self.reservation?.phase = .presenting
            return reservation.ticket
        }
    }

    // Solo concede el paso; nunca ejecuta UIKit, I/O ni callbacks bajo el lock.
    func admit(_ step: Admission, owner: UUID, id: UUID) -> Bool {
        lock.withLock {
            guard !processFenced, let reservation, reservation.owner == owner, reservation.id == id,
                  !reservation.revoked else { return false }
            let next: Phase
            switch (reservation.phase, step) {
            case (.presenting, .selection): next = .selecting
            case (.selecting, .token): next = .tokenOffered
            case (.tokenOffered, .worker): next = .running
            default: return false
            }
            self.reservation?.phase = next
            return true
        }
    }

    func isCurrent(owner: UUID, id: UUID) -> Bool {
        lock.withLock { reservation?.owner == owner && reservation?.id == id && reservation?.revoked == false }
    }

    func needsInvalidation(owner: UUID, id: UUID) -> Bool {
        lock.withLock { reservation?.owner == owner && reservation?.id == id && reservation?.revoked == true }
    }

    func retirementStatus(owner: UUID, id: UUID) -> CopyRetirementStatus {
        lock.withLock {
            if hasReceipt(owner: owner, id: id) { return .drained }
            guard let reservation, reservation.owner == owner, reservation.id == id else { return .unknown }
            return pendingRetirement(reservation) ? .revoked : .unknown
        }
    }

    // Cerca terminal del proceso, incluso sin lease JS y con reserve deshabilitado.
    func fenceProcess() -> (status: CopyProcessRetirementStatus, invalidate: (owner: UUID, id: UUID)?) {
        lock.withLock {
            processFenced = true
            var invalidate: (owner: UUID, id: UUID)?
            if let reservation, let id = revokeLocked(owner: reservation.owner, id: reservation.id).invalidate {
                invalidate = (reservation.owner, id)
            }
            return (processStatusLocked(), invalidate)
        }
    }

    func processRetirementStatus() -> CopyProcessRetirementStatus {
        lock.withLock { processStatusLocked() }
    }

    private func processStatusLocked() -> CopyProcessRetirementStatus {
        guard processFenced else { return .unknown }
        if let reservation { return pendingRetirement(reservation) ? .pending : .unknown }
        // Ni un proceso nuevo ni un ledger vacío acreditan la deuda de otra ejecución.
        return !receipts.isEmpty && arbiter.isIdleAfterRelease() ? .drained : .unknown
    }

    private func pendingRetirement(_ reservation: Reservation) -> Bool {
        guard reservation.revoked, reservation.phase.ownedByMain,
              let status = arbiter.status(reservation.ticket) else { return false }
        // Si el árbitro ya drenó, aún falta el ACK UIKit/worker en MainActor.
        return status == .revoked || status == .drained
    }

    // ACK de la cerca, no del drenaje. Solo el mismo runtime puede reintentar un lease conocido.
    func revokeExact(owner: UUID, id: UUID) -> (accepted: Bool, invalidate: UUID?) {
        lock.withLock { revokeLocked(owner: owner, id: id) }
    }

    // Background/destrucción no descartan la deuda: solo revocan y solicitan retiro en main.
    func revoke(owner: UUID, id: UUID? = nil) -> UUID? {
        lock.withLock { revokeLocked(owner: owner, id: id).invalidate }
    }

    // Solo después de que MainActor retire el picker/worker que reclamó el lease.
    @MainActor func retire(owner: UUID, id: UUID) {
        lock.withLock {
            guard let reservation, reservation.owner == owner, reservation.id == id, reservation.phase.ownedByMain else { return }
            guard arbiter.status(reservation.ticket) == .drained else {
                self.reservation?.phase = .uncertain
                return
            }
            if reservation.revoked { recordReceipt(reservation) }
            else { self.reservation?.phase = .retired }
        }
    }

    private func revokeLocked(owner: UUID, id: UUID?) -> (accepted: Bool, invalidate: UUID?) {
        guard let reservation, reservation.owner == owner, id == nil || reservation.id == id else {
            return (id.map { hasReceipt(owner: owner, id: $0) } ?? false, nil)
        }
        guard !reservation.revoked else { return (true, nil) }
        arbiter.revoke()
        self.reservation?.revoked = true
        switch reservation.phase {
        case .reserved:
            // Una reserva no reclamada no tiene picker, token, worker ni I/O.
            if arbiter.cleanup(reservation.ticket, allBlocksWritten: false, { .released(success: true) }) == .revoked {
                recordReceipt(reservation)
            } else {
                self.reservation?.phase = .uncertain
            }
        case .retired: recordReceipt(reservation)
        case .presenting, .selecting, .tokenOffered, .running, .uncertain: break
        }
        return (true, reservation.id)
    }

    private func hasReceipt(owner: UUID, id: UUID) -> Bool {
        receipts.contains { $0.owner == owner && $0.id == id }
    }

    // Solo se acotan recibos ya confirmados. Un recibo olvidado vuelve a unknown, nunca a drained.
    private func recordReceipt(_ reservation: Reservation) {
        if receipts.count == Self.maxReceipts { receipts.removeFirst() }
        receipts.append((reservation.owner, reservation.id))
        self.reservation = nil
    }
}

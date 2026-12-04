import Foundation

// El lock protege solo estado; nunca ejecuta callbacks o I/O.
final class Arbiter: @unchecked Sendable {
    struct Ticket: Equatable, Sendable {
        fileprivate let owner: UUID
        fileprivate let id: UUID
    }
    enum Status { case active, revoked, drained, uncertain }
    enum Step { case acquire, openDirectory, create, captureIdentity, writeBlock }
    enum Outcome: Equatable { case completed, revoked, failed, cleanupUnconfirmed }
    enum Release { case released(success: Bool), unconfirmed }

    private enum Phase {
        case ready, scoped, directoryOpened, opened, identified, wroteBlock, inFlight, failed, cleaning, quarantined

        func admits(_ step: Step) -> Bool {
            switch (self, step) {
            case (.ready, .acquire), (.scoped, .openDirectory), (.directoryOpened, .create),
                 (.opened, .captureIdentity), (.identified, .writeBlock), (.wroteBlock, .writeBlock): true
            default: false
            }
        }
    }

    private struct Job {
        let ticket: Ticket
        var revoked = false
        var phase = Phase.ready
    }

    private let owner = UUID()
    private let lock = NSLock()
    private var uid: String?
    private var stopped = false
    private var job: Job?
    private var lastReleased: Ticket?

    init(uid: String?) { self.uid = uid }

    func begin(uid: String) -> Ticket? {
        let ticket = Ticket(owner: owner, id: UUID())
        return lock.withLock {
            guard !stopped, self.uid == uid, job == nil else { return nil }
            job = Job(ticket: ticket)
            return ticket
        }
    }

    func status(_ ticket: Ticket) -> Status? {
        lock.withLock {
            guard ticket.owner == owner else { return nil }
            if lastReleased == ticket { return .drained }
            guard let job, job.ticket == ticket else { return nil }
            if job.phase == .quarantined { return .uncertain }
            return job.revoked ? .revoked : .active
        }
    }

    func isIdleAfterRelease() -> Bool {
        lock.withLock { job == nil && lastReleased != nil }
    }

    func setUID(_ uid: String?) {
        lock.withLock {
            guard !stopped, self.uid != uid else { return }
            self.uid = uid
            job?.revoked = true
        }
    }

    func revoke() { lock.withLock { job?.revoked = true } }

    func shutdown() {
        lock.withLock {
            stopped = true
            uid = nil
            job?.revoked = true
        }
    }

    // Reserva exactamente un paso. Un paso ya reservado puede terminar tras revoke.
    func run(_ ticket: Ticket, _ step: Step, _ io: () -> Bool) -> Bool {
        let admitted = lock.withLock {
            guard let job, job.ticket == ticket, !job.revoked, job.phase.admits(step) else { return false }
            self.job?.phase = .inFlight
            return true
        }
        guard admitted else { return false }

        let ok = io()
        return lock.withLock {
            if ok {
                job?.phase = switch step {
                case .acquire: .scoped
                case .openDirectory: .directoryOpened
                case .create: .opened
                case .captureIdentity: .identified
                case .writeBlock: .wroteBlock
                }
            } else {
                job?.phase = .failed
            }
            return ok && job?.revoked == false
        }
    }

    // Solo el dueño de la limpieza puede admitir la observación final, sin mantener el lock durante I/O.
    func observeFinalName(_ ticket: Ticket, _ io: () -> Bool) -> Bool {
        let admitted = lock.withLock { job?.ticket == ticket && job?.phase == .cleaning && job?.revoked == false }
        return admitted && io()
    }

    // El dueño de los recursos realiza close y stopScope aquí, incluso revocado.
    func cleanup(_ ticket: Ticket, allBlocksWritten: Bool, _ io: () -> Release) -> Outcome? {
        let eligibleForSuccess: Bool? = lock.withLock {
            guard let job, job.ticket == ticket else { return nil }
            switch job.phase {
            case .inFlight, .cleaning, .quarantined: return nil
            default:
                self.job?.phase = .cleaning
                return job.phase == .wroteBlock && allBlocksWritten
            }
        }
        guard let eligibleForSuccess else { return nil }

        let release = io()
        return lock.withLock {
            guard case let .released(success) = release else {
                job?.revoked = true
                job?.phase = .quarantined
                return .cleanupUnconfirmed
            }
            let wasRevoked = job?.revoked == true
            lastReleased = ticket
            job = nil
            if wasRevoked { return .revoked }
            return success && eligibleForSuccess ? .completed : .failed
        }
    }
}

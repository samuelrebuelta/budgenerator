import Foundation

struct PickerDismissal {
    enum Effect: Equatable { case ignore, reopen, dismissLater, closed }
    private enum State { case open, attempting(UUID, required: Bool), queued(UUID), closed }
    private var state = State.open
    private var wasPresented = false
    var acceptsCallbacks: Bool { if case .open = state { true } else { false } }

    mutating func observePresentation() { wasPresented = true }

    mutating func didReceiveTerminalCallback(detached: Bool, hasTransition: Bool) -> Bool {
        guard wasPresented, !hasTransition else { return false }
        return didDismiss(detached: detached)
    }

    mutating func begin(_ id: UUID, required: Bool) -> Bool {
        switch state {
        case .open:
            state = .attempting(id, required: required)
            return true
        case let .attempting(active, _):
            if required { state = .attempting(active, required: true) }
            return false
        case .queued, .closed: return false
        }
    }

    mutating func completed(_ id: UUID, cancelled: Bool, detached: Bool) -> Effect {
        guard case let .attempting(active, required) = state, active == id else { return .ignore }
        if !cancelled {
            guard detached else { return .ignore }
            state = .closed
            return .closed
        }
        if required { state = .queued(id); return .dismissLater }
        state = .open
        return .reopen
    }

    mutating func beginQueued(_ previous: UUID, as next: UUID) -> Bool {
        guard case let .queued(active) = state, active == previous else { return false }
        state = .attempting(next, required: true)
        return true
    }

    mutating func didDismiss(detached: Bool) -> Bool {
        guard detached else { return false }
        if case .closed = state { return false }
        state = .closed
        return true
    }
}

import Foundation

enum FolderSelection: Equatable {
    case selected(token: String)
    case cancelled, denied, revoked
}

// nil es un cierre sin selección; isFileURL no acredita el origen local.
enum PickerInput {
    static func resolve(_ urls: [URL]?, current: Bool, pick: (URL) -> String?) -> FolderSelection {
        guard current else { return .revoked }
        guard let urls else { return .cancelled }
        guard urls.count == 1, let url = urls.first, url.isFileURL, let token = pick(url) else {
            return .denied
        }
        return .selected(token: token)
    }
}

@MainActor final class SelectionFlow<Destination> {
    struct Work {
        let ticket: Arbiter.Ticket
        let destination: Destination
    }

    private struct Request {
        let id: UUID
        let ticket: Arbiter.Ticket
    }

    private enum State {
        case picking(Request)
        case chosen(Request, token: String, Destination)
        case running(Request, invalidated: Bool)
    }

    private let arbiter: Arbiter
    private var state: State?

    init(_ arbiter: Arbiter) { self.arbiter = arbiter }

    var idle: Bool { state == nil }

    func request(_ id: UUID, ticket: Arbiter.Ticket) {
        precondition(idle)
        state = .picking(Request(id: id, ticket: ticket))
    }

    func picked(_ id: UUID, destination: Destination) -> String? {
        guard case let .picking(request) = state, request.id == id else { return nil }
        let token = UUID().uuidString
        state = .chosen(request, token: token, destination)
        return token
    }

    func isPending(_ id: UUID, token: String) -> Bool {
        guard case let .chosen(request, pending, _) = state else { return false }
        return request.id == id && token == pending
    }

    func take(_ id: UUID, token: String) -> Work? {
        guard case let .chosen(request, pending, destination) = state, request.id == id, pending == token else { return nil }
        state = .running(request, invalidated: false)
        return Work(ticket: request.ticket, destination: destination)
    }

    func cancel(_ id: UUID) -> Bool {
        guard case let .picking(request) = state, request.id == id else { return false }
        invalidate(id)
        return true
    }

    func invalidate(_ id: UUID) {
        switch state {
        case let .picking(request), let .chosen(request, _, _):
            guard request.id == id else { return }
            state = nil
            _ = arbiter.cleanup(request.ticket, allBlocksWritten: false) { .released(success: true) }
        case let .running(request, _):
            guard request.id == id else { return }
            state = .running(request, invalidated: true)
        case nil: break
        }
    }

    func finish(_ id: UUID) -> Bool {
        guard case let .running(request, invalidated) = state, request.id == id else { return false }
        state = nil
        return !invalidated
    }
}

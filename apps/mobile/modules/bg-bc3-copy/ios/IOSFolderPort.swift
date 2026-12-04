import UIKit
import UniformTypeIdentifiers

private struct FolderIO: CopyIO {
    let url: URL
    let basename: String

    func startScope() -> Bool { url.startAccessingSecurityScopedResource() }
    func openDirectory() -> Int32? { FolderPOSIX.openDirectory(url) }
    func create(_ directory: Int32) -> Creation { FolderPOSIX.create(directory, basename: basename) }
    func identity(_ file: Int32) -> FolderPOSIX.FileIdentity? { FolderPOSIX.identity(file) }
    func matches(_ directory: Int32, identity: FolderPOSIX.FileIdentity) -> Bool {
        FolderPOSIX.matches(directory, basename: basename, identity: identity)
    }
    func write(_ file: Int32, _ block: Data) -> Bool { FolderPOSIX.write(file, block) }
    func close(_ fd: Int32) -> Bool { FolderPOSIX.close(fd) }
    func stopScope() { url.stopAccessingSecurityScopedResource() }
}

@MainActor final class IOSFolderPort: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
    static let shared = IOSFolderPort()

    private struct Picker {
        let owner: UUID
        let id: UUID
        let controller: UIDocumentPickerViewController
        weak var presenter: UIViewController?
        var dismissal = PickerDismissal()
        var resolve: ((FolderSelection) -> Void)?
        var selection = FolderSelection.cancelled
    }

    private let authority = CopyAuthority.shared
    private let flow = SelectionFlow<URL>(CopyAuthority.shared.arbiter)
    private let worker = DispatchQueue(label: "budgenerator.bc3.copy")
    private var picker: Picker?
    private var writing: (id: UUID, resolve: (CopyResult) -> Void)?

    private override init() { super.init() }

    // La autoridad ya revocó la admisión sin esperar a main. Aquí solo saldamos UI/promesas.
    func invalidate(owner: UUID, id: UUID) {
        guard authority.needsInvalidation(owner: owner, id: id) else { return }
        flow.invalidate(id)
        if let picker, picker.owner == owner, picker.id == id {
            self.picker?.resolve = nil
            self.picker?.selection = .revoked
            picker.resolve?(.revoked)
            dismissPicker(picker.controller)
        } else if flow.idle {
            authority.retire(owner: owner, id: id)
        }
        if let writing, writing.id == id {
            self.writing = nil
            writing.resolve(.revoked)
        }
    }

    func selectFolder(from presenter: UIViewController, owner: UUID, id: UUID,
                      resolve: @escaping (FolderSelection) -> Void) {
        guard authority.isCurrent(owner: owner, id: id) else { resolve(.revoked); return }
        guard picker == nil, flow.idle, presenter.viewIfLoaded?.window?.windowScene?.activationState == .foregroundActive,
              presenter.presentedViewController == nil, !presenter.isBeingDismissed else {
            resolve(authority.isCurrent(owner: owner, id: id) ? .denied : .revoked)
            return
        }

        let controller = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
        controller.allowsMultipleSelection = false
        controller.delegate = self
        guard let ticket = authority.claim(owner: owner, id: id) else {
            resolve(authority.isCurrent(owner: owner, id: id) ? .denied : .revoked)
            return
        }
        flow.request(id, ticket: ticket)
        if !authority.isCurrent(owner: owner, id: id) {
            flow.invalidate(id) // Aún no se entregó un presenter a UIKit.
            authority.retire(owner: owner, id: id)
            resolve(.revoked)
            return
        }
        picker = Picker(owner: owner, id: id, controller: controller, presenter: presenter, resolve: resolve)
        presenter.present(controller, animated: true) { [weak self, weak controller] in
            guard let controller else { return }
            self?.observePresentation(of: controller)
        }
        observePresentation(of: controller)
        controller.presentationController?.delegate = self
    }

    private func observePresentation(of controller: UIDocumentPickerViewController) {
        guard let picker, picker.controller === controller,
              controller.presentingViewController != nil || picker.presenter?.presentedViewController === controller ||
                  controller.viewIfLoaded?.window != nil else { return }
        self.picker?.dismissal.observePresentation()
    }

    func writeCopy(owner: UUID, id: UUID, token: String, basename: String, bytes: Data,
                   resolve: @escaping (CopyResult) -> Void) {
        guard authority.isCurrent(owner: owner, id: id) else { resolve(.revoked); return }
        guard picker == nil, writing == nil, flow.isPending(id, token: token),
              authority.admit(.worker, owner: owner, id: id), let work = flow.take(id, token: token) else {
            resolve(authority.isCurrent(owner: owner, id: id) ? .failed : .revoked)
            return
        }
        let arbiter = authority.arbiter, ticket = work.ticket
        guard FolderPOSIX.validBasename(basename), !bytes.isEmpty, bytes.count <= CopyEngine.maxBytes else {
            let outcome = arbiter.cleanup(ticket, allBlocksWritten: false) { .released(success: true) }
            _ = flow.finish(id)
            authority.retire(owner: owner, id: id)
            resolve(outcome == .revoked || !authority.isCurrent(owner: owner, id: id) ? .revoked : .failed)
            return
        }
        let disk = FolderIO(url: work.destination, basename: basename)
        writing = (id, resolve)
        worker.async { [weak self] in
            let result = CopyEngine.run(arbiter, ticket, disk, bytes: bytes)
            Task { @MainActor [weak self] in
                guard let self else { return }
                let finished = self.flow.finish(id)
                let writing = self.writing.flatMap { $0.id == id ? $0 : nil }
                if writing != nil { self.writing = nil }
                self.authority.retire(owner: owner, id: id)
                let current = finished && self.authority.isCurrent(owner: owner, id: id)
                writing?.resolve(current ? result : .revoked)
            }
        }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        receiveSelection(urls, from: controller)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        receiveSelection(nil, from: controller)
    }

    private func receiveSelection(_ urls: [URL]?, from controller: UIDocumentPickerViewController) {
        guard let picker, picker.controller === controller else { return }
        let acceptsSelection = picker.dismissal.acceptsCallbacks
        if acceptsSelection {
            let selection = PickerInput.resolve(urls, current: authority.isCurrent(owner: picker.owner, id: picker.id)) {
                guard authority.admit(.selection, owner: picker.owner, id: picker.id) else { return nil }
                return flow.picked(picker.id, destination: $0)
            }
            self.picker?.selection = selection
        }
        // Archivos puede entregar el callback terminal después de retirar la presentación.
        // Solo ese callback del picker presentado permite cerrar sin otro evento de UIKit.
        let hasTransition = controller.transitionCoordinator != nil || picker.presenter?.transitionCoordinator != nil
        if self.picker?.dismissal.didReceiveTerminalCallback(detached: isDetached(picker), hasTransition: hasTransition) == true {
            finishDismissal(controller)
        } else if acceptsSelection {
            dismissPicker(controller)
        }
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard let picker, picker.controller === presentationController.presentedViewController,
              self.picker?.dismissal.didDismiss(detached: isDetached(picker)) == true else { return }
        finishDismissal(picker.controller)
    }

    func presentationControllerWillDismiss(_ presentationController: UIPresentationController) {
        guard let controller = picker?.controller, controller === presentationController.presentedViewController,
              let transition = controller.transitionCoordinator, transition.isInteractive else { return }
        let attempt = UUID()
        guard picker?.dismissal.begin(attempt, required: false) == true else { return }
        if !observeDismissal(transition, controller, attempt) {
            dismissalCompleted(controller, attempt, cancelled: true)
        }
    }

    private func dismissPicker(_ controller: UIDocumentPickerViewController) {
        guard picker?.controller === controller else { return }
        let attempt = UUID()
        guard picker?.dismissal.begin(attempt, required: true) == true else { return }
        performDismissal(controller, attempt)
    }

    private func performDismissal(_ controller: UIDocumentPickerViewController, _ attempt: UUID) {
        // UIDocumentPicker puede estar ya en su transición de cierre al llamar al delegate.
        if controller.isBeingDismissed {
            if let transition = controller.transitionCoordinator {
                _ = observeDismissal(transition, controller, attempt)
            }
            // Si no se puede observar, solo el delegate puede confirmar el cierre.
            return
        }
        // Sin una presentación observable no fabricamos un evento de cierre.
        guard controller.presentingViewController != nil || picker?.presenter?.presentedViewController === controller else { return }
        controller.dismiss(animated: true) { [weak self, weak controller] in
            guard let controller else { return }
            self?.dismissalCompleted(controller, attempt, cancelled: false)
        }
    }

    private func observeDismissal(_ transition: UIViewControllerTransitionCoordinator,
                                  _ controller: UIDocumentPickerViewController, _ attempt: UUID) -> Bool {
        transition.animate(alongsideTransition: nil, completion: { [weak self, weak controller] context in
            guard let controller else { return }
            self?.dismissalCompleted(controller, attempt, cancelled: context.isCancelled)
        })
    }

    private func dismissalCompleted(_ controller: UIDocumentPickerViewController, _ attempt: UUID, cancelled: Bool) {
        guard let picker, picker.controller === controller else { return }
        switch self.picker?.dismissal.completed(attempt, cancelled: cancelled, detached: isDetached(picker)) {
        case .closed: finishDismissal(controller)
        case .dismissLater:
            // No llamar a UIKit de forma reentrante desde el completion del gesto abortado.
            DispatchQueue.main.async { [weak self, weak controller] in
                guard let self, let controller, self.picker?.controller === controller else { return }
                let next = UUID()
                guard self.picker?.dismissal.beginQueued(attempt, as: next) == true else { return }
                self.performDismissal(controller, next)
            }
        default: break
        }
    }

    private func isDetached(_ picker: Picker) -> Bool {
        let controller = picker.controller
        return !controller.isBeingPresented && !controller.isBeingDismissed &&
            controller.presentingViewController == nil && controller.viewIfLoaded?.window == nil &&
            picker.presenter?.presentedViewController !== controller
    }

    private func finishDismissal(_ controller: UIDocumentPickerViewController) {
        guard let picker, picker.controller === controller else { return }
        self.picker = nil
        guard authority.isCurrent(owner: picker.owner, id: picker.id) else {
            flow.invalidate(picker.id)
            authority.retire(owner: picker.owner, id: picker.id)
            picker.resolve?(.revoked)
            return
        }
        if case let .selected(token) = picker.selection, flow.isPending(picker.id, token: token),
           authority.admit(.token, owner: picker.owner, id: picker.id), authority.isCurrent(owner: picker.owner, id: picker.id) {
            picker.resolve?(.selected(token: token))
        } else {
            let cancelled = flow.cancel(picker.id)
            flow.invalidate(picker.id) // También retira un token elegido pero ya revocado.
            authority.retire(owner: picker.owner, id: picker.id)
            let current = authority.isCurrent(owner: picker.owner, id: picker.id)
            picker.resolve?(current ? (cancelled && picker.selection == .cancelled ? .cancelled : .denied) : .revoked)
        }
    }
}

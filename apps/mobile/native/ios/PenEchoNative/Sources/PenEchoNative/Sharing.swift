import Capacitor
import UIKit
import UniformTypeIdentifiers

/// The Share Sheet, the document picker (import), Save to Files (export) and "show in Files".
final class SharingPresenter: NSObject, UIDocumentPickerDelegate {
    private let storage: Storage
    private let presenter: () -> UIViewController?
    private var pickCall: CAPPluginCall?
    private var exportCall: CAPPluginCall?

    init(storage: Storage, presenter: @escaping () -> UIViewController?) {
        self.storage = storage
        self.presenter = presenter
    }

    // MARK: Share Sheet

    func share(_ call: CAPPluginCall) {
        var items: [Any] = []
        do {
            for entry in call.getArray("paths", JSObject.self) ?? [] {
                let root = try storage.root(from: entry["root"] as? String)
                let url = try storage.resolve(root, entry["path"] as? String, allowEmpty: false)
                guard FileManager.default.fileExists(atPath: url.path) else {
                    throw Storage.Failure(code: "ENOENT", message: "file not found")
                }
                items.append(url)
            }
        } catch let failure as Storage.Failure {
            call.reject(failure.message, failure.code)
            return
        } catch {
            call.reject(error.localizedDescription, "failed", error)
            return
        }
        if let urlString = call.getString("url"), let url = URL(string: urlString) { items.append(url) }
        if let text = call.getString("text"), !text.isEmpty { items.append(text) }
        guard !items.isEmpty else {
            call.reject("Nothing to share", "EINVAL")
            return
        }
        DispatchQueue.main.async {
            guard let host = self.presenter() else {
                call.reject("No window to present from", "failed")
                return
            }
            let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
            // On iPad the sheet is a popover: anchor it to the top-right of the window (the Share button), or to the
            // rectangle the web layer passes (x, y, width, height in points).
            if let popover = controller.popoverPresentationController {
                let bounds = host.view.bounds
                let top = host.view.safeAreaInsets.top
                var rect = CGRect(x: bounds.maxX - 56, y: top + 3, width: 44, height: 44)
                if let x = call.getDouble("x"), let y = call.getDouble("y") {
                    rect = CGRect(x: x, y: y, width: call.getDouble("width") ?? 44, height: call.getDouble("height") ?? 44)
                }
                popover.sourceView = host.view
                popover.sourceRect = rect
                popover.permittedArrowDirections = [.up, .right]
            }
            controller.completionWithItemsHandler = { activity, completed, _, error in
                if let error {
                    call.reject(error.localizedDescription, "failed", error)
                } else {
                    call.resolve(["completed": completed, "activity": activity?.rawValue ?? ""])
                }
            }
            host.present(controller, animated: true)
        }
    }

    // MARK: Import

    func pickFiles(_ call: CAPPluginCall) {
        let kinds = call.getArray("types", String.self) ?? ["any"]
        var types: [UTType] = []
        if kinds.contains("pdf") { types.append(.pdf) }
        if kinds.contains("image") { types.append(.image) }
        if types.isEmpty || kinds.contains("any") { types = [.item] }
        DispatchQueue.main.async {
            guard self.pickCall == nil, let host = self.presenter() else {
                call.reject(self.pickCall == nil ? "No window to present from" : "A file picker is already open", self.pickCall == nil ? "failed" : "busy")
                return
            }
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
            picker.allowsMultipleSelection = call.getBool("multiple") ?? false
            picker.delegate = self
            self.pickCall = call
            host.present(picker, animated: true)
        }
    }

    // MARK: Export (Save to Files)

    func exportFile(_ call: CAPPluginCall) {
        let url: URL
        do {
            let root = try storage.root(from: call.getString("root"))
            url = try storage.resolve(root, call.getString("path"), allowEmpty: false)
            guard FileManager.default.fileExists(atPath: url.path) else {
                throw Storage.Failure(code: "ENOENT", message: "file not found")
            }
        } catch let failure as Storage.Failure {
            call.reject(failure.message, failure.code)
            return
        } catch {
            call.reject(error.localizedDescription, "failed", error)
            return
        }
        DispatchQueue.main.async {
            guard self.exportCall == nil, let host = self.presenter() else {
                call.reject(self.exportCall == nil ? "No window to present from" : "Save to Files is already open", self.exportCall == nil ? "failed" : "busy")
                return
            }
            let picker = UIDocumentPickerViewController(forExporting: [url], asCopy: true)
            picker.delegate = self
            self.exportCall = call
            host.present(picker, animated: true)
        }
    }

    // MARK: Show in Files

    func openInFiles(_ call: CAPPluginCall) {
        let target: URL
        do {
            let root = try storage.root(from: call.getString("root"))
            target = try storage.resolve(root, call.getString("path"))
        } catch let failure as Storage.Failure {
            call.reject(failure.message, failure.code)
            return
        } catch {
            call.reject(error.localizedDescription, "failed", error)
            return
        }
        // `shareddocuments://<absolute path>` opens the Files app at that folder (or file).
        var components = URLComponents()
        components.scheme = "shareddocuments"
        components.host = ""
        components.path = target.path
        DispatchQueue.main.async {
            guard let url = components.url else {
                call.reject("Could not build the Files link", "failed")
                return
            }
            UIApplication.shared.open(url, options: [:]) { opened in
                call.resolve(["opened": opened])
            }
        }
    }

    // MARK: UIDocumentPickerDelegate

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        if let call = exportCall {
            exportCall = nil
            call.resolve(["exported": true])
            return
        }
        guard let call = pickCall else { return }
        pickCall = nil
        let fm = FileManager.default
        let imports = storage.cacheURL.appendingPathComponent("imports", isDirectory: true)
        var files: [[String: Any]] = []
        for url in urls {
            let name = Storage.safeName(url.lastPathComponent)
            let id = UUID().uuidString.lowercased()
            let folder = imports.appendingPathComponent(id, isDirectory: true)
            let destination = folder.appendingPathComponent(name)
            do {
                try fm.createDirectory(at: folder, withIntermediateDirectories: true)
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                try fm.copyItem(at: url, to: destination)
                let size = ((try? fm.attributesOfItem(atPath: destination.path))?[.size] as? NSNumber)?.intValue ?? 0
                files.append([
                    "root": "cache",
                    "path": "imports/\(id)/\(name)",
                    "name": name,
                    "size": size,
                    "type": Self.mimeType(for: destination),
                ])
            } catch {
                try? fm.removeItem(at: folder)
            }
        }
        call.resolve(["files": files])
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        if let call = exportCall {
            exportCall = nil
            call.resolve(["exported": false])
        } else if let call = pickCall {
            pickCall = nil
            call.resolve(["files": []])
        }
    }

    static func mimeType(for url: URL) -> String {
        UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
    }
}

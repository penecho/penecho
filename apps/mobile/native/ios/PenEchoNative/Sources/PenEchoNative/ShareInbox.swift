import Foundation
import UniformTypeIdentifiers

/// What the Share extension, and "Open in PenEcho" from Files, hand to the app.
///
/// The extension writes one folder per item into the App Group container:
///     <group>/inbox/<id>/manifest.json   { id, kind, name, createdAt, type?, url?, text?, file?, project? }
///     <group>/inbox/<id>/<file>          the PDF, image or document itself (when `file` is set)
/// `scan()` moves every such folder into Library/Caches/PenEcho/inbox/<id>/ (the cache root) so the web layer reads it
/// with `fs.read('cache', 'inbox/<id>/<file>')`; `clear(ids:)` deletes what the person has dealt with.
/// A file opened in place from Files (or sent with "Open in") is copied into the same folder the same way.
final class ShareInbox {
    static let groupId = "group.ai.penecho.mobile"
    static let darwinNotification = "ai.penecho.mobile.shareInbox"

    private let storage: Storage
    private let fm = FileManager.default
    private let queue = DispatchQueue(label: "ai.penecho.shareInbox")
    private var announced: Set<String> = []

    init(storage: Storage) {
        self.storage = storage
    }

    var groupURL: URL? {
        fm.containerURL(forSecurityApplicationGroupIdentifier: Self.groupId)
    }

    private var cacheInbox: URL {
        storage.cacheURL.appendingPathComponent("inbox", isDirectory: true)
    }

    /// All items waiting in the app, after moving in anything the extension saved since the last look.
    func scan() -> [[String: Any]] {
        queue.sync {
            absorbGroupItems()
            let items = readItems()
            for item in items { if let id = item["id"] as? String { announced.insert(id) } }
            return items
        }
    }

    /// Items that were not reported before (for the `shareInbox` event).
    func unannounced() -> [[String: Any]] {
        queue.sync {
            absorbGroupItems()
            let fresh = readItems().filter { item in
                guard let id = item["id"] as? String else { return false }
                return announced.insert(id).inserted
            }
            return fresh
        }
    }

    func clear(ids: [String]) {
        queue.sync {
            for id in ids where Self.validId(id) {
                try? fm.removeItem(at: cacheInbox.appendingPathComponent(id, isDirectory: true))
                if let group = groupURL {
                    try? fm.removeItem(at: group.appendingPathComponent("inbox/\(id)", isDirectory: true))
                }
                announced.remove(id)
            }
        }
    }

    /// A file the system opened in PenEcho ("Open in", Files). Copies it into the inbox and returns whether it did.
    @discardableResult
    func receiveFile(_ url: URL) -> Bool {
        queue.sync {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let id = UUID().uuidString.lowercased()
            let name = Storage.safeName(url.lastPathComponent)
            let folder = cacheInbox.appendingPathComponent(id, isDirectory: true)
            do {
                try fm.createDirectory(at: folder, withIntermediateDirectories: true)
                try fm.copyItem(at: url, to: folder.appendingPathComponent(name))
                let manifest: [String: Any] = [
                    "id": id,
                    "kind": Self.kind(forFileNamed: name),
                    "name": name,
                    "file": name,
                    "createdAt": Date().timeIntervalSince1970 * 1000,
                ]
                try JSONSerialization.data(withJSONObject: manifest).write(to: folder.appendingPathComponent("manifest.json"))
                return true
            } catch {
                try? fm.removeItem(at: folder)
                return false
            }
        }
    }

    /// The project list the app publishes for the extension's picker.
    func publishProjects(_ projects: [[String: Any]]) throws {
        guard let group = groupURL else {
            throw Storage.Failure(code: "UNAVAILABLE", message: "The App Group container is not available")
        }
        let data = try JSONSerialization.data(withJSONObject: ["projects": projects])
        try data.write(to: group.appendingPathComponent("projects.json"), options: .atomic)
    }

    // MARK: Internals

    private static func validId(_ id: String) -> Bool {
        !id.isEmpty && !id.contains("/") && !id.contains("..") && id.count < 80
    }

    private func absorbGroupItems() {
        guard let group = groupURL else { return }
        let inbox = group.appendingPathComponent("inbox", isDirectory: true)
        guard let ids = try? fm.contentsOfDirectory(atPath: inbox.path) else { return }
        try? fm.createDirectory(at: cacheInbox, withIntermediateDirectories: true)
        for id in ids where Self.validId(id) {
            let source = inbox.appendingPathComponent(id, isDirectory: true)
            let destination = cacheInbox.appendingPathComponent(id, isDirectory: true)
            // The extension writes manifest.json last, so a folder without one is still being written.
            guard fm.fileExists(atPath: source.appendingPathComponent("manifest.json").path) else { continue }
            try? fm.removeItem(at: destination)
            do { try fm.moveItem(at: source, to: destination) } catch {
                try? fm.copyItem(at: source, to: destination)
                try? fm.removeItem(at: source)
            }
        }
    }

    private func readItems() -> [[String: Any]] {
        guard let ids = try? fm.contentsOfDirectory(atPath: cacheInbox.path) else { return [] }
        var items: [[String: Any]] = []
        for id in ids where Self.validId(id) {
            let folder = cacheInbox.appendingPathComponent(id, isDirectory: true)
            guard let data = try? Data(contentsOf: folder.appendingPathComponent("manifest.json")),
                  let manifest = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            var item: [String: Any] = [
                "id": id,
                "kind": manifest["kind"] as? String ?? "file",
                "name": manifest["name"] as? String ?? "",
                "createdAt": manifest["createdAt"] as? Double ?? 0,
            ]
            if let file = manifest["file"] as? String, Self.validId(file) {
                let path = folder.appendingPathComponent(file)
                guard fm.fileExists(atPath: path.path) else { continue }
                item["path"] = "inbox/\(id)/\(file)"
                item["size"] = ((try? fm.attributesOfItem(atPath: path.path))?[.size] as? NSNumber)?.intValue ?? 0
                item["type"] = manifest["type"] as? String ?? SharingPresenter.mimeType(for: path)
            }
            if let url = manifest["url"] as? String { item["url"] = url }
            if let text = manifest["text"] as? String { item["text"] = text }
            if let project = manifest["project"] as? String { item["project"] = project }
            items.append(item)
        }
        return items.sorted { ($0["createdAt"] as? Double ?? 0) < ($1["createdAt"] as? Double ?? 0) }
    }

    static func kind(forFileNamed name: String) -> String {
        let ext = (name as NSString).pathExtension
        guard let type = UTType(filenameExtension: ext) else { return "file" }
        if type.conforms(to: .pdf) { return "pdf" }
        if type.conforms(to: .image) { return "image" }
        return "file"
    }
}

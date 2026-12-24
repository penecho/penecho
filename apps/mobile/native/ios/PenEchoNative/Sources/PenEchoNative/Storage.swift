import Foundation

/// The three storage roots behind `fs*` (see apps/mobile/IPAD.md).
///   local  — the app's Documents folder. With UIFileSharingEnabled and LSSupportsOpeningDocumentsInPlace it is
///            shown in the Files app as On My iPad › PenEcho, so a project is `<Documents>/<Project name>/`.
///   icloud — the Documents folder of the iCloud container, shown as iCloud Drive › PenEcho (NSUbiquitousContainers).
///   cache  — Library/Caches/PenEcho, never shown to the person (imports, share inbox, warm copies).
/// Every path from the web layer is relative to a root, POSIX, never absolute and never containing `..`.
final class Storage {
    enum Root: String {
        case local, icloud, cache
    }

    struct Failure: Error {
        let code: String
        let message: String
    }

    static let containerId = "iCloud.ai.penecho.mobile"
    static let maxReadBytes = 64 * 1024 * 1024
    /// Names the Files app and the system create next to the person's folders; never reported as content.
    private static let hiddenNames: Set<String> = [".DS_Store", ".Trash", ".Spotlight-V100", ".fseventsd", "Icon\r"]

    private let fm = FileManager.default
    private let lock = NSLock()
    private var cachedContainer: URL?

    // MARK: Roots

    var localURL: URL {
        fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
    }

    var cacheURL: URL {
        let url = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("PenEcho", isDirectory: true)
        try? fm.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    var iCloudSignedIn: Bool {
        fm.ubiquityIdentityToken != nil
    }

    /// The Documents folder of the iCloud container, or nil while the person is not signed in to iCloud (or iCloud Drive
    /// is off for PenEcho). The first lookup can take a moment: call it off the main thread.
    func iCloudURL() -> URL? {
        guard iCloudSignedIn else { return nil }
        lock.lock()
        defer { lock.unlock() }
        if let cachedContainer { return cachedContainer }
        guard let container = fm.url(forUbiquityContainerIdentifier: Self.containerId) else { return nil }
        let documents = container.appendingPathComponent("Documents", isDirectory: true)
        try? fm.createDirectory(at: documents, withIntermediateDirectories: true)
        cachedContainer = documents
        return documents
    }

    func rootURL(_ root: Root) throws -> URL {
        switch root {
        case .local: return localURL
        case .cache: return cacheURL
        case .icloud:
            guard let url = iCloudURL() else {
                throw Failure(code: "UNAVAILABLE", message: "iCloud Drive is not available: sign in to iCloud and turn on iCloud Drive for PenEcho.")
            }
            return url
        }
    }

    func root(from name: String?) throws -> Root {
        guard let name, let root = Root(rawValue: name) else {
            throw Failure(code: "EINVAL", message: "root must be local, icloud or cache")
        }
        return root
    }

    // MARK: Paths

    /// Resolves a root-relative path to a file URL and refuses anything that could leave the root.
    func resolve(_ root: Root, _ path: String?, allowEmpty: Bool = true) throws -> URL {
        let base = try rootURL(root)
        let raw = path ?? ""
        if raw.hasPrefix("/") || raw.contains("\0") {
            throw Failure(code: "EINVAL", message: "path must be relative to the root")
        }
        var url = base
        var count = 0
        for part in raw.split(separator: "/", omittingEmptySubsequences: true) {
            if part == ".." { throw Failure(code: "EINVAL", message: "path must not contain ..") }
            if part == "." { continue }
            url.appendPathComponent(String(part))
            count += 1
        }
        if count == 0 && !allowEmpty {
            throw Failure(code: "EINVAL", message: "path is required")
        }
        // A symbolic link inside the root must not lead out of it.
        let resolvedBase = base.resolvingSymlinksInPath().path
        let resolved = url.resolvingSymlinksInPath().path
        if resolved != resolvedBase && !resolved.hasPrefix(resolvedBase + "/") {
            throw Failure(code: "EINVAL", message: "path leaves the root")
        }
        return url
    }

    func relativePath(of url: URL, in root: URL) -> String {
        let base = root.resolvingSymlinksInPath().path
        let full = url.resolvingSymlinksInPath().path
        guard full.hasPrefix(base) else { return url.lastPathComponent }
        return String(full.dropFirst(base.count)).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    // MARK: Coordination (iCloud items must be read and written through NSFileCoordinator)

    private func coordinatedRead<T>(_ root: Root, _ url: URL, _ body: (URL) throws -> T) throws -> T {
        guard root == .icloud else { return try body(url) }
        var coordinationError: NSError?
        var result: Result<T, Error>?
        NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: url, options: [], error: &coordinationError) { readURL in
            result = Result { try body(readURL) }
        }
        if let coordinationError { throw coordinationError }
        guard let result else { throw Failure(code: "EIO", message: "coordinated read did not run") }
        return try result.get()
    }

    private func coordinatedWrite<T>(_ root: Root, _ url: URL, options: NSFileCoordinator.WritingOptions = [], _ body: (URL) throws -> T) throws -> T {
        guard root == .icloud else { return try body(url) }
        var coordinationError: NSError?
        var result: Result<T, Error>?
        NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url, options: options, error: &coordinationError) { writeURL in
            result = Result { try body(writeURL) }
        }
        if let coordinationError { throw coordinationError }
        guard let result else { throw Failure(code: "EIO", message: "coordinated write did not run") }
        return try result.get()
    }

    // MARK: Operations

    func list(_ root: Root, _ path: String?) throws -> [[String: Any]] {
        let directory = try resolve(root, path)
        let base = try rootURL(root)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: directory.path, isDirectory: &isDir) else {
            throw Failure(code: "ENOENT", message: "folder not found")
        }
        guard isDir.boolValue else { throw Failure(code: "ENOTDIR", message: "not a folder") }
        let keys: [URLResourceKey] = [.isDirectoryKey, .fileSizeKey, .contentModificationDateKey]
        let names = try fm.contentsOfDirectory(atPath: directory.path)
        let atRoot = directory.resolvingSymlinksInPath().path == base.resolvingSymlinksInPath().path
        var entries: [[String: Any]] = []
        for name in names.sorted() {
            if Self.hiddenNames.contains(name) { continue }
            if root == .local && atRoot && name == "Inbox" { continue }     // iOS's own folder for "Open in" copies
            var shownName = name
            var downloaded = true
            // An iCloud file that is not on the device yet is a hidden placeholder ".name.icloud".
            if root == .icloud, name.hasPrefix("."), name.hasSuffix(".icloud") {
                shownName = String(name.dropFirst().dropLast(".icloud".count))
                downloaded = false
            }
            let url = directory.appendingPathComponent(name)
            let values = try? url.resourceValues(forKeys: Set(keys))
            let isDirectory = values?.isDirectory ?? false
            var entry: [String: Any] = [
                "name": shownName,
                "path": relativePath(of: directory.appendingPathComponent(shownName), in: base),
                "dir": isDirectory,
                "size": values?.fileSize ?? 0,
                "mtime": (values?.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000,
            ]
            if !downloaded { entry["downloaded"] = false }
            entries.append(entry)
        }
        return entries
    }

    func read(_ root: Root, _ path: String?, base64: Bool) throws -> String {
        let url = try resolve(root, path, allowEmpty: false)
        let target = try placeholderAware(root, url)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: target.path, isDirectory: &isDir) || root == .icloud else {
            throw Failure(code: "ENOENT", message: "file not found")
        }
        if isDir.boolValue { throw Failure(code: "EISDIR", message: "is a folder") }
        let data: Data = try coordinatedRead(root, url) { readURL in
            let size = (try? readURL.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            if size > Self.maxReadBytes {
                throw Failure(code: "ETOOBIG", message: "file is too large to read through the bridge; load it with fs.url")
            }
            do {
                return try Data(contentsOf: readURL)
            } catch let error as NSError where error.domain == NSCocoaErrorDomain && error.code == NSFileReadNoSuchFileError {
                throw Failure(code: "ENOENT", message: "file not found")
            }
        }
        return base64 ? data.base64EncodedString() : (String(data: data, encoding: .utf8) ?? String(decoding: data, as: UTF8.self))
    }

    /// For iCloud: ask the system to download a file that is only a placeholder before it is read.
    private func placeholderAware(_ root: Root, _ url: URL) throws -> URL {
        guard root == .icloud, !fm.fileExists(atPath: url.path) else { return url }
        let placeholder = url.deletingLastPathComponent().appendingPathComponent(".\(url.lastPathComponent).icloud")
        if fm.fileExists(atPath: placeholder.path) {
            try? fm.startDownloadingUbiquitousItem(at: url)
            return placeholder
        }
        return url
    }

    func write(_ root: Root, _ path: String?, data: Data) throws {
        let url = try resolve(root, path, allowEmpty: false)
        let parent = url.deletingLastPathComponent()
        try fm.createDirectory(at: parent, withIntermediateDirectories: true)
        try coordinatedWrite(root, url, options: .forReplacing) { writeURL in
            try data.write(to: writeURL, options: .atomic)
        }
    }

    func remove(_ root: Root, _ path: String?) throws {
        let url = try resolve(root, path, allowEmpty: false)
        guard fm.fileExists(atPath: url.path) else { return }
        try coordinatedWrite(root, url, options: .forDeleting) { deleteURL in
            try fm.removeItem(at: deleteURL)
        }
    }

    func move(_ root: Root, from: String?, toRoot: Root?, to: String?) throws {
        let source = try resolve(root, from, allowEmpty: false)
        let destinationRoot = toRoot ?? root
        let destination = try resolve(destinationRoot, to, allowEmpty: false)
        guard fm.fileExists(atPath: source.path) else { throw Failure(code: "ENOENT", message: "source not found") }
        guard !fm.fileExists(atPath: destination.path) else { throw Failure(code: "EEXIST", message: "destination already exists") }
        try fm.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
        if destinationRoot == root {
            if root == .icloud {
                var coordinationError: NSError?
                var failure: Error?
                NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: source, options: .forMoving, writingItemAt: destination, options: .forReplacing, error: &coordinationError) { from, to in
                    do { try fm.moveItem(at: from, to: to) } catch { failure = error }
                }
                if let coordinationError { throw coordinationError }
                if let failure { throw failure }
            } else {
                try fm.moveItem(at: source, to: destination)
            }
        } else {
            // Between roots (for example local to iCloud): copy, then remove the original.
            try coordinatedWrite(destinationRoot, destination, options: .forReplacing) { writeURL in
                try fm.copyItem(at: source, to: writeURL)
            }
            try coordinatedWrite(root, source, options: .forDeleting) { deleteURL in
                try fm.removeItem(at: deleteURL)
            }
        }
    }

    func mkdir(_ root: Root, _ path: String?) throws {
        let url = try resolve(root, path, allowEmpty: false)
        try coordinatedWrite(root, url) { makeURL in
            try fm.createDirectory(at: makeURL, withIntermediateDirectories: true)
        }
    }

    func stat(_ root: Root, _ path: String?) throws -> [String: Any] {
        let url = try resolve(root, path)
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: url.path, isDirectory: &isDir) else {
            if root == .icloud {
                let placeholder = url.deletingLastPathComponent().appendingPathComponent(".\(url.lastPathComponent).icloud")
                if fm.fileExists(atPath: placeholder.path) {
                    return ["exists": true, "dir": false, "size": 0, "mtime": 0, "downloaded": false]
                }
            }
            return ["exists": false, "dir": false, "size": 0, "mtime": 0]
        }
        let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentModificationDateKey])
        return [
            "exists": true,
            "dir": isDir.boolValue,
            "size": values?.fileSize ?? 0,
            "mtime": (values?.contentModificationDate?.timeIntervalSince1970 ?? 0) * 1000,
        ]
    }

    /// A unique, safe file name for a copy kept in a root (strips path separators and control characters).
    static func safeName(_ name: String) -> String {
        let cleaned = name.components(separatedBy: CharacterSet(charactersIn: "/\\:\0").union(.controlCharacters)).joined(separator: "_")
        let trimmed = cleaned.trimmingCharacters(in: .whitespaces)
        let fallback = trimmed.isEmpty || trimmed == "." || trimmed == ".." ? "file" : trimmed
        return String(fallback.prefix(180))
    }
}

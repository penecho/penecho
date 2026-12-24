import UIKit
import UniformTypeIdentifiers

/// "PenEcho" in the Share Sheet of Safari, Files, Photos and other apps. It saves what was shared into the App Group
/// container and finishes; the app takes the items up the next time it opens (PenEchoNative `shareInbox`).
///
/// Written for each shared item, in `group.ai.penecho.mobile`:
///     inbox/<id>/<file>         the PDF, image or document
///     inbox/<id>/manifest.json  { id, kind: pdf|image|url|text|file, name, createdAt, type?, url?, text?, file?, project? }
/// manifest.json is written last: the app ignores a folder that has none yet.
/// `projects.json` in the same container ({ projects: [{ ref, name, kind }] }) is published by the app; when it lists
/// projects, the sheet offers them as the destination.
final class ShareViewController: UIViewController, UITableViewDataSource, UITableViewDelegate {
    private static let groupId = "group.ai.penecho.mobile"
    private static let darwinNotification = "ai.penecho.mobile.shareInbox"

    private struct Destination {
        let ref: String?
        let name: String
    }

    private struct Pick {
        let provider: NSItemProvider
        let kind: String
        let typeIdentifier: String
        let title: String?
    }

    private var destinations = [Destination(ref: nil, name: "Choose in PenEcho")]
    private var selectedDestination = 0
    private var picks: [Pick] = []
    private let summaryLabel = UILabel()
    private let table = UITableView(frame: .zero, style: .plain)
    private let addButton = UIButton(type: .system)
    private let cancelButton = UIButton(type: .system)
    private let spinner = UIActivityIndicatorView(style: .medium)

    private var groupURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.groupId)
    }

    // MARK: View

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor.black.withAlphaComponent(0.25)
        loadProjects()
        classify()
        buildInterface()
    }

    private func buildInterface() {
        let card = UIView()
        card.backgroundColor = .systemBackground
        card.layer.cornerRadius = 16
        card.layer.masksToBounds = true
        card.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(card)

        let title = UILabel()
        title.text = "PenEcho"
        title.font = .preferredFont(forTextStyle: .headline)
        title.adjustsFontForContentSizeCategory = true

        summaryLabel.text = summaryText()
        summaryLabel.font = .preferredFont(forTextStyle: .body)
        summaryLabel.textColor = .secondaryLabel
        summaryLabel.numberOfLines = 2
        summaryLabel.adjustsFontForContentSizeCategory = true

        table.dataSource = self
        table.delegate = self
        table.rowHeight = 44
        table.isScrollEnabled = destinations.count > 5
        table.isHidden = destinations.count < 2
        table.backgroundColor = .clear
        table.accessibilityLabel = "Destination"

        cancelButton.setTitle("Cancel", for: .normal)
        cancelButton.addTarget(self, action: #selector(cancel), for: .touchUpInside)
        cancelButton.titleLabel?.font = .preferredFont(forTextStyle: .body)
        addButton.setTitle("Add", for: .normal)
        addButton.titleLabel?.font = .preferredFont(forTextStyle: .headline)
        addButton.addTarget(self, action: #selector(add), for: .touchUpInside)
        addButton.isEnabled = !picks.isEmpty
        spinner.hidesWhenStopped = true

        let buttons = UIStackView(arrangedSubviews: [cancelButton, spinner, addButton])
        buttons.axis = .horizontal
        buttons.distribution = .equalSpacing
        buttons.alignment = .center
        for button in [cancelButton, addButton] {
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
            button.widthAnchor.constraint(greaterThanOrEqualToConstant: 64).isActive = true
        }

        let stack = UIStackView(arrangedSubviews: [title, summaryLabel, table, buttons])
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)

        let tableHeight = table.heightAnchor.constraint(equalToConstant: CGFloat(min(destinations.count, 5)) * 44)
        tableHeight.priority = .defaultHigh
        let width = card.widthAnchor.constraint(equalToConstant: 420)
        width.priority = .defaultHigh
        NSLayoutConstraint.activate([
            card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            width,
            card.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -32),
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 20),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -12),
            tableHeight,
        ])
    }

    // MARK: Destinations

    private func loadProjects() {
        guard let group = groupURL,
              let data = try? Data(contentsOf: group.appendingPathComponent("projects.json")),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let projects = object["projects"] as? [[String: Any]] else { return }
        for project in projects {
            if let ref = project["ref"] as? String, let name = project["name"] as? String, !ref.isEmpty {
                destinations.append(Destination(ref: ref, name: name))
            }
        }
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
        destinations.count
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "destination") ?? UITableViewCell(style: .default, reuseIdentifier: "destination")
        cell.textLabel?.text = destinations[indexPath.row].name
        cell.textLabel?.font = .preferredFont(forTextStyle: .body)
        cell.accessoryType = indexPath.row == selectedDestination ? .checkmark : .none
        cell.backgroundColor = .clear
        return cell
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        selectedDestination = indexPath.row
        tableView.reloadData()
    }

    // MARK: What was shared

    /// One pick per shared thing. Within an item the best kind wins (a page shared from Safari is a link and also its
    /// text, and only the link is kept); every attachment of the winning kind is taken (several photos).
    private func classify() {
        let priority: [(kind: String, type: UTType)] = [
            ("pdf", .pdf), ("image", .image), ("file", .fileURL), ("url", .url), ("text", .plainText), ("file", .data),
        ]
        for case let item as NSExtensionItem in extensionContext?.inputItems ?? [] {
            let providers = item.attachments ?? []
            for entry in priority {
                let matching = providers.filter { $0.hasItemConformingToTypeIdentifier(entry.type.identifier) }
                if matching.isEmpty { continue }
                for provider in matching {
                    picks.append(Pick(provider: provider, kind: entry.kind, typeIdentifier: entry.type.identifier, title: item.attributedTitle?.string ?? item.attributedContentText?.string))
                }
                break
            }
        }
    }

    private func summaryText() -> String {
        if picks.isEmpty { return "Nothing PenEcho can use" }
        var counts: [String: Int] = [:]
        for pick in picks { counts[pick.kind, default: 0] += 1 }
        let names = ["pdf": "PDF", "image": "image", "url": "link", "text": "text", "file": "file"]
        return ["pdf", "image", "url", "text", "file"].compactMap { kind -> String? in
            guard let count = counts[kind] else { return nil }
            return count == 1 ? "1 \(names[kind]!)" : "\(count) \(names[kind]!)s"
        }.joined(separator: ", ")
    }

    // MARK: Saving

    @objc private func cancel() {
        extensionContext?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
    }

    @objc private func add() {
        guard let group = groupURL else {
            let alert = UIAlertController(title: "PenEcho cannot save this", message: "Open PenEcho once, then try again.", preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in self.cancel() })
            present(alert, animated: true)
            return
        }
        addButton.isEnabled = false
        cancelButton.isEnabled = false
        spinner.startAnimating()
        let project = destinations[selectedDestination].ref
        let inbox = group.appendingPathComponent("inbox", isDirectory: true)
        let dispatchGroup = DispatchGroup()
        for pick in picks {
            dispatchGroup.enter()
            save(pick, into: inbox, project: project) { dispatchGroup.leave() }
        }
        dispatchGroup.notify(queue: .main) {
            CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName(Self.darwinNotification as CFString), nil, nil, true)
            self.extensionContext?.completeRequest(returningItems: nil)
        }
    }

    private func save(_ pick: Pick, into inbox: URL, project: String?, done: @escaping () -> Void) {
        let id = UUID().uuidString.lowercased()
        let folder = inbox.appendingPathComponent(id, isDirectory: true)
        var manifest: [String: Any] = ["id": id, "kind": pick.kind, "createdAt": Date().timeIntervalSince1970 * 1000]
        if let project { manifest["project"] = project }

        func finish(_ extra: [String: Any]) {
            manifest.merge(extra) { _, new in new }
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                try JSONSerialization.data(withJSONObject: manifest).write(to: folder.appendingPathComponent("manifest.json"), options: .atomic)
            } catch {
                try? FileManager.default.removeItem(at: folder)
            }
            done()
        }

        func copyFile(from url: URL, suggestedName: String?, type: UTType?) {
            let name = Self.safeName(suggestedName ?? url.lastPathComponent, ext: type?.preferredFilenameExtension)
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                try FileManager.default.copyItem(at: url, to: folder.appendingPathComponent(name))
                finish(["name": name, "file": name, "type": type?.preferredMIMEType ?? "application/octet-stream"])
            } catch {
                try? FileManager.default.removeItem(at: folder)
                done()
            }
        }

        switch pick.kind {
        case "pdf", "image":
            let type = UTType(pick.typeIdentifier) ?? .data
            // Prefer the concrete type the provider registered (public.png, public.jpeg) over the generic image type.
            let concrete = pick.provider.registeredTypeIdentifiers.compactMap { UTType($0) }.first { $0.conforms(to: type) && $0 != type } ?? type
            pick.provider.loadFileRepresentation(forTypeIdentifier: concrete.identifier) { url, _ in
                guard let url else { return done() }
                copyFile(from: url, suggestedName: pick.provider.suggestedName.map { Self.withExtension($0, concrete) }, type: concrete)
            }
        case "file":
            if pick.typeIdentifier == UTType.fileURL.identifier {
                pick.provider.loadItem(forTypeIdentifier: pick.typeIdentifier) { item, _ in
                    guard let url = (item as? URL) ?? (item as? Data).flatMap({ URL(dataRepresentation: $0, relativeTo: nil) }), url.isFileURL else { return done() }
                    let scoped = url.startAccessingSecurityScopedResource()
                    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                    copyFile(from: url, suggestedName: nil, type: UTType(filenameExtension: url.pathExtension))
                }
            } else {
                pick.provider.loadFileRepresentation(forTypeIdentifier: UTType.data.identifier) { url, _ in
                    guard let url else { return done() }
                    copyFile(from: url, suggestedName: pick.provider.suggestedName, type: UTType(filenameExtension: url.pathExtension))
                }
            }
        case "url":
            pick.provider.loadItem(forTypeIdentifier: UTType.url.identifier) { item, _ in
                guard let url = (item as? URL) ?? (item as? String).flatMap({ URL(string: $0) }) else { return done() }
                if url.isFileURL {
                    let scoped = url.startAccessingSecurityScopedResource()
                    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                    return copyFile(from: url, suggestedName: nil, type: UTType(filenameExtension: url.pathExtension))
                }
                let title = pick.title.flatMap { $0.isEmpty || $0 == url.absoluteString ? nil : $0 }
                finish(["name": title ?? url.host ?? url.absoluteString, "url": url.absoluteString])
            }
        default:
            pick.provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) { item, _ in
                guard let text = (item as? String) ?? (item as? NSAttributedString)?.string, !text.isEmpty else { return done() }
                finish(["name": String(text.prefix(60)), "text": String(text.prefix(100_000))])
            }
        }
    }

    private static func withExtension(_ name: String, _ type: UTType) -> String {
        guard let ext = type.preferredFilenameExtension, (name as NSString).pathExtension.isEmpty else { return name }
        return "\(name).\(ext)"
    }

    private static func safeName(_ name: String, ext: String?) -> String {
        var cleaned = name.components(separatedBy: CharacterSet(charactersIn: "/\\:\0").union(.controlCharacters)).joined(separator: "_")
        cleaned = cleaned.trimmingCharacters(in: .whitespaces)
        if cleaned.isEmpty || cleaned == "." || cleaned == ".." { cleaned = "Shared" }
        if (cleaned as NSString).pathExtension.isEmpty, let ext { cleaned += ".\(ext)" }
        return String(cleaned.prefix(180))
    }
}

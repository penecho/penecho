import Capacitor
import UIKit
import UserNotifications

/// The one native plugin of PenEcho for iPad (`PenEchoNative` in JavaScript). The method list, arguments and results
/// are fixed by apps/mobile/IPAD.md; apps/mobile/native/ios/README.md lists the exact call shapes.
@objc(PenEchoNativePlugin)
public class PenEchoNativePlugin: CAPPlugin, CAPBridgedPlugin, NotificationHandlerProtocol {
    public let identifier = "PenEchoNativePlugin"
    public let jsName = "PenEchoNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "fsRoots", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fsList", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fsRead", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fsWrite", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fsRemove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fsMove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fsMkdir", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "fsStat", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keychainGet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keychainSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keychainDelete", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deviceId", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "appAttestKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "appAttestAttest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "appAttestAssert", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deviceCheckToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signInWithApple", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "webAuth", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickFiles", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openInFiles", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pushPermission", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pushRegister", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareInbox", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareInboxClear", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareProjects", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "appInfo", returnType: CAPPluginReturnPromise),
    ]

    private let storage = Storage()
    private lazy var inbox = ShareInbox(storage: storage)
    private let push = PushCoordinator()
    private lazy var auth = AuthPresenter(anchor: { [weak self] in self?.window })
    private lazy var sharing = SharingPresenter(storage: storage, presenter: { [weak self] in self?.topViewController })
    private var pencil: PencilInput?
    private var observers: [NSObjectProtocol] = []

    // MARK: Lifecycle

    override public func load() {
        // The first iCloud lookup is slow: do it now, off the main thread, so `fsRoots` answers quickly later.
        DispatchQueue.global(qos: .utility).async { [storage] in _ = storage.iCloudURL() }

        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let pencil = PencilInput { [weak self] event in
                self?.notifyListeners("pencil", data: event)
            }
            if let web = self.webView { pencil.attach(to: web) }
            self.pencil = pencil
            self.bridge?.notificationRouter.pushNotificationHandler = self
        }

        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: .capacitorOpenURL, object: nil, queue: .main) { [weak self] note in
            guard let info = note.object as? [String: Any], let url = info["url"] as? URL else { return }
            self?.handleOpened(url)
        })
        observers.append(center.addObserver(forName: .capacitorDidRegisterForRemoteNotifications, object: nil, queue: .main) { [weak self] note in
            guard let self, let token = note.object as? Data else { return }
            self.push.didRegister(token) { hex in
                self.notifyListeners("pushToken", data: ["token": hex, "environment": PushCoordinator.environment], retainUntilConsumed: true)
            }
        })
        observers.append(center.addObserver(forName: .capacitorDidFailToRegisterForRemoteNotifications, object: nil, queue: .main) { [weak self] note in
            if let error = note.object as? Error { self?.push.didFail(error) }
        })
        observers.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.announceInbox()
        })
        // The Share extension pings this when it has saved something while the app is running (Split View).
        let name = ShareInbox.darwinNotification as CFString
        CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque(), { _, observer, _, _, _ in
            guard let observer else { return }
            let plugin = Unmanaged<PenEchoNativePlugin>.fromOpaque(observer).takeUnretainedValue()
            DispatchQueue.main.async { plugin.announceInbox() }
        }, name, nil, .deliverImmediately)

        // Items saved before this launch (kept until the web layer registers a listener).
        DispatchQueue.global(qos: .utility).async { [weak self] in self?.announceInbox() }
    }

    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        CFNotificationCenterRemoveEveryObserver(CFNotificationCenterGetDarwinNotifyCenter(), Unmanaged.passUnretained(self).toOpaque())
    }

    private var window: UIWindow? {
        bridge?.viewController?.view.window
    }

    private var topViewController: UIViewController? {
        var controller = bridge?.viewController
        while let presented = controller?.presentedViewController { controller = presented }
        return controller
    }

    private func announceInbox() {
        let fresh = inbox.unannounced()
        if !fresh.isEmpty {
            notifyListeners("shareInbox", data: ["items": fresh], retainUntilConsumed: true)
        }
    }

    private func handleOpened(_ url: URL) {
        if url.isFileURL {
            if inbox.receiveFile(url) { announceInbox() }
        } else {
            notifyListeners("openUrl", data: ["url": url.absoluteString], retainUntilConsumed: true)
        }
    }

    // MARK: Notifications (NotificationHandlerProtocol)

    public func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    public func didReceive(response: UNNotificationResponse) {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        notifyListeners("pushOpened", data: ["data": PushCoordinator.openedData(response)], retainUntilConsumed: true)
    }

    // MARK: Helpers

    private static func code(for error: NSError) -> String {
        if error.domain == NSCocoaErrorDomain {
            switch error.code {
            case NSFileNoSuchFileError, NSFileReadNoSuchFileError: return "ENOENT"
            case NSFileWriteFileExistsError: return "EEXIST"
            case NSFileReadNoPermissionError, NSFileWriteNoPermissionError: return "EACCES"
            case NSFileWriteOutOfSpaceError: return "ENOSPC"
            default: break
            }
        }
        if error.domain == NSPOSIXErrorDomain {
            switch Int32(error.code) {
            case ENOENT: return "ENOENT"
            case EEXIST: return "EEXIST"
            case EACCES, EPERM: return "EACCES"
            case ENOSPC: return "ENOSPC"
            default: break
            }
        }
        return "EIO"
    }

    private func fail(_ call: CAPPluginCall, _ error: Error) {
        if let failure = error as? Storage.Failure {
            call.reject(failure.message, failure.code)
        } else if let failure = error as? Keychain.Failure {
            call.reject(failure.message, "keychain", error)
        } else if let failure = error as? Attestation.Failure {
            call.reject(failure.message, failure.code)
        } else {
            let nsError = error as NSError
            call.reject(nsError.localizedDescription, Self.code(for: nsError), error)
        }
    }

    private func requireString(_ call: CAPPluginCall, _ key: String) -> String? {
        guard let value = call.getString(key) else {
            call.reject("\(key) is required", "EINVAL")
            return nil
        }
        return value
    }

    // MARK: Storage

    @objc func fsRoots(_ call: CAPPluginCall) {
        let icloud = storage.iCloudURL()
        call.resolve([
            "local": ["path": storage.localURL.path, "available": true],
            "icloud": ["path": icloud?.path ?? "", "available": icloud != nil],
            "cache": ["path": storage.cacheURL.path],
        ])
    }

    @objc func fsList(_ call: CAPPluginCall) {
        do {
            let root = try storage.root(from: call.getString("root"))
            call.resolve(["entries": try storage.list(root, call.getString("path"))])
        } catch { fail(call, error) }
    }

    @objc func fsRead(_ call: CAPPluginCall) {
        do {
            let root = try storage.root(from: call.getString("root"))
            let base64 = (call.getString("as") ?? "text") == "base64"
            call.resolve(["data": try storage.read(root, call.getString("path"), base64: base64)])
        } catch { fail(call, error) }
    }

    @objc func fsWrite(_ call: CAPPluginCall) {
        do {
            let root = try storage.root(from: call.getString("root"))
            guard let text = call.getString("data") else {
                call.reject("data is required", "EINVAL")
                return
            }
            let data: Data
            if (call.getString("as") ?? "text") == "base64" {
                guard let decoded = Data(base64Encoded: text, options: .ignoreUnknownCharacters) else {
                    call.reject("data is not valid base64", "EINVAL")
                    return
                }
                data = decoded
            } else {
                data = Data(text.utf8)
            }
            try storage.write(root, call.getString("path"), data: data)
            call.resolve()
        } catch { fail(call, error) }
    }

    @objc func fsRemove(_ call: CAPPluginCall) {
        do {
            let root = try storage.root(from: call.getString("root"))
            try storage.remove(root, call.getString("path"))
            call.resolve()
        } catch { fail(call, error) }
    }

    @objc func fsMove(_ call: CAPPluginCall) {
        do {
            let root = try storage.root(from: call.getString("root"))
            let toRoot = try call.getString("toRoot").map { try storage.root(from: $0) }
            try storage.move(root, from: call.getString("from"), toRoot: toRoot, to: call.getString("to"))
            call.resolve()
        } catch { fail(call, error) }
    }

    @objc func fsMkdir(_ call: CAPPluginCall) {
        do {
            let root = try storage.root(from: call.getString("root"))
            try storage.mkdir(root, call.getString("path"))
            call.resolve()
        } catch { fail(call, error) }
    }

    @objc func fsStat(_ call: CAPPluginCall) {
        do {
            let root = try storage.root(from: call.getString("root"))
            call.resolve(try storage.stat(root, call.getString("path")))
        } catch { fail(call, error) }
    }

    // MARK: Keychain and device identity

    @objc func keychainGet(_ call: CAPPluginCall) {
        guard let key = requireString(call, "key") else { return }
        do {
            call.resolve(["value": try Keychain.get(key) as Any? ?? NSNull()])
        } catch { fail(call, error) }
    }

    @objc func keychainSet(_ call: CAPPluginCall) {
        guard let key = requireString(call, "key"), let value = requireString(call, "value") else { return }
        do {
            try Keychain.set(key, value)
            call.resolve(["value": value])
        } catch { fail(call, error) }
    }

    @objc func keychainDelete(_ call: CAPPluginCall) {
        guard let key = requireString(call, "key") else { return }
        do {
            try Keychain.delete(key)
            call.resolve(["value": NSNull()])
        } catch { fail(call, error) }
    }

    @objc func deviceId(_ call: CAPPluginCall) {
        do {
            call.resolve(["id": try Keychain.deviceId()])
        } catch { fail(call, error) }
    }

    // MARK: App Attest and DeviceCheck

    @objc func appAttestKey(_ call: CAPPluginCall) {
        guard Attestation.appAttestSupported else {
            call.resolve(["supported": false, "keyId": ""])
            return
        }
        let renew = call.getBool("renew") ?? false
        Task {
            do {
                call.resolve(["supported": true, "keyId": try await Attestation.keyId(renew: renew)])
            } catch { self.fail(call, error) }
        }
    }

    @objc func appAttestAttest(_ call: CAPPluginCall) {
        guard let keyId = requireString(call, "keyId"), let challenge = requireString(call, "challenge") else { return }
        Task {
            do {
                call.resolve(["attestation": try await Attestation.attest(keyId: keyId, challenge: challenge)])
            } catch { self.fail(call, error) }
        }
    }

    @objc func appAttestAssert(_ call: CAPPluginCall) {
        guard let keyId = requireString(call, "keyId"), let clientData = requireString(call, "clientData") else { return }
        Task {
            do {
                call.resolve(["assertion": try await Attestation.assert(keyId: keyId, clientData: clientData)])
            } catch { self.fail(call, error) }
        }
    }

    @objc func deviceCheckToken(_ call: CAPPluginCall) {
        guard Attestation.deviceCheckSupported else {
            call.resolve(["supported": false])
            return
        }
        Task {
            do {
                call.resolve(["token": try await Attestation.deviceCheckToken()])
            } catch { self.fail(call, error) }
        }
    }

    // MARK: Sign-in

    @objc func signInWithApple(_ call: CAPPluginCall) {
        auth.signInWithApple(call)
    }

    @objc func webAuth(_ call: CAPPluginCall) {
        auth.webAuth(call)
    }

    // MARK: Sharing and files

    @objc func share(_ call: CAPPluginCall) {
        sharing.share(call)
    }

    @objc func pickFiles(_ call: CAPPluginCall) {
        sharing.pickFiles(call)
    }

    @objc func exportFile(_ call: CAPPluginCall) {
        sharing.exportFile(call)
    }

    @objc func openInFiles(_ call: CAPPluginCall) {
        sharing.openInFiles(call)
    }

    // MARK: Push

    @objc func pushPermission(_ call: CAPPluginCall) {
        push.permission(request: call.getBool("request") ?? true, call)
    }

    @objc func pushRegister(_ call: CAPPluginCall) {
        push.register(call)
    }

    // MARK: Share inbox

    @objc func shareInbox(_ call: CAPPluginCall) {
        call.resolve(["items": inbox.scan()])
    }

    @objc func shareInboxClear(_ call: CAPPluginCall) {
        inbox.clear(ids: call.getArray("ids", String.self) ?? [])
        call.resolve()
    }

    /// Not in the contract table: publishes `[{ ref, name, kind }]` so the Share extension can offer a project picker.
    @objc func shareProjects(_ call: CAPPluginCall) {
        let projects = (call.getArray("projects", JSObject.self) ?? []).map { project -> [String: Any] in
            [
                "ref": project["ref"] as? String ?? "",
                "name": project["name"] as? String ?? "",
                "kind": project["kind"] as? String ?? "",
            ]
        }
        do {
            try inbox.publishProjects(projects.filter { !($0["ref"] as? String ?? "").isEmpty })
            call.resolve()
        } catch { fail(call, error) }
    }

    // MARK: App info

    @objc func appInfo(_ call: CAPPluginCall) {
        let info = Bundle.main.infoDictionary ?? [:]
        call.resolve([
            "version": info["CFBundleShortVersionString"] as? String ?? "",
            "build": info["CFBundleVersion"] as? String ?? "",
            "environment": Self.storeEnvironment,
            "iCloudSignedIn": storage.iCloudSignedIn,
        ])
    }

    /// `sandbox` for Xcode, simulator and TestFlight builds (StoreKit sandbox), `production` for the App Store.
    private static var storeEnvironment: String {
        #if targetEnvironment(simulator)
        return "sandbox"
        #else
        return Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt" ? "sandbox" : "production"
        #endif
    }
}

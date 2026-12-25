import Capacitor
import Foundation
import UIKit
import UserNotifications

/// Push permission, APNs registration and the two notification events.
/// The permission is asked when the web layer calls `pushPermission()` (at the first Cloud or Mac Ask), never at launch.
final class PushCoordinator {
    private var registerCalls: [CAPPluginCall] = []
    private var timeout: DispatchWorkItem?
    private(set) var lastToken: String?

    /// `development` for Xcode and ad hoc builds, `production` for TestFlight and the App Store; this is the APNs
    /// environment the token belongs to (Cloud must send to the matching gateway).
    static var environment: String {
        #if targetEnvironment(simulator)
        return "development"
        #else
        if let path = Bundle.main.path(forResource: "embedded", ofType: "mobileprovision"),
           let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
           let start = data.range(of: Data("<?xml".utf8)),
           let end = data.range(of: Data("</plist>".utf8)),
           start.lowerBound < end.upperBound,
           let plist = try? PropertyListSerialization.propertyList(from: data.subdata(in: start.lowerBound..<end.upperBound), options: [], format: nil) as? [String: Any],
           let entitlements = plist["Entitlements"] as? [String: Any],
           let value = entitlements["aps-environment"] as? String {
            return value == "production" ? "production" : "development"
        }
        // An App Store build carries no embedded profile and always uses the production gateway.
        return "production"
        #endif
    }

    static func statusName(_ status: UNAuthorizationStatus) -> String {
        switch status {
        case .authorized, .provisional, .ephemeral: return "granted"
        case .denied: return "denied"
        default: return "prompt"
        }
    }

    func permission(request: Bool, _ call: CAPPluginCall) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            if settings.authorizationStatus == .notDetermined && request {
                center.requestAuthorization(options: [.alert, .badge, .sound]) { granted, error in
                    if let error {
                        call.reject(error.localizedDescription, "failed", error)
                    } else {
                        call.resolve(["status": granted ? "granted" : "denied"])
                    }
                }
            } else {
                call.resolve(["status": Self.statusName(settings.authorizationStatus)])
            }
        }
    }

    func register(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            self.registerCalls.append(call)
            if self.registerCalls.count == 1 {
                let item = DispatchWorkItem {
                    self.fail("APNs did not answer in time; check the network and the Push Notifications capability", "timeout")
                }
                self.timeout = item
                DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: item)
                UIApplication.shared.registerForRemoteNotifications()
            }
        }
    }

    func didRegister(_ deviceToken: Data, notify: (String) -> Void) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        lastToken = token
        notify(token)
        DispatchQueue.main.async {
            self.timeout?.cancel()
            self.timeout = nil
            let calls = self.registerCalls
            self.registerCalls = []
            for call in calls { call.resolve(["token": token, "environment": Self.environment]) }
        }
    }

    func didFail(_ error: Error) {
        fail(error.localizedDescription, "registrationFailed")
    }

    private func fail(_ message: String, _ code: String) {
        DispatchQueue.main.async {
            self.timeout?.cancel()
            self.timeout = nil
            let calls = self.registerCalls
            self.registerCalls = []
            for call in calls { call.reject(message, code) }
        }
    }

    /// The `data` object Cloud puts in the payload (`{ project, line }`); falls back to the payload without `aps`.
    static func openedData(_ response: UNNotificationResponse) -> [String: Any] {
        let userInfo = response.notification.request.content.userInfo
        if let data = userInfo["data"] as? [String: Any] { return data.mapValues { sanitize($0) } }
        var copy = userInfo
        copy.removeValue(forKey: "aps")
        var result: [String: Any] = [:]
        for (key, value) in copy {
            if let key = key as? String { result[key] = sanitize(value) }
        }
        return result
    }

    private static func sanitize(_ value: Any) -> Any {
        switch value {
        case let dict as [String: Any]: return dict.mapValues { sanitize($0) }
        case let array as [Any]: return array.map { sanitize($0) }
        case let string as String: return string
        case let number as NSNumber: return number
        default: return String(describing: value)
        }
    }
}

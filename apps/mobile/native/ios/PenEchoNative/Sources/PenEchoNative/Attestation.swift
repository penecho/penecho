import CryptoKit
import DeviceCheck
import Foundation

/// App Attest and DeviceCheck for the 20-request guest trial (apps/mobile/IPAD.md, "Guest trial").
///
/// The server hashes the exact UTF-8 string it sent (`challenge`) or the exact UTF-8 `clientData` string the app
/// signs, with SHA-256; this file hashes the same bytes. A simulator, or a device without App Attest, reports
/// `supported:false` and every other call fails with code `unsupported`.
enum Attestation {
    struct Failure: Error {
        let code: String
        let message: String
    }

    private static let keyName = "penecho.native.appAttestKey"

    static var appAttestSupported: Bool {
        DCAppAttestService.shared.isSupported
    }

    static var deviceCheckSupported: Bool {
        DCDevice.current.isSupported
    }

    /// An id for this install of the app. App Attest keys die with the install, but the Keychain does not, so a key id
    /// saved by an earlier install is recognised (its install id differs) and replaced.
    private static func installId() -> String {
        let fm = FileManager.default
        let folder = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? fm.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent("penecho-install-id")
        if let text = try? String(contentsOf: file, encoding: .utf8), !text.isEmpty { return text }
        let created = UUID().uuidString.lowercased()
        try? created.write(to: file, atomically: true, encoding: .utf8)
        return created
    }

    private static func clientDataHash(_ text: String) -> Data {
        Data(SHA256.hash(data: Data(text.utf8)))
    }

    static func keyId(renew: Bool) async throws -> String {
        guard appAttestSupported else { throw Failure(code: "unsupported", message: "App Attest is not available on this device") }
        let install = installId()
        if !renew,
           let saved = try? Keychain.get(keyName),
           let data = saved.data(using: .utf8),
           let object = try? JSONSerialization.jsonObject(with: data) as? [String: String],
           object["install"] == install,
           let keyId = object["keyId"], !keyId.isEmpty {
            return keyId
        }
        let keyId = try await DCAppAttestService.shared.generateKey()
        let payload = try JSONSerialization.data(withJSONObject: ["keyId": keyId, "install": install])
        try Keychain.set(keyName, String(decoding: payload, as: UTF8.self))
        return keyId
    }

    static func attest(keyId: String, challenge: String) async throws -> String {
        guard appAttestSupported else { throw Failure(code: "unsupported", message: "App Attest is not available on this device") }
        do {
            let data = try await DCAppAttestService.shared.attestKey(keyId, clientDataHash: clientDataHash(challenge))
            return data.base64EncodedString()
        } catch {
            throw map(error)
        }
    }

    static func assert(keyId: String, clientData: String) async throws -> String {
        guard appAttestSupported else { throw Failure(code: "unsupported", message: "App Attest is not available on this device") }
        do {
            let data = try await DCAppAttestService.shared.generateAssertion(keyId, clientDataHash: clientDataHash(clientData))
            return data.base64EncodedString()
        } catch {
            throw map(error)
        }
    }

    static func deviceCheckToken() async throws -> String {
        guard deviceCheckSupported else { throw Failure(code: "unsupported", message: "DeviceCheck is not available on this device") }
        let data = try await DCDevice.current.generateToken()
        return data.base64EncodedString()
    }

    /// `invalidKey` tells the caller to ask for a new key (`appAttestKey({ renew:true })`) and attest again.
    private static func map(_ error: Error) -> Failure {
        if let dcError = error as? DCError {
            switch dcError.code {
            case .invalidKey: return Failure(code: "invalidKey", message: "The App Attest key is no longer valid")
            case .invalidInput: return Failure(code: "invalidInput", message: "App Attest rejected the input")
            case .serverUnavailable: return Failure(code: "serverUnavailable", message: "Apple's App Attest service is unavailable")
            case .featureUnsupported: return Failure(code: "unsupported", message: "App Attest is not available on this device")
            default: break
            }
        }
        return Failure(code: "failed", message: error.localizedDescription)
    }
}

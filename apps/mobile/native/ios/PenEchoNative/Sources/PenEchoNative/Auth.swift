import AuthenticationServices
import Capacitor
import CryptoKit
import UIKit

/// Sign in with Apple and ASWebAuthenticationSession. Both present from the app's window and give the web layer one
/// result, or the rejection code `cancelled` when the person closes the sheet.
final class AuthPresenter: NSObject, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding, ASWebAuthenticationPresentationContextProviding {
    private let anchor: () -> UIWindow?
    private var appleCall: CAPPluginCall?
    private var appleController: ASAuthorizationController?
    private var webSession: ASWebAuthenticationSession?

    init(anchor: @escaping () -> UIWindow?) {
        self.anchor = anchor
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
        anchor() ?? ASPresentationAnchor()
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        anchor() ?? ASPresentationAnchor()
    }

    // MARK: Sign in with Apple

    func signInWithApple(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.appleCall != nil {
                call.reject("Sign in with Apple is already open", "busy")
                return
            }
            let request = ASAuthorizationAppleIDProvider().createRequest()
            request.requestedScopes = [.fullName, .email]
            // Optional replay protection: the web layer passes a raw nonce and sends the same one to the server.
            if let nonce = call.getString("nonce"), !nonce.isEmpty {
                request.nonce = SHA256.hash(data: Data(nonce.utf8)).map { String(format: "%02x", $0) }.joined()
            }
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = self
            controller.presentationContextProvider = self
            self.appleCall = call
            self.appleController = controller
            controller.performRequests()
        }
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization) {
        let call = takeAppleCall()
        guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = credential.identityToken,
              let token = String(data: tokenData, encoding: .utf8) else {
            call?.reject("Apple did not return an identity token", "failed")
            return
        }
        var result: [String: Any] = [
            "identityToken": token,
            "authorizationCode": credential.authorizationCode.flatMap { String(data: $0, encoding: .utf8) } ?? "",
            "user": credential.user,
        ]
        // Apple gives the email and the name on the first authorization only.
        if let email = credential.email { result["email"] = email }
        if let name = credential.fullName {
            if let given = name.givenName { result["givenName"] = given }
            if let family = name.familyName { result["familyName"] = family }
        }
        call?.resolve(result)
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        let call = takeAppleCall()
        let nsError = error as NSError
        if nsError.domain == ASAuthorizationError.errorDomain, nsError.code == ASAuthorizationError.canceled.rawValue {
            call?.reject("cancelled", "cancelled")
        } else if nsError.domain == ASAuthorizationError.errorDomain, nsError.code == ASAuthorizationError.unknown.rawValue {
            // The simulator without an Apple ID, a build without the capability, or no network.
            call?.reject("Sign in with Apple is not available here: \(error.localizedDescription)", "unavailable", error)
        } else {
            call?.reject(error.localizedDescription, "failed", error)
        }
    }

    private func takeAppleCall() -> CAPPluginCall? {
        let call = appleCall
        appleCall = nil
        appleController = nil
        return call
    }

    // MARK: Web authentication (Cloud sign-in for email, Google and GitHub)

    func webAuth(_ call: CAPPluginCall) {
        guard let urlString = call.getString("url"), let url = URL(string: urlString), ["https", "http"].contains(url.scheme?.lowercased() ?? "") else {
            call.reject("url must be an http(s) URL", "EINVAL")
            return
        }
        guard var scheme = call.getString("callbackScheme"), !scheme.isEmpty else {
            call.reject("callbackScheme is required", "EINVAL")
            return
        }
        if let separator = scheme.range(of: ":") { scheme = String(scheme[..<separator.lowerBound]) }
        let ephemeral = call.getBool("ephemeral") ?? false
        let finish: (URL?, Error?) -> Void = { [weak self] callbackURL, error in
            DispatchQueue.main.async {
                self?.webSession = nil
                if let callbackURL {
                    call.resolve(["url": callbackURL.absoluteString])
                } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                    call.reject("cancelled", "cancelled")
                } else {
                    call.reject(error?.localizedDescription ?? "Sign-in did not return", "failed", error)
                }
            }
        }
        DispatchQueue.main.async {
            if self.webSession != nil {
                call.reject("A sign-in sheet is already open", "busy")
                return
            }
            let session: ASWebAuthenticationSession
            if #available(iOS 17.4, *) {
                session = ASWebAuthenticationSession(url: url, callback: .customScheme(scheme), completionHandler: finish)
            } else {
                session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme, completionHandler: finish)
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = ephemeral   // false: share Safari's sign-ins (Google, GitHub)
            self.webSession = session
            if !session.start() {
                self.webSession = nil
                call.reject("The sign-in sheet could not be shown", "failed")
            }
        }
    }
}

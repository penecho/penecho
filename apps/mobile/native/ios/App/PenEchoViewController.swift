import UIKit
import WebKit
import Capacitor

/// The app's one screen: Capacitor's web view filling the window at any size (Split View, Slide Over, Stage Manager).
class PenEchoViewController: CAPBridgeViewController {

    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        #if DEBUG
        // Development builds only: open another bundled page, for example the native test page
        // (`xcrun simctl launch … -PenEchoStartPath native-test.html`). A release build always opens index.html.
        if let path = UserDefaults.standard.string(forKey: "PenEchoStartPath"), !path.isEmpty,
           !path.contains(".."), !path.hasPrefix("/") {
            descriptor.appStartPath = path
        }
        #endif
        return descriptor
    }

    override func capacitorDidLoad() {
        guard let webView, let handler = (bridge as? CapacitorBridge)?.webViewDelegationHandler else { return }
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.bounces = false
        webView.scrollView.alwaysBounceVertical = false
        webView.scrollView.alwaysBounceHorizontal = false
        webView.allowsBackForwardNavigationGestures = false
        webView.isOpaque = true
        webView.backgroundColor = UIColor(red: 0.969, green: 0.961, blue: 0.941, alpha: 1)
        webView.scrollView.backgroundColor = webView.backgroundColor
        if #available(iOS 16.4, *) { webView.isInspectable = isInspectable }

        // The native bridge answers only the app's own page. Capacitor itself accepts bridge messages from every
        // frame, which would let a widget iframe (AI-made, sandboxed) call fs, Keychain or purchases.
        let controller = handler.contentController
        controller.removeScriptMessageHandler(forName: "bridge")
        controller.add(MainFrameOnlyHandler(inner: handler), name: "bridge")
    }

    private var isInspectable: Bool {
        #if DEBUG
        return true
        #else
        return false
        #endif
    }
}

/// Forwards bridge messages that come from the top frame of the app's own origin and drops all others.
private final class MainFrameOnlyHandler: NSObject, WKScriptMessageHandler {
    private let inner: WKScriptMessageHandler

    init(inner: WKScriptMessageHandler) {
        self.inner = inner
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let frame = message.frameInfo
        guard frame.isMainFrame, Self.isAppOrigin(frame.securityOrigin) else { return }
        inner.userContentController(userContentController, didReceive: message)
    }

    private static func isAppOrigin(_ origin: WKSecurityOrigin) -> Bool {
        // `capacitor://localhost` is the origin Capacitor gives the bundled pages on iOS.
        if origin.protocol == "capacitor" && origin.host == "localhost" { return true }
        return false
    }
}

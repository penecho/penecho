import UIKit

/// Apple Pencil double-tap and squeeze (UIPencilInteraction) reported to the web layer as `pencil` events.
/// The Canvas draws with the web pointer events; this only adds the barrel gestures the web cannot see.
final class PencilInput: NSObject, UIPencilInteractionDelegate {
    private let emit: ([String: Any]) -> Void

    init(emit: @escaping ([String: Any]) -> Void) {
        self.emit = emit
    }

    func attach(to view: UIView) {
        let interaction = UIPencilInteraction()
        interaction.delegate = self
        view.addInteraction(interaction)
    }

    // Pencil 2 and later, iPadOS 17.5+: the tap carries where the tip hovered.
    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
        var event: [String: Any] = ["kind": "doubleTap"]
        if let pose = tap.hoverPose {
            event["x"] = pose.location.x
            event["y"] = pose.location.y
        }
        emit(event)
    }

    // Apple Pencil Pro, iPadOS 17.5+: began / changed / ended, with the hover position.
    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        var event: [String: Any] = ["kind": "squeeze", "phase": Self.phaseName(squeeze.phase)]
        if let pose = squeeze.hoverPose {
            event["x"] = pose.location.x
            event["y"] = pose.location.y
        }
        emit(event)
    }

    // iPadOS 17.0 to 17.4: the double-tap only, without a position.
    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
        if #available(iOS 17.5, *) { return }     // the richer callback above is used instead
        emit(["kind": "doubleTap"])
    }

    @available(iOS 17.5, *)
    private static func phaseName(_ phase: UIPencilInteraction.Phase) -> String {
        switch phase {
        case .began: return "began"
        case .changed: return "changed"
        case .ended: return "ended"
        case .cancelled: return "cancelled"
        @unknown default: return "changed"
        }
    }
}

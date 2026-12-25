import XCTest

/// Drives system UI on the simulator for PenEcho's native tests. Steps come from TEST_RUNNER_TAP_STEPS (JSON array):
///   {"tap":"label|label2"}   tap the first element whose label/identifier equals one of the alternatives
///   {"tapLike":"text"}       tap the first element whose label contains the text
///   {"wait":2}               sleep seconds
///   {"launch":true}          relaunch the app (bundle id TAP_APP)
///   {"screenshot":"/path.png"}
///   {"dump":"/path.txt"}     write the accessibility tree (to find labels)
///   {"tapAt":[0.5,0.5]}      tap at a fraction of the screen
///   {"type":"text"}          type into the focused field
///   {"drag":[x1,y1,x2,y2]}   press and drag between two screen fractions (a stroke on the Canvas)
final class Taps: XCTestCase {
    func testSteps() throws {
        let env = ProcessInfo.processInfo.environment
        let bundle = env["TAP_APP"] ?? "ai.penecho.mobile"
        let data = Data((env["TAP_STEPS"] ?? "[]").utf8)
        let steps = (try JSONSerialization.jsonObject(with: data) as? [[String: Any]]) ?? []
        let app = XCUIApplication(bundleIdentifier: bundle)
        var started = false
        for step in steps {
            if let secs = step["wait"] as? Double { Thread.sleep(forTimeInterval: secs); continue }
            if step["launch"] != nil { app.launch(); started = true; continue }
            if !started { app.activate(); started = true; Thread.sleep(forTimeInterval: 1) }
            if let path = step["screenshot"] as? String {
                try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: path)); continue
            }
            if let path = step["dump"] as? String {
                try (app.debugDescription + "\n\nSPRINGBOARD\n" + XCUIApplication(bundleIdentifier: "com.apple.springboard").debugDescription).write(toFile: path, atomically: true, encoding: .utf8); continue
            }
            if let text = step["type"] as? String, step["tap"] == nil, step["tapLike"] == nil {
                app.typeText(text); continue
            }
            if let line = step["drag"] as? [Double], line.count == 4 {
                let from = app.coordinate(withNormalizedOffset: CGVector(dx: line[0], dy: line[1]))
                let to = app.coordinate(withNormalizedOffset: CGVector(dx: line[2], dy: line[3]))
                from.press(forDuration: 0.05, thenDragTo: to); continue
            }
            if let point = step["tapAt"] as? [Double], point.count == 2 {
                app.coordinate(withNormalizedOffset: CGVector(dx: point[0], dy: point[1])).tap(); continue
            }
            let alternatives = ((step["tap"] as? String) ?? "").split(separator: "|").map(String.init)
            let like = step["tapLike"] as? String
            let targets = [app, XCUIApplication(bundleIdentifier: "com.apple.springboard")]
            var done = false
            let deadline = Date().addingTimeInterval((step["timeout"] as? Double) ?? 8)
            while !done && Date() < deadline {
                for target in targets {
                    let predicate: NSPredicate
                    if let like { predicate = NSPredicate(format: "label CONTAINS[c] %@", like) }
                    else { predicate = NSPredicate(format: "label IN %@ OR identifier IN %@", alternatives, alternatives) }
                    let kinds: [String: XCUIElement.ElementType] = ["button": .button, "cell": .cell, "text": .staticText, "textField": .textField, "other": .other, "any": .any]
                    let kind = kinds[(step["type"] as? String) ?? "any"] ?? .any
                    let match = target.descendants(matching: kind).matching(predicate).firstMatch
                    if match.exists { if match.isHittable { match.tap() } else { match.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }; done = true; break }
                }
                if !done { Thread.sleep(forTimeInterval: 0.5) }
            }
            XCTAssertTrue(done, "no element for step \(step)")
        }
    }
}

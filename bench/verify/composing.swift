// Types and composes in a page in the system's WebKit, the engine of Safari, in a window off the screen. The letters go in
// the way an input method puts them in (setMarkedText, insertText), so none has to be switched on.
//   composing <url> <steps.json>     run by composing.mjs, which says what is in the file
import Cocoa
import WebKit

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
let nowhere = NSRange(location: NSNotFound, length: 0)
let plan = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2]))) as! [String: Any]
let (ready, setup, probe) = (plan["ready"] as! String, plan["setup"] as! String, plan["probe"] as! String)

func nap(_ ms: UInt64) async { try? await Task.sleep(nanoseconds: ms * 1_000_000) }
@MainActor func js(_ web: WKWebView, _ code: String) async -> String { ((try? await web.evaluateJavaScript(code)) as? String) ?? "" }

@MainActor func run(_ steps: [[String]]) async -> [String] {
  let frame = NSRect(x: 0, y: 0, width: 1200, height: 800)
  let web = WKWebView(frame: frame, configuration: config)
  // Off the screen a page is throttled as a hidden one is, unless WebKit does not look.
  let look = Selector(("_setWindowOcclusionDetectionEnabled:"))
  if web.responds(to: look) { unsafeBitCast(web.method(for: look), to: (@convention(c) (AnyObject, Selector, Bool) -> Void).self)(web, look, false) }
  let window = NSWindow(contentRect: frame.offsetBy(dx: -4000, dy: -4000), styleMask: [.borderless], backing: .buffered, defer: false)
  window.contentView = web
  window.orderBack(nil)
  web.load(URLRequest(url: URL(string: CommandLine.arguments[1])!))
  for _ in 0..<150 { await nap(80); if await js(web, ready) == "yes" { break } }
  await nap(400)
  window.makeFirstResponder(web)
  _ = await js(web, setup)
  await nap(300)
  let input = (web as AnyObject) as! NSTextInputClient
  var states: [String] = []
  for step in steps {
    let (what, text) = (step[0], step[1])
    switch what {
    case "type": for c in text { input.insertText(String(c), replacementRange: nowhere); await nap(12) }
    case "mark": input.setMarkedText(text, selectedRange: NSRange(location: (text as NSString).length, length: 0), replacementRange: nowhere)
    case "commit": input.insertText(text, replacementRange: nowhere)
    case "wait": await nap(UInt64(text)!)
    default: _ = await js(web, text)
    }
    await nap(45)
    if what == "mark" || what == "commit" { states.append(await js(web, probe)) }
  }
  await nap(500)
  states.append(await js(web, probe))
  window.orderOut(nil)
  return states
}

Task { @MainActor in
  var all: [String: [String]] = [:]
  for (name, steps) in plan["cases"] as! [String: [[String]]] { all[name] = await run(steps) }
  print(String(data: try! JSONSerialization.data(withJSONObject: all), encoding: .utf8)!)
  exit(0)
}
app.run()

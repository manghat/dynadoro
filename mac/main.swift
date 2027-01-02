// Dynadoro — native macOS shell around the web UI.
// Owns: window, menu bar item + popover, notifications, sound + ambience, persistence,
// global hotkey, floating mini timer, App Nap prevention.
import Cocoa
import WebKit
import UserNotifications
import AVFoundation
import Carbon.HIToolbox
import UniformTypeIdentifiers
import CryptoKit

// TEMPO_TRACE=1 prints launch milestones in ms since the process started, or since TEMPO_TRACE_T0 (seconds since
// 1970) when that's set, so a launch through `open` counts from the click (mac/bench-launch.sh reads them).
let traceOn = ProcessInfo.processInfo.environment["TEMPO_TRACE"] != nil
let processStart: Date = {
    if let t0 = ProcessInfo.processInfo.environment["TEMPO_TRACE_T0"].flatMap(Double.init) { return Date(timeIntervalSince1970: t0) }
    var kp = kinfo_proc(), size = MemoryLayout<kinfo_proc>.stride
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    guard sysctl(&mib, 4, &kp, &size, nil, 0) == 0 else { return Date() }
    let t = kp.kp_proc.p_starttime
    return Date(timeIntervalSince1970: Double(t.tv_sec) + Double(t.tv_usec) / 1e6)
}()
func trace(_ what: @autoclosure () -> String) {
    guard traceOn else { return }
    print(String(format: "trace %7.1f %@", Date().timeIntervalSince(processStart) * 1000, what())); fflush(stdout)
}

struct Segment {
    let startAt: Date
    let endAt: Date
    let title: String
    let isBreak: Bool
    let cue: String
    let nTitle: String
    let nBody: String
    var holdAway = false   // its end starts a focus block, which waits if you're away (Intentional starts)
}

// The old editor (the whole app until 2.16) kept sync in its web storage, under file://, where the new one can't look:
// the sign-in, edits not sent yet, and which live links are ours. Read once, in the first launch of the new editor.
final class OldSync: NSObject, WKNavigationDelegate {
    private var web: WKWebView?, done: ((Bool, String?) -> Void)?
    // `done(read, state)`: read is false if the storage couldn't be looked at, which is not the same as nothing there.
    func read(from page: URL, done: @escaping (Bool, String?) -> Void) {
        self.done = done
        let w = WKWebView(frame: .zero)
        web = w
        w.navigationDelegate = self
        w.loadFileURL(page, allowingReadAccessTo: page)
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in self?.finish(false, nil) }
    }
    private func finish(_ read: Bool, _ state: String?) {
        guard let d = done else { return }
        done = nil; web?.navigationDelegate = nil; web = nil
        d(read, state)
    }
    func webView(_ w: WKWebView, didFinish navigation: WKNavigation!) {
        w.evaluateJavaScript("localStorage.getItem('dynadoro.sync') || ''") { [weak self] r, e in
            self?.finish(e == nil && r is String, r as? String)
        }
    }
    func webView(_ w: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finish(false, nil) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finish(false, nil) }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { finish(false, nil) }
}

// Serves the bundled Vite app (Resources/app/) over dynadoro-app://local/ so ES modules load offline without file:// CORS blocks.
final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = "dynadoro-app"
    static let mimeTypes: [String: String] = [
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "json": "application/json; charset=utf-8",
        "woff2": "font/woff2",
        "woff": "font/woff",
        "m4a": "audio/mp4",
        "png": "image/png",
        "svg": "image/svg+xml",
        "webmanifest": "application/manifest+json",
    ]
    let root: URL
    init(root: URL) { self.root = root.standardizedFileURL }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else {
            task.didFailWithError(NSError(domain: NSURLErrorDomain, code: NSURLErrorBadURL))
            return
        }
        var rel = url.path
        while rel.hasPrefix("/") { rel.removeFirst() }
        if rel.isEmpty { rel = "index.html" }
        let file = root.appendingPathComponent(rel).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/") || file.path == root.path,
              let data = try? Data(contentsOf: file) else {
            let resp = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"])!
            task.didReceive(resp); task.didReceive(Data()); task.didFinish()
            return
        }
        let ext = file.pathExtension.lowercased()
        let mime = Self.mimeTypes[ext] ?? "application/octet-stream"
        let headers = [
            "Content-Type": mime,
            "Content-Length": String(data.count),
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-cache",
        ]
        let resp = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(resp); task.didReceive(data); task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate,
                         UNUserNotificationCenterDelegate, NSWindowDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var popWeb: WKWebView!
    var popover: NSPopover!
    // The menu bar panel's page (and its web process, ~27 MB) loads the first time the panel is opened.
    var popLoaded = false, popWaiting = false
    var popInjected: String?   // the state the panel's page started from
    var liveViews: [WKWebView] { [webView, popLoaded ? popWeb : nil].compactMap { $0 } }
    var statusItem: NSStatusItem!
    var ticker: Timer?
    var activity: NSObjectProtocol?
    var hotKeyRef: EventHotKeyRef?
    // Running on a scratch home (a test, mac/bench-launch.sh). Notifications and the hotkey belong to the app's id, which
    // is also your own copy's: setting them up here would take away the ones it has waiting.
    let scratch = ProcessInfo.processInfo.environment["CFFIXED_USER_HOME"] != nil

    // Timer state mirrored from the web UI
    var phase = "idle"
    var title = ""
    var isBreak = false
    var pausedRemaining = 0.0
    var pausedTotal = 1.0
    var timeline: [Segment] = []
    var lastPassed = 0
    var warned = Set<Double>()

    // Settings mirrored from the web UI
    var pack = "bowl"
    var ambience = "off"
    var volume: Float = 0.7
    var warnOn = true
    var quiet = false // another of your devices is the one you're using (web/app.js Sync): it rings, this Mac doesn't
    var barStyle = "clock"
    var barTitle = false
    // The menu bar panel: "glass" (macOS vibrancy) or "solid". popWant is the height its content asks for.
    var popStyle = "glass"
    var popWant: CGFloat = 560

    // Updates (see the Updates extension at the bottom)
    var autoCheck = true
    var updateStatus = "idle"   // idle | checking | current | available | downloading | error
    var updateLatest = ""
    var updateError = ""
    var updateZip: URL?
    var updateSig: URL?
    var updatePage: URL?
    var updateTimer: Timer?
    var updateMenuItem: NSMenuItem?
    var sidebarMenuItem: NSMenuItem?
    var focusMenuItem: NSMenuItem?
    var hideDoneMenuItem: NSMenuItem?
    var backMenuItem: NSMenuItem?
    var forwardMenuItem: NSMenuItem?
    var navBack = false, navForward = false // whether the page has somewhere to go (its `nav` message)

    // Pages on disk (see the extension at the bottom)
    var pagesDir: URL!
    var knownDirs: [String] = [], shownDirs: [String] = [] // the folders in it, and those worth showing (Listing)
    var known: [String: String] = [:]      // file name → the bytes Dynadoro last wrote or read there
    var missing = Set<String>()            // files gone in the last scan (dropped only if still gone in the next)
    var ours = Set<String>()               // folders Dynadoro made or has had pages in, lowercased: always looked into (scan)
    var pendingFiles: [String] = []        // iCloud files not downloaded yet (their pages are kept from the copy)
    var diskOK = false
    var diskError = ""
    var fsStream: FSEventStreamRef?
    var scanWork: DispatchWorkItem?

    var latestState: String?
    var latestSync: String?
    var oldSync: OldSync?
    var statusKey = ""          // what the menu bar item last drew (refreshStatus)
    var pipOn = false
    var savedFrame: NSRect?
    // The main window's zoom (View menu). The page keeps it in settings and sends it here; the mini timer stays at 100%.
    var zoomLevel: CGFloat = 1

    // Audio
    var players: [AVAudioPlayer] = []
    var ambPlayer: AVAudioPlayer?
    var ambName = ""
    var ambTarget: Float = 0
    var ambStopWork: DispatchWorkItem?
    var ambPreviewUntil = Date.distantPast

    var pendingShare: [String] = [], pageReady = false // links opened before the page could take them

    // The page's --bg in each theme (web/styles.css), so the window never shows a different colour behind the page.
    let bg = NSColor(name: "DynadoroBackground") { a in
        a.bestMatch(from: [.darkAqua, .aqua]) == .aqua
            ? NSColor(srgbRed: 250/255, green: 247/255, blue: 242/255, alpha: 1)
            : NSColor(srgbRed: 14/255, green: 13/255, blue: 12/255, alpha: 1)
    }
    var theme = "dark" // "system" | "light" | "dark" (Settings → Theme); dark until the page says otherwise
    var appearanceObs: NSKeyValueObservation?
    lazy var appDir: URL = Bundle.main.resourceURL!.appendingPathComponent("app", isDirectory: true)
    lazy var webDir: URL = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
    lazy var useUnifiedApp: Bool = FileManager.default.fileExists(atPath: appDir.appendingPathComponent("index.html").path)
    lazy var soundsDir: URL = {
        let appSounds = appDir.appendingPathComponent("sounds", isDirectory: true)
        return FileManager.default.fileExists(atPath: appSounds.path) ? appSounds : webDir.appendingPathComponent("sounds", isDirectory: true)
    }()
    lazy var schemeHandler = AppSchemeHandler(root: appDir)
    lazy var stateURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Tempo", isDirectory: true) // the app's name before 2.7; kept, so settings stay put
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("state.json")
    }()
    lazy var syncURL: URL = supportDir.appendingPathComponent("sync.json")

    // MARK: Launch

    func applicationDidFinishLaunching(_ notification: Notification) {
        trace("didFinishLaunching")
        if renameBundleIfNeeded() { return }
        latestState = try? String(contentsOf: stateURL, encoding: .utf8)
        latestSync = try? String(contentsOf: syncURL, encoding: .utf8)
        // Start in the saved theme, so the page's "system" check (prefers-color-scheme) is right on first paint.
        if let s = latestState?.data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: s) as? [String: Any],
           let t = (o["settings"] as? [String: Any])?["theme"] as? String { theme = t }
        NSApp.appearance = appearance(for: theme)
        setupPages()
        trace("pages read")
        buildMainMenu()
        trace("menu built")
        buildWindow()
        trace("window built")
        buildStatusItem()
        installSwipe()
        if !scratch {
            registerHotKey()
            let center = UNUserNotificationCenter.current()
            center.delegate = self
            center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
        }

        ticker = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in self?.tick() }
        ticker!.tolerance = 0.05 // lets macOS line its wakeups up with others'; cues still land within ~0.3s
        RunLoop.main.add(ticker!, forMode: .common)
        startUpdateChecks()
        confirmUpdate()

        // On screen but invisible until the page says its first frame is painted ("ready"), so it never flashes empty.
        // WebKit doesn't render into a hidden window, hence alpha rather than ordering it in later. A slow load shows after 1.5s.
        window.alphaValue = 0
        showWindow()
        trace("window ordered in")
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.finishLaunch() }
    }

    // Dynadoro was called Tempo until 2.7, and a copy that updated itself in place still sits in Tempo.app. Before
    // anything loads, rename the bundle once (same folder, nothing overwritten) and reopen from there. Skipped where
    // the folder isn't writable or macOS runs a translocated copy; the app works the same either way.
    func renameBundleIfNeeded() -> Bool {
        let fm = FileManager.default, here = Bundle.main.bundleURL
        guard here.lastPathComponent == "Tempo.app", !here.path.contains("/AppTranslocation/"),
              fm.isWritableFile(atPath: here.deletingLastPathComponent().path) else { return false }
        let to = here.deletingLastPathComponent().appendingPathComponent("Dynadoro.app")
        guard !fm.fileExists(atPath: to.path), (try? fm.moveItem(at: here, to: to)) != nil else { return false }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/bash")
        p.arguments = ["-c", "while /bin/kill -0 \"$1\" 2>/dev/null; do /bin/sleep 0.1; done; /usr/bin/open \"$2\"",
                       "dynadoro-rename", String(getpid()), to.path]
        guard (try? p.run()) != nil else { try? fm.moveItem(at: to, to: here); return false }
        exit(0)
    }

    var launched = false
    func finishLaunch() {
        guard !launched else { return }
        launched = true
        window.alphaValue = 1
        trace("visible")
    }

    // Saves in the web views are debounced; write any pending one before quitting.
    var quitReplied = false
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        let views = liveViews
        if views.isEmpty { return .terminateNow }
        let group = DispatchGroup()
        for w in views {
            group.enter()
            // flush() hands back the unsaved save message (state + changed pages, or 0); write it here so it can't race the quit.
            w.evaluateJavaScript("(window.Tempo && window.Tempo.flush && window.Tempo.flush()) || 0") { [weak self] result, _ in
                if let s = result as? String, let self {
                    if let d = s.data(using: .utf8), let msg = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], msg["type"] as? String == "save" {
                        self.handleSave(msg, from: nil)
                    } else { self.latestState = s; try? s.data(using: .utf8)?.write(to: self.stateURL, options: .atomic) }
                }
                group.leave()
            }
        }
        let reply = { [weak self] in
            guard let self, !self.quitReplied else { return }
            self.quitReplied = true
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        group.notify(queue: .main, execute: reply)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: reply)
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        if pipOn, let f = savedFrame { window.setFrame(f, display: false) }
    }

    func makeWeb(pop: Bool, load now: Bool = true) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "tempo")
        if useUnifiedApp { config.setURLSchemeHandler(schemeHandler, forURLScheme: AppSchemeHandler.scheme) }
        config.mediaTypesRequiringUserActionForPlayback = []
        let w = WKWebView(frame: .zero, configuration: config)
        w.navigationDelegate = self
        w.setValue(false, forKey: "drawsBackground")
        if #available(macOS 13.3, *) { w.isInspectable = true }
        if now { load(w, pop: pop) }
        return w
    }
    // The state and pages are injected as the view loads, not when it's made: the menu bar panel loads after
    // the main window has settled (a migration, files merged), and must start from that, not from launch.
    func load(_ w: WKWebView, pop: Bool) {
        injectState(w)
        trace(pop ? "pop load start" : "main load start")
        if useUnifiedApp {
            let url = URL(string: "\(AppSchemeHandler.scheme)://local/index.html" + (pop ? "?view=pop" : ""))!
            w.load(URLRequest(url: url))
        } else {
            let url = URL(string: webDir.appendingPathComponent("index.html").absoluteString + (pop ? "?view=pop" : ""))!
            w.loadFileURL(url, allowingReadAccessTo: webDir) // the first load in a process asks the font server (see Launch)
        }
        trace(pop ? "pop load returned" : "main load returned")
    }

    func injectState(_ w: WKWebView) {
        let ucc = w.configuration.userContentController
        ucc.removeAllUserScripts()
        if let json = latestState, let d = json.data(using: .utf8), (try? JSONSerialization.jsonObject(with: d)) != nil {
            ucc.addUserScript(WKUserScript(source: "window.__TEMPO_STATE__ = \(json);", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        // The pages folder as it is now (the files are the pages; see "Pages on disk").
        if let disk = jsonString(diskInfo(full: true)) {
            ucc.addUserScript(WKUserScript(source: "window.__TEMPO_DISK__ = \(disk);", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        // Sync state (session, account key, live/view link ownership), handed over across file:// and dynadoro-app:// origins.
        if let sync = latestSync, let d = sync.data(using: .utf8), (try? JSONSerialization.jsonObject(with: d)) != nil,
           let encoded = jsonString(sync) {
            ucc.addUserScript(WKUserScript(source: "window.__TEMPO_SYNC__ = \(encoded);", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
    }

    // Once, before the new editor first loads: what the old editor knew about sync (OldSync) goes into sync.json, which the
    // page starts from. The marker stays, so signing out later can't bring the old sign-in back. If the storage
    // couldn't be read, there's no marker and the next launch tries again.
    func carryOldSync(then go: @escaping () -> Void) {
        let marker = supportDir.appendingPathComponent("sync-carried"), fm = FileManager.default
        guard useUnifiedApp, !fm.fileExists(atPath: marker.path) else { return go() }
        let settle = { _ = fm.createFile(atPath: marker.path, contents: Data()) }
        // sync.json is newer than anything there, and with no state this is a first install.
        if latestSync != nil || latestState == nil { settle(); return go() }
        oldSync = OldSync()
        oldSync?.read(from: Bundle.main.resourceURL!.appendingPathComponent("empty.html")) { [weak self] read, state in
            guard let self else { return }
            self.oldSync = nil
            if let state, let d = state.data(using: .utf8), (try? JSONSerialization.jsonObject(with: d)) is [String: Any] {
                self.writeSyncState(state)
                if fm.fileExists(atPath: self.syncURL.path) { settle() }
            } else if read { settle() }
            trace("old sync read")
            go()
        }
    }

    func hasSignedInAccount(_ json: String?) -> Bool {
        guard let d = json?.data(using: .utf8),
              let dict = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return false }
        return dict["account"] as? [String: Any] != nil
    }

    func writeSyncState(_ data: String?, explicit: Bool = false) {
        if hasSignedInAccount(latestSync), !hasSignedInAccount(data), !explicit { return }
        let fm = FileManager.default
        guard let data, !data.isEmpty else {
            latestSync = nil
            try? fm.removeItem(at: syncURL)
            return
        }
        latestSync = data
        try? Data(data.utf8).write(to: syncURL, options: .atomic)
        try? fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: syncURL.path)
    }

    func writeNamedBackup(tag: String, data: String) {
        let safe = tag.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        guard !safe.isEmpty else { return }
        let f = DateFormatter(); f.dateFormat = "yyyyMMdd-HHmmss"; f.locale = Locale(identifier: "en_US_POSIX")
        let dest = supportDir.appendingPathComponent("state.backup-\(f.string(from: Date()))-\(safe).json")
        try? Data(data.utf8).write(to: dest, options: .atomic)
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: dest.path)
    }

    func buildWindow() {
        webView = makeWeb(pop: false, load: false)
        carryOldSync { [weak self] in guard let self else { return }; self.load(self.webView, pop: false) }
        if #available(macOS 12.0, *) { webView.underPageBackgroundColor = bg }

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1120, height: 760),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Dynadoro"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = bg
        window.minSize = NSSize(width: 280, height: 260)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.contentView = webView
        window.center()
        window.setFrameAutosaveName("TempoMainWindow")
        refreshBackground()
    }

    // Edit → Find: search this page, every page, and step through the matches (the page handles the keys first).
    func findMenu(_ mi: (String, Selector?, String, NSEvent.ModifierFlags) -> NSMenuItem) -> NSMenuItem {
        let item = NSMenuItem(title: "Find", action: nil, keyEquivalent: ""), m = NSMenu(title: "Find")
        [mi("Find…", #selector(menuFind), "f", .command),
         mi("Search Every Page…", #selector(menuFindAll), "f", [.command, .option]),
         mi("Find Next", #selector(menuFindNext), "g", .command),
         mi("Find Previous", #selector(menuFindPrev), "g", [.command, .shift])].forEach { m.addItem($0) }
        item.submenu = m
        return item
    }
    @objc func menuFind() { showWindow(); send("find") }
    @objc func menuFindAll() { showWindow(); send("findAll") }
    @objc func menuFindNext() { send("findNext") }
    @objc func menuFindPrev() { send("findPrev") }

    func buildMainMenu() {
        let main = NSMenu()
        func sub(_ title: String, _ items: [NSMenuItem]) {
            let item = NSMenuItem(); let m = NSMenu(title: title)
            items.forEach { m.addItem($0) }; item.submenu = m; main.addItem(item)
        }
        func mi(_ t: String, _ a: Selector?, _ k: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: t, action: a, keyEquivalent: k); i.keyEquivalentModifierMask = mods; return i
        }
        let upd = mi("Check for Updates…", #selector(menuCheckUpdates))
        updateMenuItem = upd
        sub("Dynadoro", [
            mi("About Dynadoro", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            upd,
            .separator(),
            mi("Settings…", #selector(openSettings), ","),
            .separator(),
            mi("Hide Dynadoro", #selector(NSApplication.hide(_:)), "h"),
            mi("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            .separator(),
            mi("Quit Dynadoro", #selector(NSApplication.terminate(_:)), "q"),
        ])
        sub("File", [
            mi("New Plan…", #selector(menuNewPlan), "n"),
            mi("New Project", #selector(menuNewProject), "n", [.command, .shift]),
            mi("New Folder", #selector(menuNewFolder), "n", [.command, .option]),
            .separator(),
            mi("Import Markdown…", #selector(menuImport), "o"),
            mi("Send a Copy as a Link", #selector(menuCopyLink), "c", [.command, .shift]),
            mi("Export Page as Markdown…", #selector(menuExport), "e", [.command, .shift]),
            mi("Export All Pages…", #selector(menuExportAll)),
            .separator(),
            mi("Show Pages in Finder", #selector(menuReveal)),
        ])
        sub("Edit", [
            mi("Undo", Selector(("undo:")), "z"),
            mi("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            mi("Cut", #selector(NSText.cut(_:)), "x"),
            mi("Copy", #selector(NSText.copy(_:)), "c"),
            mi("Paste", #selector(NSText.paste(_:)), "v"),
            mi("Select All", #selector(NSText.selectAll(_:)), "a"),
            .separator(),
            findMenu(mi),
        ])
        // The page sees these keys first and handles them itself (⌘\ too); the items are here to be found and clicked.
        let side = mi("Hide Sidebar", #selector(menuSidebar), "s", [.command, .control])
        sidebarMenuItem = side
        let hideDone = mi("Hide Done", #selector(menuHideDone), "h", [.command, .shift])
        hideDoneMenuItem = hideDone
        sub("View", [
            side,
            mi("Map", #selector(menuMap), "\\", [.command, .shift]),
            mi("Ahead", #selector(menuAhead), "a", [.command, .shift]),
            hideDone,
            .separator(),
            mi("Zoom In", #selector(menuZoomIn), "="),
            mi("Zoom Out", #selector(menuZoomOut), "-"),
            mi("Actual Size", #selector(menuZoomReset), "0"),
        ])
        // Go → Back / Forward through the places you've been in the window (the page keeps the history and handles
        // ⌘[ / ⇧⌘] itself first). Enabled only when there's somewhere to go (the page's `nav` message).
        let back = mi("Back", #selector(menuBack), "[")
        let forward = mi("Forward", #selector(menuForward), "]", [.command, .shift])
        back.isEnabled = false; forward.isEnabled = false
        backMenuItem = back; forwardMenuItem = forward
        sub("Go", [back, forward, .separator(), mi("Jump to a Page…", #selector(menuJump), "j")])
        main.items.last?.submenu?.autoenablesItems = false
        // There's no timer page: the page is the timer, and every control is here and on a key (the page handles the keys first).
        let focus = mi("Focus Mode", #selector(menuFocus), "f", [.command, .shift])
        focusMenuItem = focus
        sub("Timer", [
            mi("Start", #selector(menuStart), "\r"),
            mi("Start This Line", #selector(menuStartLine), "\r", [.command, .option]),
            .separator(),
            mi("Pause / Resume", #selector(menuToggle), "p"),
            mi("Done", #selector(menuDone), "d"),
            mi("Finish Block", #selector(menuSkip), "]"),
            mi("Add 5 Minutes", #selector(menuAdd5), "=", [.command, .option]),
            mi("Restart Block", #selector(menuRestart)),
            mi("End Timer", #selector(menuEnd), "p", [.command, .option]),
            .separator(),
            focus,
            mi("Go to Running Block", #selector(menuShow), "t"),
            mi("Mini Timer", #selector(menuPip), "m", [.command, .shift]),
        ])
        sub("Window", [
            mi("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            mi("Close", #selector(NSWindow.performClose(_:)), "w"),
            mi("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        // Every key in one list (the page handles ⌘/ itself first; the item is here to be found).
        sub("Help", [mi("Keyboard Shortcuts", #selector(menuKeys), "/")])
        NSApp.mainMenu = main
    }

    func buildStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let b = statusItem.button {
            b.imagePosition = .imageLeading
            b.target = self
            b.action = #selector(togglePopover)
            b.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }
        popWeb = makeWeb(pop: true, load: false)
        if #available(macOS 12.0, *) { popWeb.underPageBackgroundColor = .clear }
        popWeb.frame = NSRect(x: 0, y: 0, width: popWidth, height: 560)
        let vc = NSViewController()
        vc.view = popWeb
        popover = NSPopover()
        popover.contentViewController = vc
        popover.behavior = .transient
        popover.animates = true
        popover.appearance = appearance(for: theme)
        popover.contentSize = NSSize(width: popWidth, height: 560)
        refreshStatus()
    }

    // ⌃⌥Space opens the menu bar panel from anywhere.
    func registerHotKey() {
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, userData in
            guard let userData else { return noErr }
            let me = Unmanaged<AppDelegate>.fromOpaque(userData).takeUnretainedValue()
            DispatchQueue.main.async { me.togglePopover() }
            return noErr
        }, 1, &spec, Unmanaged.passUnretained(self).toOpaque(), nil)
        let id = EventHotKeyID(signature: OSType(0x54454D50), id: 1)
        RegisterEventHotKey(UInt32(kVK_Space), UInt32(controlKey | optionKey), id, GetApplicationEventTarget(), 0, &hotKeyRef)
    }

    // MARK: Commands

    func send(_ command: String, to target: WKWebView? = nil) {
        (target ?? webView).evaluateJavaScript("window.Tempo && window.Tempo.command('\(command)')", completionHandler: nil)
    }
    func openPage(_ docId: String) {
        guard let encoded = jsonString(docId) else { return }
        webView.evaluateJavaScript("window.Tempo && window.Tempo.openPage && window.Tempo.openPage(\(encoded))", completionHandler: nil)
    }
    @objc func togglePopover() {
        if popover.isShown { popover.performClose(nil); return }
        if !popLoaded {
            // First open: load the page, and show the panel once it has (didFinish). A second press cancels.
            popWaiting = true; popLoaded = true; popInjected = latestState
            load(popWeb, pop: true)
            return
        }
        if popWeb.isLoading { popWaiting.toggle(); return }
        showPopover()
    }
    func showPopover() {
        popWaiting = false
        guard let b = statusItem.button else { return }
        NSApp.activate(ignoringOtherApps: true)
        fitPopover(screen: b.window?.screen)
        popover.show(relativeTo: b.bounds, of: b, preferredEdge: .minY)
        applyPopStyle()
        popover.contentViewController?.view.window?.makeKey()
        popWeb.window?.makeFirstResponder(popWeb)
        send("popShown", to: popWeb)
        trace("popover shown")
    }
    // The panel's width (body.v-pop.browser in styles.css matches it).
    let popWidth: CGFloat = 420
    // The panel is as tall as its content, up to the screen under the menu bar (less a margin for the arrow and
    // the Dock); past that the page scrolls inside it, so its footer (Settings, Quit) always shows.
    func fitPopover(screen: NSScreen? = nil) {
        guard let popover else { return }
        let sc = screen ?? statusItem.button?.window?.screen ?? NSScreen.main
        let cap = max(320, (sc?.visibleFrame.height ?? 800) - 24)
        let H = min(max(popWant, 160), cap)
        if abs(popover.contentSize.height - H) > 1 { popover.contentSize = NSSize(width: popWidth, height: H) }
    }
    // Solid: the popover's own backdrop (including its arrow) becomes opaque, matching the page painted over it.
    // Glass: macOS's usual popover material. The effect views belong to the popover's frame, found once it's shown.
    var popMaterials: [ObjectIdentifier: (NSVisualEffectView.Material, NSVisualEffectView.State)] = [:]
    func applyPopStyle() {
        guard let frame = popWeb?.window?.contentView?.superview else { return }
        let solid = popStyle == "solid"
        var views: [NSVisualEffectView] = [], stack: [NSView] = [frame]
        while let v = stack.popLast() { if let e = v as? NSVisualEffectView { views.append(e) }; if v !== popWeb { stack += v.subviews } }
        for e in views {
            let id = ObjectIdentifier(e)
            if popMaterials[id] == nil { popMaterials[id] = (e.material, e.state) }
            let was = popMaterials[id]!
            // Inactive, a material draws its flat, opaque fill instead of blurring what's behind the window.
            e.material = solid ? .windowBackground : was.0
            e.state = solid ? .inactive : was.1
        }
    }
    @objc func menuToggle() { send("toggle") }
    @objc func menuSkip() { send("skip") }
    // Checks off the running step (finishing early is a win); the page does it in the text.
    @objc func menuDone() { send("done") }
    @objc func menuStart() { showWindow(); send("start") }
    @objc func menuStartLine() { showWindow(); send("startLine") }
    @objc func menuAdd5() { send("add5") }
    @objc func menuRestart() { send("restart") }
    @objc func menuEnd() { send("end") }
    @objc func menuFocus() { send("focusMode") }
    @objc func menuSidebar() { showWindow(); send("sidebar") }
    @objc func menuHideDone() { send("hideDone") }
    @objc func menuBack() { showWindow(); send("back") }
    // Two-finger swipe goes Back / Forward, as in Safari, when System Settings → Trackpad → "Swipe between pages" is
    // set to scroll with two fingers (isSwipeTrackingFromScrollEventsEnabled). Only a gesture that starts clearly
    // sideways is taken; anything else scrolls the page as usual (the page never scrolls sideways, so nothing is lost).
    // trackSwipeEvent follows the fingers and reports whether the swipe was committed (.ended) or let go (.cancelled);
    // a direction with nowhere to go is clamped to zero, so it can't commit.
    func installSwipe() {
        NSEvent.addLocalMonitorForEvents(matching: .scrollWheel) { [weak self] e in
            guard let self, e.window === self.window, e.phase == .began, e.hasPreciseScrollingDeltas,
                  NSEvent.isSwipeTrackingFromScrollEventsEnabled, self.navBack || self.navForward,
                  abs(e.scrollingDeltaX) > abs(e.scrollingDeltaY) * 2 else { return e }
            var last: CGFloat = 0, done = false
            e.trackSwipeEvent(options: [.lockDirection, .clampGestureAmount],
                              dampenAmountThresholdMin: self.navForward ? -1 : 0, max: self.navBack ? 1 : 0) { amount, phase, _, stop in
                if amount != 0 { last = amount }
                if done { return }
                if phase == .ended { done = true; if last != 0 { self.send(last > 0 ? "back" : "forward") } }
                else if phase == .cancelled { done = true; stop.pointee = true }
            }
            return nil
        }
    }
    @objc func menuForward() { showWindow(); send("forward") }
    @objc func menuShow() { showWindow(); send("show") }
    @objc func menuPip() { setPip(!pipOn) }
    @objc func menuZoomIn() { send("zoomIn") }
    @objc func menuZoomOut() { send("zoomOut") }
    @objc func menuZoomReset() { send("zoomReset") }
    func applyZoom() { webView.pageZoom = pipOn ? 1 : zoomLevel }
    @objc func menuNewFolder() { showWindow(); send("newFolder") }
    @objc func menuMap() { showWindow(); send("map") }
    @objc func menuAhead() { showWindow(); send("ahead") }
    @objc func menuJump() { showWindow(); send("jump") }
    @objc func menuNewPlan() { showWindow(); send("newPlan") }
    @objc func menuNewProject() { showWindow(); send("newProject") }
    @objc func openSettings() { showWindow(); send("settings") }
    @objc func menuKeys() { showWindow(); send("keys") }
    func showWindow() { window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true) }

    // MARK: Theme

    // nil follows macOS; the web views' prefers-color-scheme follows this, which the page uses for "system".
    func appearance(for t: String) -> NSAppearance? {
        switch t {
        case "system": return nil
        case "light": return NSAppearance(named: .aqua)
        default: return NSAppearance(named: .darkAqua)
        }
    }

    func applyTheme(_ t: String) {
        theme = t
        let a = appearance(for: t)
        if NSApp.appearance != a { NSApp.appearance = a }
        popover?.appearance = a
        refreshBackground()
        // In "system", macOS can switch under us; the window's colour is dynamic, the web view's backdrop isn't.
        if appearanceObs == nil {
            appearanceObs = NSApp.observe(\.effectiveAppearance) { [weak self] _, _ in
                DispatchQueue.main.async { self?.refreshBackground() }
            }
        }
    }

    func refreshBackground() {
        guard window != nil else { return }
        window.backgroundColor = bg
        if #available(macOS 12.0, *) {
            var c = bg
            window.effectiveAppearance.performAsCurrentDrawingAppearance { c = bg.usingColorSpace(.sRGB) ?? bg }
            webView.underPageBackgroundColor = c
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if window != nil { showWindow() } // asked for before it's made, it comes up by itself
        return true
    }
    func windowWillClose(_ notification: Notification) { if pipOn { setPip(false) } }

    // Floating mini timer: a small window that stays above everything.
    func setPip(_ on: Bool) {
        guard on != pipOn else { return }
        pipOn = on
        if on {
            savedFrame = window.frame
            let vis = (window.screen ?? NSScreen.main)!.visibleFrame
            let size = NSSize(width: 300, height: 340)
            let frame = NSRect(x: vis.maxX - size.width - 20, y: vis.maxY - size.height - 20, width: size.width, height: size.height)
            window.level = .floating
            showWindow()
            window.setFrame(frame, display: true, animate: true)
        } else {
            window.level = .normal
            if let f = savedFrame { window.setFrame(f, display: true, animate: true) }
        }
        applyZoom()
        webView.evaluateJavaScript("window.Tempo && window.Tempo.pip(\(on))", completionHandler: nil)
    }

    // MARK: Web view plumbing

    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { injectState(w); w.reload() }
    func webView(_ w: WKWebView, didCommit navigation: WKNavigation!) { trace(w === popWeb ? "pop committed" : "main committed") }
    func webView(_ w: WKWebView, didFinish navigation: WKNavigation!) {
        trace(w === popWeb ? "pop loaded" : "main loaded")
        pushUpdate(to: w)
        if w === popWeb {
            // A save that landed while the panel was loading found no page to take it.
            if let s = latestState, s != popInjected { w.evaluateJavaScript("window.Tempo && window.Tempo.external(\(s))", completionHandler: nil) }
            popInjected = nil
            if popWaiting { showPopover() }
        }
        // Links that came with the launch. Not on "ready": that waits for a painted frame, which a sleeping screen never gives.
        if w === webView { pageReady = true; pendingShare.forEach(openShared); pendingShare = [] }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, url.scheme == "http" || url.scheme == "https" {
            NSWorkspace.shared.open(url); decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "save":
            handleSave(body, from: message.webView)
        case "syncState":
            writeSyncState(body["data"] as? String, explicit: body["explicit"] as? Bool == true)
        case "backup":
            if let tag = body["tag"] as? String, let data = body["data"] as? String { writeNamedBackup(tag: tag, data: data) }
        case "migrate":
            migratePages(body, from: message.webView)
        case "import":
            menuImport()
        case "export":
            if let n = body["name"] as? String, let md = body["md"] as? String { exportPage(name: n, md: md) }
        case "exportAll":
            if let fs = body["files"] as? [[String: Any]] { exportAll(fs) }
        case "reveal":
            revealPage(body["file"] as? String)
        case "chooseFolder":
            chooseFolder()
        case "state":
            applyState(body)
        case "cue":
            if let c = body["cue"] as? String { playCue(c) }
        case "mention":
            let title = body["title"] as? String ?? "Dynadoro"
            let text = body["body"] as? String ?? ""
            let room = body["room"] as? String ?? (body["docId"] as? String ?? "page")
            let docId = body["docId"] as? String ?? ""
            showMentionNotification(title: title, body: text, room: room, docId: docId)
        case "preview":
            if let f = body["file"] as? String { play(f, volume: volume) }
        case "previewAmb":
            if let n = body["name"] as? String { ambience = n; ambPreviewUntil = Date().addingTimeInterval(6); updateAmbience() }
        case "pip":
            setPip(!pipOn)
        case "openApp":
            popover.performClose(nil); showWindow()
            if body["focus"] as? Bool == true { send("show") }
        case "openSettings":
            popover.performClose(nil); openSettings()
        case "showKeys":
            popover.performClose(nil); menuKeys()
        case "closePop":
            popover.performClose(nil)
        case "sidebar":
            if let shown = body["shown"] as? Bool { sidebarMenuItem?.title = shown ? "Hide Sidebar" : "Show Sidebar" }
        case "focusMode":
            if let on = body["on"] as? Bool { focusMenuItem?.state = on ? .on : .off }
        case "nav":
            navBack = body["back"] as? Bool == true; navForward = body["forward"] as? Bool == true
            backMenuItem?.isEnabled = navBack; forwardMenuItem?.isEnabled = navForward
        case "hideDone":
            if let on = body["on"] as? Bool { hideDoneMenuItem?.state = on ? .on : .off }
        case "size":
            if let h = body["h"] as? Double { popWant = CGFloat(h); fitPopover() }
        case "ready":
            if traceOn, let t = body["t"] as? [String: Any] { trace("ready  page: " + t.keys.sorted().map { "\($0)=\(t[$0]!)" }.joined(separator: " ")) }
            if message.webView === webView { finishLaunch() }
        case "copy":
            if let t = body["text"] as? String { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(t, forType: .string) }
        case "haptic":
            NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now)
        case "zoom":
            if message.webView !== popWeb, let z = body["level"] as? Double { zoomLevel = CGFloat(min(max(z, 0.5), 2)); applyZoom() }
        case "openURL":
            if let u = body["url"] as? String, let url = URL(string: u), ["http", "https"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
        case "theme":
            if let t = body["theme"] as? String { applyTheme(t) }
        case "quit":
            NSApp.terminate(nil)
        case "update":
            if body["action"] as? String == "install" { installUpdate() } else { checkForUpdates(manual: true) }
        default: break
        }
    }

    func applyState(_ body: [String: Any]) {
        let was = phase
        phase = body["phase"] as? String ?? "idle"
        // The page just held a block for you: if it decided on an old idle reading, a fresh one lets it run.
        if was == "running" && phase == "ready" { sendPresence(idleSeconds()) }
        title = body["title"] as? String ?? ""
        isBreak = body["isBreak"] as? Bool ?? false
        pausedRemaining = (body["remaining"] as? Double ?? 0) / 1000
        pausedTotal = max(1, (body["total"] as? Double ?? 0) / 1000)
        quiet = body["quiet"] as? Bool ?? false
        if let s = body["settings"] as? [String: Any] {
            pack = s["sound"] as? String ?? "bowl"
            ambience = s["ambience"] as? String ?? "off"
            volume = Float((s["volume"] as? Double ?? 70) / 100)
            warnOn = s["warn"] as? Bool ?? true
            barStyle = s["barStyle"] as? String ?? "clock"
            barTitle = s["barTitle"] as? Bool ?? false
            autoCheck = s["autoUpdate"] as? Bool ?? true
            let ps = s["popStyle"] as? String ?? "glass"
            if ps != popStyle { popStyle = ps; applyPopStyle() }
        }
        let raw = body["timeline"] as? [[String: Any]] ?? []
        timeline = raw.compactMap { d in
            guard let s = d["startAt"] as? Double, let e = d["endAt"] as? Double else { return nil }
            return Segment(startAt: Date(timeIntervalSince1970: s / 1000), endAt: Date(timeIntervalSince1970: e / 1000),
                           title: d["title"] as? String ?? "", isBreak: d["isBreak"] as? Bool ?? false,
                           cue: d["cue"] as? String ?? "focus",
                           nTitle: d["nTitle"] as? String ?? "Dynadoro", nBody: d["nBody"] as? String ?? "",
                           holdAway: d["holdAway"] as? Bool ?? false)
        }
        lastPassed = timeline.filter { $0.endAt <= Date() }.count
        scheduleNotifications()
        updateActivity()
        updateAmbience()
        refreshStatus()
    }

    // MARK: Pages sent as links

    @objc func menuCopyLink() { showWindow(); send("copyLink") }
    // dynadoro://open?p=… : the browser version hands a page over ("Open in the Mac app"). The page itself checks it.
    func application(_ application: NSApplication, open urls: [URL]) {
        for u in urls where u.scheme == "dynadoro" {
            guard let p = URLComponents(url: u, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "p" })?.value,
                  p.count < 300_000, p.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }) else { continue }
            if pageReady { openShared(p) } else { pendingShare.append(p) }
        }
    }
    func openShared(_ code: String) {
        showWindow()
        webView.evaluateJavaScript("window.Tempo && window.Tempo.openShared('\(code)')", completionHandler: nil)
    }

    // MARK: Clock

    // Cues + menu bar run natively so they stay exact even when the window is hidden.
    func tick() {
        let now = Date()
        if phase == "running", !timeline.isEmpty {
            let passed = timeline.filter { $0.endAt <= now }.count
            if passed > lastPassed {
                let seg = timeline[passed - 1]
                lastPassed = passed
                // The page decides whether the next focus block waits for you; tell it how long the Mac's been idle
                // first. Away, the block will wait, so don't sound its start to an empty room.
                let idle = idleSeconds()
                sendPresence(idle)
                if !quiet && !(seg.holdAway && idle >= 120) { playCue(seg.cue) }
                send("tick")
            } else if now.timeIntervalSince(presenceSent) >= 10 {
                sendPresence(idleSeconds())
            }
            if warnOn, !quiet, let cur = timeline.first(where: { $0.endAt > now }) {
                let rem = cur.endAt.timeIntervalSince(now), len = cur.endAt.timeIntervalSince(cur.startAt)
                let key = cur.endAt.timeIntervalSince1970
                if len >= 180, rem <= 60, rem > 50, !warned.contains(key) {
                    warned.insert(key)
                    if pack != "off" { play("\(pack)-warn", volume: volume * 0.8) }
                }
            }
        }
        updateAmbience()
        refreshStatus()
    }

    // MARK: Presence

    // Seconds since the last keyboard, mouse or trackpad input anywhere on the Mac (not just in Dynadoro).
    func idleSeconds() -> Double {
        guard let any = CGEventType(rawValue: ~0) else { return 0 }
        return CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: any)
    }
    var presenceSent = Date.distantPast
    func sendPresence(_ idle: Double) {
        presenceSent = Date()
        webView.evaluateJavaScript("window.Tempo && window.Tempo.presence && window.Tempo.presence(\(Int(idle)))", completionHandler: nil)
    }

    // MARK: Sound

    func playCue(_ cue: String) { if pack != "off" { play("\(pack)-\(cue)", volume: volume) } }

    func play(_ name: String, volume v: Float) {
        let url = soundsDir.appendingPathComponent("\(name).m4a")
        guard let p = try? AVAudioPlayer(contentsOf: url) else { return }
        p.volume = v
        p.prepareToPlay()
        p.play()
        players.removeAll { !$0.isPlaying }
        players.append(p)
    }

    // Ambience breathes with the session: fades in just after a focus block starts,
    // thins out over its last ten seconds, and is silent during breaks and pauses.
    func updateAmbience() {
        let now = Date()
        var target: Float = 0
        if ambience != "off" {
            if phase == "running", let cur = timeline.first(where: { $0.endAt > now }), !cur.isBreak {
                let rem = cur.endAt.timeIntervalSince(now), el = now.timeIntervalSince(cur.startAt)
                target = el < 1.5 ? 0 : volume * 0.5 * Float(min(1, max(0, rem / 10)))
            }
            if now < ambPreviewUntil { target = max(target, volume * 0.5) }
        }
        if target > 0 {
            ambStopWork?.cancel(); ambStopWork = nil
            if ambPlayer == nil || ambName != ambience {
                ambPlayer?.stop()
                let url = soundsDir.appendingPathComponent("amb-\(ambience).m4a")
                guard let p = try? AVAudioPlayer(contentsOf: url) else { return }
                p.numberOfLoops = -1; p.volume = 0; p.prepareToPlay(); p.play()
                ambPlayer = p; ambName = ambience; ambTarget = 0
            }
            if abs(target - ambTarget) > 0.004 {
                let fade: TimeInterval = target > ambTarget ? (ambTarget < 0.01 ? 5 : 0.4) : 0.4
                ambPlayer?.setVolume(target, fadeDuration: fade)
                ambTarget = target
            }
        } else if let p = ambPlayer, ambTarget > 0 {
            p.setVolume(0, fadeDuration: 2.5)
            ambTarget = 0
            let work = DispatchWorkItem { [weak self] in
                guard let self, self.ambTarget == 0 else { return }
                self.ambPlayer?.stop(); self.ambPlayer = nil; self.ambName = ""
            }
            ambStopWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.8, execute: work)
        }
    }

    // MARK: Menu bar item

    func refreshStatus() {
        guard let b = statusItem?.button else { return }
        let now = Date()
        var rem = 0.0, total = 1.0, t = title, brk = isBreak, active = false
        if phase == "running", let cur = timeline.first(where: { $0.endAt > now }) {
            rem = cur.endAt.timeIntervalSince(now); total = max(1, cur.endAt.timeIntervalSince(cur.startAt))
            t = cur.title; brk = cur.isBreak; active = true
        } else if phase == "paused" {
            rem = pausedRemaining; total = pausedTotal; active = true
        }
        if !active {
            guard statusKey != "idle|\(phase)" else { return }
            statusKey = "idle|\(phase)"
            b.image = phase == "ready" ? symbol("play.circle") : markImage(0.75, track: false)
            b.attributedTitle = NSAttributedString(string: "")
            b.toolTip = phase == "ready" ? "Ready when you are" : phase == "done" ? "Plan complete" : "Dynadoro"
            return
        }
        let tip = "\(t) · \(clock(rem)) left"
        if b.toolTip != tip { b.toolTip = tip }
        let f = max(0, min(1, rem / total))
        var glyph: ((Double) -> NSImage)? = nil
        var txt = ""
        var font = NSFont.monospacedDigitSystemFont(ofSize: 13, weight: .medium)
        var baseline: CGFloat = 0
        switch barStyle {
        case "minutes": txt = rem < 60 ? "<1m" : "\(Int(ceil(rem / 60)))m"
        case "pie": glyph = pieImage
        case "bar": glyph = barImage
        case "dots":
            let n = max(0, min(5, Int(ceil(f * 5))))
            txt = String(repeating: "●", count: n) + String(repeating: "○", count: 5 - n)
            font = NSFont.systemFont(ofSize: 8.5); baseline = 1.5
        case "moon": txt = ["🌑", "🌘", "🌗", "🌖", "🌕"][Int((f * 4).rounded())]
        case "face": txt = face(f, rem, brk)
        case "words": txt = words(f, rem); font = NSFont.systemFont(ofSize: 13, weight: .medium)
        case "icon": glyph = { self.markImage($0, track: true) }
        default: txt = clock(rem)
        }
        // The tick runs 4 times a second but the item changes about once a second (a drawn glyph, in steps of 1/200).
        // Redrawing it when nothing changed kept Dynadoro at ~3% CPU for as long as a block ran.
        let key = "\(phase)|\(barStyle)|\(barTitle)|\(t)|\(brk)|\(txt)|\(glyph == nil ? -1 : Int((f * 200).rounded()))"
        guard key != statusKey else { return }
        statusKey = key
        var img = glyph?(f)
        if phase == "paused" { img = symbol("pause.circle") }
        else if brk && img == nil && barStyle != "face" { img = symbol("cup.and.saucer") } // the faces have their own break set
        var parts: [NSAttributedString] = []
        if !txt.isEmpty { parts.append(NSAttributedString(string: txt, attributes: [.font: font, .baselineOffset: baseline])) }
        if barTitle && !t.isEmpty {
            let short = t.count > 22 ? String(t.prefix(21)) + "…" : t
            parts.append(NSAttributedString(string: (parts.isEmpty ? "" : "  ") + short, attributes: [.font: NSFont.systemFont(ofSize: 13)]))
        }
        let s = NSMutableAttributedString(string: (img != nil && !parts.isEmpty) ? " " : "")
        parts.forEach { s.append($0) }
        b.image = img
        b.attributedTitle = s
    }

    // The "face" style: a smiley that lives through the block. Focus goes fresh → settled → deep in it → pushing →
    // nearly there, and cheers in the last minute. A break goes cool → unwinding → yawning, and salutes back to work.
    // Keep in step with FACES in web/app.js and site/demo.js.
    func face(_ f: Double, _ rem: Double, _ brk: Bool) -> String {
        if brk {
            if rem <= 60 { return "🫡" }
            return f > 0.66 ? "😎" : f > 0.33 ? "😌" : "🥱"
        }
        if rem <= 60 { return "🥳" }
        if f > 0.85 { return "😀" }
        if f > 0.7 { return "🙂" }
        if f > 0.55 { return "😌" }
        if f > 0.4 { return "🧐" }
        if f > 0.25 { return "😤" }
        if f > 0.1 { return "😅" }
        return "😮‍💨"
    }

    func words(_ f: Double, _ rem: Double) -> String {
        if rem <= 60 { return "last minute" }
        if f > 0.85 { return "just started" }
        if f > 0.62 { return "¾ left" }
        if f > 0.38 { return "half left" }
        if f > 0.15 { return "¼ left" }
        return "almost done"
    }

    func clock(_ seconds: Double) -> String {
        let s = max(0, Int(ceil(seconds)))
        let h = s / 3600, m = (s % 3600) / 60, x = s % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, x) : String(format: "%02d:%02d", m, x)
    }

    func symbol(_ name: String) -> NSImage? {
        let img = NSImage(systemSymbolName: name, accessibilityDescription: "Dynadoro")?
            .withSymbolConfiguration(.init(pointSize: 13, weight: .medium))
        img?.isTemplate = true
        return img
    }

    func template(_ size: NSSize, _ draw: @escaping (NSRect) -> Void) -> NSImage {
        let img = NSImage(size: size, flipped: false) { r in draw(r); return true }
        img.isTemplate = true
        return img
    }

    func pieImage(_ f: Double) -> NSImage {
        template(NSSize(width: 16, height: 16)) { _ in
            let c = NSPoint(x: 8, y: 8)
            NSColor.black.setStroke()
            let ring = NSBezierPath(ovalIn: NSRect(x: 1.6, y: 1.6, width: 12.8, height: 12.8)); ring.lineWidth = 1.3; ring.stroke()
            if f > 0.001 {
                let p = NSBezierPath(); p.move(to: c)
                p.appendArc(withCenter: c, radius: 4.6, startAngle: 90, endAngle: 90 - 360 * CGFloat(f), clockwise: true)
                p.close(); NSColor.black.setFill(); p.fill()
            }
        }
    }

    func barImage(_ f: Double) -> NSImage {
        template(NSSize(width: 28, height: 16)) { _ in
            NSColor.black.setStroke()
            let outer = NSBezierPath(roundedRect: NSRect(x: 1, y: 4, width: 26, height: 8), xRadius: 3, yRadius: 3)
            outer.lineWidth = 1.2; outer.stroke()
            let w = max(0, 22 * CGFloat(f))
            if w > 0.5 { NSColor.black.setFill(); NSBezierPath(roundedRect: NSRect(x: 3, y: 6, width: w, height: 4), xRadius: 1.6, yRadius: 1.6).fill() }
        }
    }

    // Dynadoro's mark: a ring that empties as the block runs.
    func markImage(_ f: Double, track: Bool) -> NSImage {
        template(NSSize(width: 16, height: 16)) { _ in
            let c = NSPoint(x: 8, y: 8)
            if track {
                NSColor.black.withAlphaComponent(0.28).setStroke()
                let t = NSBezierPath(ovalIn: NSRect(x: 2.2, y: 2.2, width: 11.6, height: 11.6)); t.lineWidth = 2; t.stroke()
            }
            NSColor.black.setStroke()
            let a = NSBezierPath()
            a.appendArc(withCenter: c, radius: 5.8, startAngle: 90, endAngle: 90 - 360 * CGFloat(max(0.02, f)), clockwise: true)
            a.lineWidth = 2; a.lineCapStyle = .round; a.stroke()
        }
    }

    // MARK: Notifications

    func scheduleNotifications() {
        if scratch {
            let on = phase == "running" && !quiet
            trace("notifications: " + (on ? timeline.filter { $0.endAt.timeIntervalSinceNow > 0.5 }.map { "\($0.nTitle) in \(Int($0.endAt.timeIntervalSinceNow.rounded()))s" }.joined(separator: ", ") : "none"))
            return
        }
        let center = UNUserNotificationCenter.current()
        center.removeAllPendingNotificationRequests()
        guard phase == "running", !quiet else { return }
        for (i, seg) in timeline.enumerated() where seg.endAt.timeIntervalSinceNow > 0.5 {
            let content = UNMutableNotificationContent()
            content.title = seg.nTitle
            content.body = seg.nBody
            content.interruptionLevel = .timeSensitive
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: seg.endAt.timeIntervalSinceNow, repeats: false)
            center.add(UNNotificationRequest(identifier: "tempo.\(i)", content: content, trigger: trigger))
        }
    }

    func showMentionNotification(title: String, body: String, room: String, docId: String) {
        let id = "tempo.mention.\(room)"
        if scratch {
            trace("mention notification: \(title) | \(body) [\(id)]")
            return
        }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.userInfo = ["docId": docId, "room": room]
        // Delivered immediately with no trigger so scheduleNotifications()'s removeAllPendingNotificationRequests() never drops it.
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }

    func updateActivity() {
        if phase == "running", activity == nil {
            activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep], reason: "Timer running")
        } else if phase != "running", let a = activity {
            ProcessInfo.processInfo.endActivity(a); activity = nil
        }
    }

    // Banners only when Dynadoro isn't in front (the chime is ours), except mentions which are already suppressed when viewing that page.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        if notification.request.identifier.hasPrefix("tempo.mention.") {
            completionHandler([.banner, .list, .sound])
        } else {
            completionHandler(window.isKeyWindow ? [] : [.banner, .list])
        }
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let id = response.notification.request.identifier
        let docId = response.notification.request.content.userInfo["docId"] as? String
        DispatchQueue.main.async {
            if id == "tempo.update" {
                self.openSettings()
            } else if id.hasPrefix("tempo.mention."), let docId, !docId.isEmpty {
                self.showWindow()
                self.openPage(docId)
            } else {
                self.menuShow()
            }
        }
        completionHandler()
    }
}

// MARK: - Updates
// Releases are GitHub releases on manghat/dynadoro (manghat/tempo before 2.7; GitHub redirects it) (made by release.sh). Dynadoro looks for the latest one at most
// once a day; installing is always the user's choice. The check is a plain GET: no identifiers, nothing from the
// user's pages. docs/ARCHITECTURE.md "Updates" lists what every installed copy depends on; don't change those.
// For testing, launch the binary with TEMPO_UPDATE_FEED=<url> to use another feed.
extension AppDelegate {
    static let releasesAPI = URL(string: "https://api.github.com/repos/manghat/dynadoro/releases/latest")!
    static let releasesPage = URL(string: "https://github.com/manghat/dynadoro/releases/latest")!
    // A second feed on the site, in the same shape as GitHub's. Nothing is published there today; it's the way to
    // reach installed copies if the GitHub repo or its release assets ever have to change.
    static let mirrorFeed = URL(string: "https://dynadoro.app/latest.json")!
    // The public half of the release signing key (mac/update-key.swift). An update installs only if Dynadoro.zip.sig
    // is this key's signature of the downloaded Dynadoro.zip.
    static let updatePublicKey = "L8tYcm9zXoyrgPFyE8S7bfrgPiVlaYeMjYcgNyV6jpo="
    static let lastCheckKey = "LastUpdateCheck", notifiedKey = "NotifiedUpdate"
    // A version that can't be installed on this Mac (it needs a newer macOS, or it didn't start and was rolled
    // back), and why. Checks treat it as current, so it isn't offered again; a later version still is.
    static let skipKey = "SkipUpdate", skipNoteKey = "SkipUpdateNote"

    var currentVersion: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0" }

    static func isNewer(_ a: String, than b: String) -> Bool {
        let x = a.split(separator: ".").map { Int($0) ?? 0 }, y = b.split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(x.count, y.count) {
            let p = i < x.count ? x[i] : 0, q = i < y.count ? y[i] : 0
            if p != q { return p > q }
        }
        return false
    }

    func startUpdateChecks() {
        // The first look waits until the web view has sent its settings (so a switched-off check stays off).
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in self?.checkIfDue() }
        updateTimer = Timer.scheduledTimer(withTimeInterval: 3 * 3600, repeats: true) { [weak self] _ in self?.checkIfDue() }
    }

    // After an update the helper leaves the previous version next to this one, as Dynadoro.app.old, and puts it back if
    // this one never comes up. Being up for a few seconds is the all-clear, so the old copy can go.
    // The update from Tempo (2.6 and before) leaves Tempo.app.old, and renameBundleIfNeeded moved this one to Dynadoro.app.
    func confirmUpdate() {
        let here = Bundle.main.bundleURL
        for old in [URL(fileURLWithPath: here.path + ".old"), here.deletingLastPathComponent().appendingPathComponent("Tempo.app.old")]
        where FileManager.default.fileExists(atPath: old.path) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { try? FileManager.default.removeItem(at: old) }
        }
    }

    func checkIfDue() {
        guard autoCheck, updateStatus != "checking", updateStatus != "downloading", updateStatus != "available" else { return }
        let last = UserDefaults.standard.double(forKey: Self.lastCheckKey)
        // Also re-check while a known update is still waiting, so it shows again after a relaunch.
        let d = UserDefaults.standard
        let waiting = d.string(forKey: Self.notifiedKey).map { Self.isNewer($0, than: currentVersion) && $0 != d.string(forKey: Self.skipKey) } ?? false
        if waiting || Date().timeIntervalSince1970 - last > 20 * 3600 { checkForUpdates(manual: false) }
    }

    @objc func menuCheckUpdates() {
        openSettings()
        if updateStatus != "available" && updateStatus != "downloading" { checkForUpdates(manual: true) }
    }

    struct Release { let version: String; let zip: URL; let sig: URL?; let page: URL? }

    static var testFeed: Bool { ProcessInfo.processInfo.environment["TEMPO_UPDATE_FEED"] != nil }

    // Reads a feed in GitHub's "latest release" shape: tag_name, html_url, assets[name, browser_download_url].
    static func release(from data: Data?) -> Release? {
        guard let data, let j = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let tag = j["tag_name"] as? String else { return nil }
        let assets = j["assets"] as? [[String: Any]] ?? []
        func asset(_ name: String) -> URL? {
            (assets.first { $0["name"] as? String == name }?["browser_download_url"] as? String).flatMap(URL.init(string:))
                .flatMap { $0.scheme == "https" || (testFeed && $0.scheme == "http") ? $0 : nil }
        }
        guard let zip = asset("Dynadoro.zip") else { return nil }
        return Release(version: tag.hasPrefix("v") ? String(tag.dropFirst()) : tag, zip: zip, sig: asset("Dynadoro.zip.sig"),
                       page: (j["html_url"] as? String).flatMap(URL.init(string:)))
    }

    func checkForUpdates(manual: Bool) {
        guard updateStatus != "checking", updateStatus != "downloading" else { return }
        // Both feeds are asked and the newest release wins, so a stale or missing mirror changes nothing,
        // and a GitHub that has moved on still leaves the mirror. Either way the signature decides what installs.
        let feeds = ProcessInfo.processInfo.environment["TEMPO_UPDATE_FEED"].map { $0.split(separator: " ").compactMap { URL(string: String($0)) } }
            ?? [Self.releasesAPI, Self.mirrorFeed]
        if manual { setUpdate("checking") }
        let group = DispatchGroup()
        var found: [Release] = []
        for feed in feeds {
            var req = URLRequest(url: feed, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
            req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
            req.setValue("Dynadoro/\(currentVersion)", forHTTPHeaderField: "User-Agent")
            group.enter()
            URLSession.shared.dataTask(with: req) { data, resp, err in
                let r = err == nil && (resp as? HTTPURLResponse)?.statusCode == 200 ? Self.release(from: data) : nil
                DispatchQueue.main.async { if let r { found.append(r) }; group.leave() }
            }.resume()
        }
        group.notify(queue: .main) { [weak self] in
            guard let self else { return }
            guard let best = found.max(by: { Self.isNewer($1.version, than: $0.version) }) else {
                // A quiet background check that fails just tries again later.
                self.setUpdate(manual ? "error" : "idle", error: manual ? "Couldn't reach GitHub. Try again in a bit." : "")
                return
            }
            UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: Self.lastCheckKey)
            self.updatePage = best.page ?? Self.releasesPage
            let d = UserDefaults.standard
            if best.version == d.string(forKey: Self.skipKey) {
                self.setUpdate("current", error: d.string(forKey: Self.skipNoteKey) ?? ""); return
            }
            guard Self.isNewer(best.version, than: self.currentVersion) else { self.setUpdate("current"); return }
            self.updateLatest = best.version; self.updateZip = best.zip; self.updateSig = best.sig
            self.setUpdate("available")
            self.notifyUpdate(best.version, banner: !manual)
            if Self.testFeed,
               ProcessInfo.processInfo.environment["TEMPO_UPDATE_INSTALL"] == "1" { self.installUpdate() }   // testing only
        }
    }

    // One banner per new version, so someone who lives in the menu bar still hears about it.
    func notifyUpdate(_ v: String, banner: Bool) {
        guard UserDefaults.standard.string(forKey: Self.notifiedKey) != v else { return }
        UserDefaults.standard.set(v, forKey: Self.notifiedKey)
        guard banner else { return }
        let c = UNMutableNotificationContent()
        c.title = "Dynadoro \(v) is ready"
        c.body = "Click to update. Your pages and any running timer carry over."
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "tempo.update", content: c, trigger: nil))
    }

    func setUpdate(_ status: String, error: String = "") {
        updateStatus = status; updateError = error
        updateMenuItem?.title = status == "available" ? "Update to Dynadoro \(updateLatest)…" : "Check for Updates…"
        pushUpdate()
    }

    func pushUpdate(to target: WKWebView? = nil) {
        let info: [String: Any] = ["status": updateStatus, "current": currentVersion, "latest": updateLatest,
                                   "error": updateError, "page": updatePage?.absoluteString ?? Self.releasesPage.absoluteString]
        guard let d = try? JSONSerialization.data(withJSONObject: info), let s = String(data: d, encoding: .utf8) else { return }
        let views = target.map { [$0] } ?? liveViews
        for w in views { w.evaluateJavaScript("window.Tempo && window.Tempo.update && window.Tempo.update(\(s))", completionHandler: nil) }
    }

    enum Staged { case ready(URL), failed(String), unsupported(String) }

    func installUpdate() {
        guard updateStatus == "available", let zip = updateZip else { return }
        let fm = FileManager.default, dest = Bundle.main.bundleURL
        // Dynadoro can only swap itself if it may write where it lives. Otherwise (a read-only folder, or macOS
        // running a translocated copy) the release page is the way.
        if dest.path.contains("/AppTranslocation/") || !fm.isWritableFile(atPath: dest.deletingLastPathComponent().path)
            || !fm.isWritableFile(atPath: dest.path) {
            NSWorkspace.shared.open(updatePage ?? Self.releasesPage); return
        }
        let expect = updateLatest
        let unsigned = "This download isn't signed by Dynadoro, so it wasn't installed. Get Dynadoro from the release page."
        guard let sigURL = updateSig else { setUpdate("available", error: unsigned); return }
        setUpdate("downloading")
        let done: (Staged) -> Void = { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                switch result {
                case .ready(let app): self.relaunch(into: app, version: expect)
                case .failed(let why): self.setUpdate("available", error: why)
                case .unsupported(let why):
                    UserDefaults.standard.set(expect, forKey: Self.skipKey)
                    UserDefaults.standard.set(why, forKey: Self.skipNoteKey)
                    self.updateLatest = ""; self.setUpdate("current", error: why)
                }
            }
        }
        let failed = Staged.failed("The download didn't work. Try again, or get it from the release page.")
        URLSession.shared.dataTask(with: sigURL) { [weak self] sigData, sresp, serr in
            guard let self, serr == nil, (sresp as? HTTPURLResponse)?.statusCode == 200, let sigData else { done(failed); return }
            URLSession.shared.downloadTask(with: zip) { tmp, resp, err in
                // `tmp` is deleted when this handler returns, so unpack it here.
                guard let tmp, err == nil, (resp as? HTTPURLResponse)?.statusCode == 200 else { done(failed); return }
                done(self.stage(tmp, signature: sigData, version: expect) ?? .failed(unsigned))
            }.resume()
        }.resume()
    }

    // Checks the download is signed with the release key, then unzips it and checks it really is a Dynadoro of the
    // expected version, intact, that runs on this Mac. Nil means the signature didn't match.
    func stage(_ zip: URL, signature: Data, version: String) -> Staged? {
        guard let zipData = try? Data(contentsOf: zip), let keyData = Data(base64Encoded: Self.updatePublicKey),
              let key = try? Curve25519.Signing.PublicKey(rawRepresentation: keyData),
              let sig = Data(base64Encoded: String(decoding: signature, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)),
              key.isValidSignature(sig, for: zipData) else { return nil }
        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appendingPathComponent("DynadoroUpdate-\(UUID().uuidString)", isDirectory: true)
        let z = dir.appendingPathComponent("Dynadoro.zip"), app = dir.appendingPathComponent("Dynadoro.app")
        guard (try? fm.createDirectory(at: dir, withIntermediateDirectories: true)) != nil,
              (try? fm.moveItem(at: zip, to: z)) != nil,
              runTool("/usr/bin/ditto", ["-x", "-k", z.path, dir.path]),
              let info = NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist")),
              info["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier,
              info["CFBundleShortVersionString"] as? String == version,
              runTool("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path]) else {
            try? fm.removeItem(at: dir)
            return .failed("The download didn't work. Try again, or get it from the release page.")
        }
        try? fm.removeItem(at: z)
        // A version that needs a newer macOS would be swapped in and then refuse to open.
        if let min = info["LSMinimumSystemVersion"] as? String {
            let p = min.split(separator: ".").map { Int($0) ?? 0 }
            let need = OperatingSystemVersion(majorVersion: p.first ?? 0, minorVersion: p.count > 1 ? p[1] : 0, patchVersion: p.count > 2 ? p[2] : 0)
            if !ProcessInfo.processInfo.isOperatingSystemAtLeast(need) {
                try? fm.removeItem(at: dir)
                return .unsupported("Dynadoro \(version) needs macOS \(min) or later. You have the latest Dynadoro for this Mac.")
            }
        }
        return .ready(app)
    }

    func runTool(_ path: String, _ args: [String]) -> Bool {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: path); p.arguments = args
        p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
        do { try p.run(); p.waitUntilExit(); return p.terminationStatus == 0 } catch { return false }
    }

    // A small shell helper waits for Dynadoro to quit (state is saved on the way out), swaps the bundle, and opens the
    // new one. The old one stays as Dynadoro.app.old until the new one has been up a few seconds (confirmUpdate);
    // if the new one never comes up, the helper puts the old one back, opens it, and skips that version from then on.
    func relaunch(into app: URL, version: String) {
        let script = """
        while /bin/kill -0 "$1" 2>/dev/null; do /bin/sleep 0.2; done
        /bin/rm -rf "$2.old"
        if /bin/mv "$2" "$2.old"; then
          if /bin/mv "$3" "$2"; then
            /usr/bin/xattr -dr com.apple.quarantine "$2" 2>/dev/null
            /usr/bin/open "$2"
            i=0; while [ -e "$2.old" ] && [ $i -lt 60 ]; do /bin/sleep 0.5; i=$((i+1)); done
            if [ -e "$2.old" ] && ! /usr/bin/pgrep -f "$2/Contents/MacOS/Dynadoro" >/dev/null; then
              /bin/rm -rf "$2" && /bin/mv "$2.old" "$2"
              /usr/bin/defaults write "$7" SkipUpdate -string "$5"
              /usr/bin/defaults write "$7" SkipUpdateNote -string "Dynadoro $5 didn't start on this Mac, so Dynadoro went back to $6."
              /usr/bin/open "$2"
            fi
          else /bin/mv "$2.old" "$2"; /usr/bin/open "$2"; fi
        else /usr/bin/open "$2"; fi
        /bin/rm -rf "$4"
        """
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/bash")
        p.arguments = ["-c", script, "dynadoro-update", String(getpid()), Bundle.main.bundleURL.path, app.path,
                       app.deletingLastPathComponent().path, version, currentVersion,
                       Bundle.main.bundleIdentifier ?? "app.tempo.timer"]
        do { try p.run() } catch {
            setUpdate("available", error: "Dynadoro couldn't restart itself. Get the update from the release page."); return
        }
        // Not NSApp.terminate directly: we're inside a main-queue block, and the quit waits on main-queue
        // callbacks (the views' flush, the 1.5s fallback) that can't run until this block returns.
        NSApp.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0)
    }
}

// MARK: - Pages on disk
// Each page is a Markdown file in one folder (~/Dynadoro by default; docs/ARCHITECTURE.md "Pages on disk").
// The web side owns the format, names and merging; this side owns the folder and the bytes: listing, atomic writes,
// renames, the Trash, and watching for edits made in other apps. It never overwrites a file that belongs to
// another page, and before it first rewrites a file Dynadoro didn't write, it keeps a copy of the original.
extension AppDelegate {
    var documentsDir: URL { URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Documents", isDirectory: true) }
    var iCloudDrive: URL { URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Mobile Documents/com~apple~CloudDocs", isDirectory: true) }
    var defaultPagesDir: URL { URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Dynadoro", isDirectory: true) }
    var supportDir: URL { stateURL.deletingLastPathComponent() }

    func setupPages() {
        let state = latestState.flatMap { $0.data(using: .utf8) }.flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
        if let p = state?["folder"] as? String, !p.isEmpty {
            let saved = URL(fileURLWithPath: (p as NSString).expandingTildeInPath, isDirectory: true)
            pagesDir = renameLegacyFolder(saved)
            if pagesDir != saved { rememberFolder(pagesDir) }
        } else {
            pagesDir = defaultPagesDir
        }
        // First launch of the Markdown build: keep the old state file exactly as it was.
        if let s = state, ((s["v"] as? Double) ?? 0) < 4 { backupState(tag: "pre-markdown") }
        // First launch of the build with folders: the same.
        if let s = state, s["docs"] != nil, s["folders"] == nil { backupState(tag: "pre-folders") }
        // The folders and files the copy knows of, so a folder that's skipped or can't be read at launch keeps its pages too.
        let files = (state?["docs"] as? [[String: Any]] ?? []).compactMap { $0["file"] as? String }
        pendingFiles = files
        for d in files.map({ ($0 as NSString).deletingLastPathComponent }) + (state?["folders"] as? [String] ?? []) {
            var at = d
            while !at.isEmpty { ours.insert(Self.dirKey(at)); at = (at as NSString).deletingLastPathComponent }
        }
        rescanAll()
        watchPages()
    }

    // Until 2.7 the app was Tempo, and so was its pages folder. A folder called Tempo in its usual place (iCloud Drive
    // or ~/Documents) is renamed to Dynadoro once, the whole folder in one move, only if nothing is called that yet.
    // Returns the folder to use.
    func renameLegacyFolder(_ dir: URL) -> URL {
        let fm = FileManager.default, parent = dir.deletingLastPathComponent().standardizedFileURL.path
        guard dir.lastPathComponent == "Tempo", [iCloudDrive, documentsDir].contains(where: { $0.standardizedFileURL.path == parent }),
              fm.fileExists(atPath: dir.path) else { return dir }
        let to = dir.deletingLastPathComponent().appendingPathComponent("Dynadoro", isDirectory: true)
        guard !fm.fileExists(atPath: to.path), (try? fm.moveItem(at: dir, to: to)) != nil else { return dir }
        return to
    }

    // A saved folder that moved: write the new path into the state before the page reads it.
    func rememberFolder(_ dir: URL) {
        guard var o = latestState.flatMap({ $0.data(using: .utf8) }).flatMap({ (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }),
              o["folder"] != nil else { return }
        backupState(tag: "pre-dynadoro")
        o["folder"] = dir.path
        guard let d = try? JSONSerialization.data(withJSONObject: o), let s = String(data: d, encoding: .utf8) else { return }
        latestState = s
        try? s.write(to: stateURL, atomically: true, encoding: .utf8)
    }

    func backupState(tag: String) {
        let fm = FileManager.default
        let names = (try? fm.contentsOfDirectory(atPath: supportDir.path)) ?? []
        guard fm.fileExists(atPath: stateURL.path), !names.contains(where: { $0.hasSuffix("-\(tag).json") }) else { return }
        let f = DateFormatter(); f.dateFormat = "yyyyMMdd-HHmmss"; f.locale = Locale(identifier: "en_US_POSIX")
        try? fm.copyItem(at: stateURL, to: supportDir.appendingPathComponent("state.backup-\(f.string(from: Date()))-\(tag).json"))
    }

    var folderDisplay: String {
        let home = NSHomeDirectory(), p = pagesDir.path
        return p.hasPrefix(home + "/") ? "~" + p.dropFirst(home.count) : p
    }
    static func isPageName(_ n: String) -> Bool {
        let e = (n as NSString).pathExtension.lowercased()
        return !n.hasPrefix(".") && (e == "md" || e == "markdown")
    }
    func isSafeName(_ n: String) -> Bool {
        !n.isEmpty && !n.contains("/") && !n.hasPrefix(".") && n.utf8.count < 250 && Self.isPageName(n)
    }
    // A folder inside the pages folder ("Clients/Northwind"): never hidden, never a way out of it.
    func isSafeDir(_ p: String) -> Bool {
        let parts = p.split(separator: "/", omittingEmptySubsequences: false)
        return !p.isEmpty && parts.count <= Self.maxDepth && parts.allSatisfy { !$0.isEmpty && !$0.hasPrefix(".") && $0.utf8.count < 250 && !$0.contains("\0") }
    }
    // A page's file, in the pages folder or a folder in it.
    func isSafePath(_ p: String) -> Bool {
        let u = p as NSString, dir = u.deletingLastPathComponent
        return !p.hasPrefix("/") && isSafeName(u.lastPathComponent) && (dir.isEmpty ? !p.contains("/") : isSafeDir(dir) && p == dir + "/" + u.lastPathComponent)
    }
    static let maxDepth = 12
    func read(_ u: URL) -> String? {
        guard let d = try? Data(contentsOf: u) else { return nil }
        return String(data: d, encoding: .utf8) ?? String(decoding: d, as: UTF8.self)
    }
    // The page id in a file's front matter (top-level `id:`), so Dynadoro knows which file is whose.
    static func frontMatter(_ s: String) -> [String] {
        let lines = s.split(separator: "\n", omittingEmptySubsequences: false).map { String($0).trimmingCharacters(in: CharacterSet(charactersIn: "\r")) }
        guard let first = lines.first, first.trimmingCharacters(in: .whitespaces) == "---" else { return [] }
        var out: [String] = []
        for l in lines.dropFirst() {
            let t = l.trimmingCharacters(in: .whitespaces)
            if t == "---" || t == "..." { return out }
            out.append(l)
        }
        return []
    }
    static func idOf(_ s: String) -> String? {
        for l in frontMatter(s) where l.hasPrefix("id:") {
            let v = l.dropFirst(3).trimmingCharacters(in: .whitespaces).trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
            return v.isEmpty ? nil : v
        }
        return nil
    }
    static func isTempoFile(_ s: String) -> Bool { frontMatter(s).contains { $0.hasPrefix("tempo:") } }

    // MARK: Listing and watching

    // `dirs` is every folder in it. `shown` leaves out folders that only hold other things (pictures, say).
    struct Listing { var ok: Bool; var error: String; var files: [String: String]; var pending: [String]; var dirs: [String] = []; var shown: [String] = [] }

    // Pages by path ("Clients/Northwind/Site.md"), in the folder and the folders in it. Not hidden folders, links to other
    // places, bundles, or code (a folder with .git in it, node_modules): their Markdown isn't anyone's pages.
    // A folder in `ours` is looked into whatever it's called ("linear.app") and whatever turned up in it (.git),
    // and so is any with pages Dynadoro wrote (holdsPages).
    // `waiting` is in iCloud, not on this Mac. `closed` are folders that couldn't be read, `skipped` those not looked into.
    struct Scan { var files: [String] = [], waiting: [String] = [], dirs: [String] = [], shown: [String] = [], closed: [String] = [], skipped: [String] = [] }
    static func dirKey(_ p: String) -> String { p.precomposedStringWithCanonicalMapping.lowercased() }
    // Whether Dynadoro wrote a page in it, or in a folder right inside it: someone's pages, renamed in Finder or from another Mac.
    static func holdsPages(_ u: URL, deeper: Bool = true) -> Bool {
        let all = (try? FileManager.default.contentsOfDirectory(at: u, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey], options: .skipsHiddenFiles)) ?? []
        if all.contains(where: { isPageName($0.lastPathComponent) && ((try? String(contentsOf: $0, encoding: .utf8)).map(isTempoFile) ?? false) }) { return true }
        return deeper && all.contains {
            let v = try? $0.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            return v?.isDirectory == true && v?.isSymbolicLink != true && $0.lastPathComponent != "node_modules" && holdsPages($0, deeper: false)
        }
    }
    static func scan(_ root: URL, ours: Set<String> = []) -> Scan {
        let fm = FileManager.default
        var out = Scan()
        // Whether there's a page somewhere in it, and whether it's empty.
        func walk(_ rel: String, _ depth: Int) -> (pages: Bool, empty: Bool) {
            let dir = rel.isEmpty ? root : root.appendingPathComponent(rel, isDirectory: true)
            guard let names = try? fm.contentsOfDirectory(atPath: dir.path) else { out.closed.append(rel); return (true, false) }
            var pages = false, empty = true
            for n in names.sorted() where n != ".DS_Store" {
                let path = rel.isEmpty ? n : rel + "/" + n
                if n.hasPrefix(".") {
                    if n.hasSuffix(".icloud") { // evicted: ".Name.md.icloud"
                        empty = false
                        let real = String(n.dropFirst().dropLast(7))
                        if isPageName(real) { out.waiting.append(rel.isEmpty ? real : rel + "/" + real); pages = true }
                    }
                    continue
                }
                let v = try? dir.appendingPathComponent(n).resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isPackageKey])
                guard v?.isDirectory == true else {
                    empty = false
                    if isPageName(n) { out.files.append(path); pages = true }
                    continue
                }
                // Accents one way ("é", not "e" + accent), as the web side writes them.
                let sub = path.precomposedStringWithCanonicalMapping
                if v?.isSymbolicLink == true || depth >= maxDepth || (!ours.contains(dirKey(sub)) && (v?.isPackage == true || n == "node_modules"
                    || fm.fileExists(atPath: dir.appendingPathComponent(n).appendingPathComponent(".git").path)) && !holdsPages(dir.appendingPathComponent(n))) { empty = false; out.skipped.append(sub); continue }
                out.dirs.append(sub)
                let at = out.shown.count, r = walk(sub, depth + 1)
                if r.pages || r.empty || out.shown.count > at { out.shown.insert(sub, at: at); pages = pages || r.pages }
                empty = false
            }
            return (pages, empty)
        }
        _ = walk("", 0)
        return out
    }

    func listPages() -> Listing {
        let fm = FileManager.default
        var isDir: ObjCBool = false
        if !fm.fileExists(atPath: pagesDir.path, isDirectory: &isDir) {
            do { try fm.createDirectory(at: pagesDir, withIntermediateDirectories: true) }
            catch { return Listing(ok: false, error: "Dynadoro couldn’t create \(folderDisplay).", files: [:], pending: []) }
        } else if !isDir.boolValue {
            return Listing(ok: false, error: "\(folderDisplay) isn’t a folder.", files: [:], pending: [])
        }
        let found = Self.scan(pagesDir, ours: ours)
        ours.formUnion(found.dirs.map(Self.dirKey))
        if found.closed.contains("") {
            return Listing(ok: false, error: "Dynadoro can’t open \(folderDisplay). If macOS asked about access, allow it in System Settings → Privacy & Security → Files and Folders.", files: [:], pending: [])
        }
        var l = Listing(ok: true, error: "", files: [:], pending: [], dirs: found.dirs, shown: found.shown)
        // In iCloud but not here: ask for it, and keep the page until it arrives.
        for f in found.waiting { l.pending.append(f); try? fm.startDownloadingUbiquitousItem(at: pagesDir.appendingPathComponent(f)) }
        for f in found.files { if let s = read(pagesDir.appendingPathComponent(f)) { l.files[f] = s } else { l.pending.append(f) } }
        // A folder that can't be read, or isn't looked into, hasn't lost its pages: keep what was there.
        for d in found.closed + found.skipped {
            l.pending += Set(known.keys).union(pendingFiles).filter { $0.hasPrefix(d + "/") }
            for k in knownDirs where k.hasPrefix(d + "/") || (k == d && !l.dirs.contains(k)) { l.dirs.append(k) }
            for k in shownDirs where k.hasPrefix(d + "/") || (k == d && !l.shown.contains(k)) { l.shown.append(k) }
        }
        return l
    }

    // What the web side needs to know about the folder. `full` adds every file's contents, as last read or written
    // (`known` is kept current by every scan and write, so this never reads the folder again).
    func diskInfo(full: Bool) -> [String: Any] {
        var d: [String: Any] = ["ok": diskOK, "error": diskError, "folder": pagesDir.path, "display": folderDisplay]
        if full {
            d["files"] = known.keys.sorted().map { ["file": $0, "md": known[$0]!] } + pendingFiles.map { ["file": $0, "pending": true] }
            d["names"] = Array(known.keys) + pendingFiles
            d["dirs"] = knownDirs; d["shown"] = shownDirs
        }
        return d
    }
    func jsonString(_ o: Any) -> String? {
        // A bare string counts too (sync.json goes to the page as one); without this it throws past Swift and the launch stops.
        guard let d = try? JSONSerialization.data(withJSONObject: o, options: .fragmentsAllowed) else { return nil }
        return String(data: d, encoding: .utf8)
    }
    func pushDisk(_ info: [String: Any], to target: WKWebView? = nil) {
        guard let s = jsonString(info) else { return }
        (target ?? webView)?.evaluateJavaScript("window.Tempo && window.Tempo.disk && window.Tempo.disk(\(s))", completionHandler: nil)
    }

    // Forget what we knew and read the folder afresh (launch, or a new folder).
    func rescanAll() {
        let l = listPages()
        diskOK = l.ok; diskError = l.error
        known = l.files; pendingFiles = l.pending; missing = []
        knownDirs = l.dirs; shownDirs = l.shown
    }

    func watchPages() {
        if let s = fsStream { FSEventStreamStop(s); FSEventStreamInvalidate(s); FSEventStreamRelease(s); fsStream = nil }
        var ctx = FSEventStreamContext(version: 0, info: Unmanaged.passUnretained(self).toOpaque(), retain: nil, release: nil, copyDescription: nil)
        let cb: FSEventStreamCallback = { _, info, _, _, _, _ in
            guard let info else { return }
            Unmanaged<AppDelegate>.fromOpaque(info).takeUnretainedValue().scheduleScan(0.3)
        }
        let flags = FSEventStreamCreateFlags(kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagWatchRoot)
        guard let s = FSEventStreamCreate(kCFAllocatorDefault, cb, &ctx, [pagesDir.path] as CFArray,
                                          FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.3, flags) else { return }
        FSEventStreamSetDispatchQueue(s, DispatchQueue.main)
        FSEventStreamStart(s)
        fsStream = s
    }

    func scheduleScan(_ delay: Double) {
        scanWork?.cancel()
        let w = DispatchWorkItem { [weak self] in self?.rescan() }
        scanWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: w)
    }

    // Compare the folder with what Dynadoro last wrote or read, and tell the main window what changed elsewhere.
    func rescan() {
        let l = listPages()
        guard l.ok else {
            if diskOK || diskError != l.error { diskOK = false; diskError = l.error; pushDisk(["ok": false, "error": l.error]) }
            return
        }
        let cameBack = !diskOK
        diskOK = true; diskError = ""
        pendingFiles = l.pending
        let dirsChanged = l.dirs != knownDirs || l.shown != shownDirs
        knownDirs = l.dirs; shownDirs = l.shown
        if cameBack { known = l.files; missing = []; var d = diskInfo(full: true); d["full"] = true; pushDisk(d); return }
        var changed: [[String: String]] = [], removed: [String] = []
        for (f, md) in l.files where known[f] != md { changed.append(["file": f, "md": md]); known[f] = md }
        let gone = Set(known.keys).subtracting(l.files.keys).subtracting(l.pending)
        // Gone twice in a row (about a second): editors that save by delete + recreate don't flicker a page away.
        for f in gone where missing.contains(f) { removed.append(f); known[f] = nil }
        missing = gone.subtracting(removed)
        if !missing.isEmpty { scheduleScan(1.0) }
        if changed.isEmpty && removed.isEmpty && !dirsChanged { return }
        pushDisk(["ok": true, "error": "", "changed": changed, "removed": removed, "names": Array(l.files.keys) + l.pending, "dirs": l.dirs, "shown": l.shown])
    }

    func applicationDidBecomeActive(_ notification: Notification) { scheduleScan(0.1) }

    // MARK: Writing

    func handleSave(_ body: [String: Any], from w: WKWebView?) {
        var reply: [String: Any] = [:]
        // Deleted pages first, then folders renamed as a whole (with whatever else is in them), then the pages.
        for r in body["removed"] as? [[String: Any]] ?? [] {
            if let id = r["id"] as? String, let f = r["file"] as? String { trashPage(id: id, file: f) }
        }
        let dirs = body["dirs"] as? [String: Any]
        var pages = body["pages"] as? [[String: Any]] ?? []
        for r in dirs?["renames"] as? [[String: String]] ?? [] {
            guard let a = r["from"], let b = r["to"], renameDir(a, b) else { continue }
            // Their files went along, so that's where each page's file is now.
            for i in pages.indices { if let p = pages[i]["prev"] as? String, p.hasPrefix(a + "/") { pages[i]["prev"] = b + p.dropFirst(a.count) } }
        }
        for d in dirs?["make"] as? [String] ?? [] { makeDir(d) }
        if !pages.isEmpty { reply = writePages(pages, verify: false) }
        for d in dirs?["drop"] as? [String] ?? [] { dropDir(d) }
        if dirs != nil {
            let now = Self.scan(pagesDir, ours: ours)
            if now.closed.isEmpty { knownDirs = now.dirs; shownDirs = now.shown; reply["dirs"] = now.dirs; reply["shown"] = now.shown }
        }
        if let s = body["data"] as? String {
            latestState = s
            try? s.data(using: .utf8)?.write(to: stateURL, options: .atomic)
            // Keep the other view in step.
            if let w, let other = liveViews.first(where: { $0 !== w }) { other.evaluateJavaScript("window.Tempo && window.Tempo.external(\(s))", completionHandler: nil) }
        }
        if !reply.isEmpty, let w { pushDisk(reply, to: w) }
    }

    // Makes a folder and those above it. One there already under another case ("clients") takes the new spelling.
    @discardableResult func makeDir(_ path: String) -> Bool {
        guard isSafeDir(path) else { return false }
        let fm = FileManager.default
        var at = ""
        for part in path.split(separator: "/").map(String.init) {
            let parent = pagesDir.appendingPathComponent(at, isDirectory: true), want = at.isEmpty ? part : at + "/" + part
            let names = (try? fm.contentsOfDirectory(atPath: parent.path)) ?? []
            if !names.contains(part), let other = names.first(where: { $0.lowercased() == part.lowercased() }) {
                renameDir(at.isEmpty ? other : at + "/" + other, want)
            }
            let u = pagesDir.appendingPathComponent(want, isDirectory: true)
            var isDir: ObjCBool = false
            if fm.fileExists(atPath: u.path, isDirectory: &isDir) {
                // Never write through a link to somewhere else.
                guard isDir.boolValue, (try? u.resourceValues(forKeys: [.isSymbolicLinkKey]))?.isSymbolicLink != true else { return false }
            } else {
                guard (try? fm.createDirectory(at: u, withIntermediateDirectories: false)) != nil else { return false }
            }
            at = want; ours.insert(Self.dirKey(want))
        }
        return true
    }
    // The whole folder in one move. Never onto something that's there; then its pages move one by one instead (writePages).
    @discardableResult func renameDir(_ from: String, _ to: String) -> Bool {
        guard isSafeDir(from), isSafeDir(to), from != to else { return false }
        let a = pagesDir.appendingPathComponent(from), b = pagesDir.appendingPathComponent(to), fm = FileManager.default
        guard fm.fileExists(atPath: a.path), !fm.fileExists(atPath: b.path) || from.lowercased() == to.lowercased() else { return false }
        let up = (to as NSString).deletingLastPathComponent
        if !up.isEmpty, up != (from as NSString).deletingLastPathComponent { guard makeDir(up) else { return false } }
        guard rename(a.path, b.path) == 0 else { return false }
        func moved(_ f: String) -> String { f.hasPrefix(from + "/") ? to + f.dropFirst(from.count) : f }
        known = Dictionary(known.map { (moved($0.key), $0.value) }, uniquingKeysWith: { x, _ in x })
        missing = Set(missing.map(moved)); pendingFiles = pendingFiles.map(moved)
        let was = Self.dirKey(from), now = Self.dirKey(to)
        ours = Set(ours.map { $0 == was || $0.hasPrefix(was + "/") ? now + $0.dropFirst(was.count) : $0 }).union([now])
        return true
    }
    // Takes a folder away only when nothing is left in it. Anything Dynadoro doesn't know stays where it is.
    func dropDir(_ path: String) {
        guard isSafeDir(path) else { return }
        let u = pagesDir.appendingPathComponent(path, isDirectory: true), fm = FileManager.default
        guard let names = try? fm.contentsOfDirectory(atPath: u.path), names.allSatisfy({ $0 == ".DS_Store" }) else { return }
        if !names.isEmpty { try? fm.removeItem(at: u.appendingPathComponent(".DS_Store")) }
        rmdir(u.path) // refuses if something arrived meanwhile
    }

    // The next name in the folder that is free, or already this page's.
    func freeName(_ file: String, id: String, prev: String?) -> String {
        let fm = FileManager.default
        func mine(_ f: String) -> Bool {
            if let prev, f.lowercased() == prev.lowercased() { return true }
            let u = pagesDir.appendingPathComponent(f)
            guard fm.fileExists(atPath: u.path) else { return true }
            return read(u).flatMap { Self.idOf($0) } == id
        }
        if mine(file) { return file }
        let stem = (file as NSString).deletingPathExtension
        var n = 2
        while !mine("\(stem) \(n).md") { n += 1 }
        return "\(stem) \(n).md"
    }

    // Writes pages atomically; renames a page's old file when its name changed. `verify` reads each one back.
    func writePages(_ pages: [[String: Any]], verify: Bool) -> [String: Any] {
        let fm = FileManager.default
        var wrote: [[String: String]] = [], failed: [String] = [], err = ""
        try? fm.createDirectory(at: pagesDir, withIntermediateDirectories: true)
        for p in pages {
            guard let id = p["id"] as? String, let want = p["file"] as? String, let md = p["md"] as? String, isSafePath(want) else { continue }
            let prev = (p["prev"] as? String).flatMap { isSafePath($0) ? $0 : nil }
            let dir = (want as NSString).deletingLastPathComponent
            if !dir.isEmpty, !makeDir(dir) { failed.append(id); err = "Dynadoro couldn’t make the folder “\(dir)” in \(folderDisplay)."; continue }
            let file = freeName(want, id: id, prev: prev)
            let dest = pagesDir.appendingPathComponent(file)
            let moved = p["moved"] as? Bool == true
            if moved, let prev, prev != file, pendingFiles.contains(prev) {
                // In iCloud, not on this Mac: it goes along unread, as itself or as its placeholder (".Name.md.icloud").
                func holder(_ u: URL) -> URL { u.deletingLastPathComponent().appendingPathComponent(".\(u.lastPathComponent).icloud") }
                let src = pagesDir.appendingPathComponent(prev)
                for (a, b) in [(src, dest), (holder(src), holder(dest))] where fm.fileExists(atPath: a.path) && !fm.fileExists(atPath: b.path) {
                    if rename(a.path, b.path) == 0 { pendingFiles = pendingFiles.map { $0 == prev ? file : $0 } }
                }
            } else if let prev, prev != file {
                let src = pagesDir.appendingPathComponent(prev)
                // Only move a file that is still this page's (rename(2) also handles a change of case).
                if fm.fileExists(atPath: src.path), isPage(src, prev, id),
                   !fm.fileExists(atPath: dest.path) || prev.lowercased() == file.lowercased() {
                    if rename(src.path, dest.path) == 0 { known[file] = known[prev]; known[prev] = nil }
                }
            }
            // Only moved: what the file says stays as it is. If that's newer than what Dynadoro last read, the next scan brings it in.
            if moved, pendingFiles.contains(file) || (known[file] != nil && fm.fileExists(atPath: dest.path)) {
                wrote.append(["id": id, "file": file]); scheduleScan(0.3); continue
            }
            let current = read(dest)
            if current == md { known[file] = md; wrote.append(["id": id, "file": file]); continue }
            // Someone else's words that Dynadoro hasn't read yet are kept too.
            if let current, !Self.isTempoFile(current) || (known[file] != nil && known[file] != current) { keepOriginal(dest, current) }
            do {
                try Data(md.utf8).write(to: dest, options: .atomic)
                if verify, read(dest) != md { throw NSError(domain: "Dynadoro", code: 1, userInfo: [NSLocalizedDescriptionKey: "\(file) didn’t read back the same."]) }
                known[file] = md
                wrote.append(["id": id, "file": file])
            } catch {
                failed.append(id)
                err = "Dynadoro couldn’t save “\(file)” in \(folderDisplay). \(error.localizedDescription)"
            }
        }
        diskOK = failed.isEmpty ? diskOK : false
        if !failed.isEmpty { diskError = err } else if diskOK { diskError = "" }
        return ["wrote": wrote, "failed": failed, "ok": failed.isEmpty && diskOK, "error": failed.isEmpty ? diskError : err]
    }

    // Before Dynadoro first rewrites a file it didn't write (front matter, ids, list markers), keep the original.
    func keepOriginal(_ u: URL, _ s: String) {
        let dir = supportDir.appendingPathComponent("originals", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let f = DateFormatter(); f.dateFormat = "yyyyMMdd-HHmmss"; f.locale = Locale(identifier: "en_US_POSIX")
        let name = "\(u.deletingPathExtension().lastPathComponent)-\(f.string(from: Date())).\(u.pathExtension)"
        try? Data(s.utf8).write(to: dir.appendingPathComponent(name), options: .atomic)
    }

    // Still this page's file: it has the page's id, or no id at all and the words Dynadoro read there (a file someone else
    // wrote, in a folder, is left as it is until the page changes).
    func isPage(_ u: URL, _ file: String, _ id: String) -> Bool {
        guard let s = read(u) else { return false }
        if let has = Self.idOf(s) { return has == id }
        return known[file] == s
    }

    // A deleted page's file goes to the Trash (never deleted outright), and only if it's still that page's.
    func trashPage(id: String, file: String) {
        guard isSafePath(file) else { return }
        // Its folder may have been renamed a moment ago, before the page heard of it.
        let file = known[file] == nil ? known.first(where: { Self.idOf($0.value) == id })?.key ?? file : file
        let u = pagesDir.appendingPathComponent(file)
        guard isPage(u, file, id) else { return }
        do { try FileManager.default.trashItem(at: u, resultingItemURL: nil) }
        catch {
            let dir = supportDir.appendingPathComponent("deleted", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try? FileManager.default.moveItem(at: u, to: dir.appendingPathComponent("\(Int(Date().timeIntervalSince1970))-\(u.lastPathComponent)"))
        }
        known[file] = nil; missing.remove(file)
    }

    // First launch of this build: write every page, read each back, and only then let the files lead.
    func migratePages(_ body: [String: Any], from w: WKWebView?) {
        let pages = body["pages"] as? [[String: Any]] ?? []
        var r = writePages(pages, verify: true)
        let ok = (r["failed"] as? [String] ?? []).isEmpty && (r["wrote"] as? [Any] ?? []).count == pages.count
        r["migrated"] = ok
        if !ok, (r["error"] as? String ?? "").isEmpty { r["error"] = "Some pages couldn’t be written to \(folderDisplay), so they stay where they were for now." }
        if ok { rescanAll(); r.merge(diskInfo(full: true)) { _, b in b } }
        pushDisk(r, to: w)
    }

    // MARK: Menu, panels

    @objc func menuImport() {
        showWindow()
        let p = NSOpenPanel()
        p.allowsMultipleSelection = true; p.canChooseDirectories = false
        p.allowedContentTypes = ["md", "markdown", "txt"].compactMap { UTType(filenameExtension: $0) }
        p.message = "Each file becomes a new page."
        p.prompt = "Import"
        p.beginSheetModal(for: window) { [weak self] resp in
            guard let self, resp == .OK else { return }
            let files: [[String: String]] = p.urls.compactMap { u in self.read(u).map { ["name": u.lastPathComponent, "text": $0] } }
            if let s = self.jsonString(files) { self.webView.evaluateJavaScript("window.Tempo && window.Tempo.importFiles(\(s))", completionHandler: nil) }
        }
    }
    @objc func menuExport() { showWindow(); send("exportPage") }
    @objc func menuExportAll() { showWindow(); send("exportAll") }
    @objc func menuReveal() { send("reveal") }

    func exportPage(name: String, md: String) {
        showWindow()
        let p = NSSavePanel()
        p.nameFieldStringValue = isSafeName(name) ? name : "Page.md"
        if let t = UTType(filenameExtension: "md") { p.allowedContentTypes = [t] }
        p.beginSheetModal(for: window) { resp in
            guard resp == .OK, let u = p.url else { return }
            try? Data(md.utf8).write(to: u, options: .atomic)
        }
    }

    func exportAll(_ files: [[String: Any]]) {
        showWindow()
        let p = NSOpenPanel()
        p.canChooseFiles = false; p.canChooseDirectories = true; p.canCreateDirectories = true
        p.message = "Dynadoro makes a new folder here with every page as a Markdown file."
        p.prompt = "Export Here"
        p.beginSheetModal(for: window) { [weak self] resp in
            guard let self, resp == .OK, let base = p.url else { return }
            let fm = FileManager.default
            let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = Locale(identifier: "en_US_POSIX")
            var dir = base.appendingPathComponent("Dynadoro pages \(f.string(from: Date()))", isDirectory: true), n = 2
            while fm.fileExists(atPath: dir.path) { dir = base.appendingPathComponent("Dynadoro pages \(f.string(from: Date())) \(n)", isDirectory: true); n += 1 }
            guard (try? fm.createDirectory(at: dir, withIntermediateDirectories: true)) != nil else { return }
            for x in files {
                guard let name = x["name"] as? String, let md = x["md"] as? String, self.isSafePath(name) else { continue }
                try? fm.createDirectory(at: dir.appendingPathComponent(name).deletingLastPathComponent(), withIntermediateDirectories: true)
                try? Data(md.utf8).write(to: dir.appendingPathComponent(name), options: .atomic)
            }
            NSWorkspace.shared.activateFileViewerSelecting([dir])
        }
    }

    func revealPage(_ file: String?) {
        if let file, isSafePath(file) || isSafeDir(file), FileManager.default.fileExists(atPath: pagesDir.appendingPathComponent(file).path) {
            NSWorkspace.shared.activateFileViewerSelecting([pagesDir.appendingPathComponent(file)])
        } else { NSWorkspace.shared.open(pagesDir) }
    }

    // Settings → Pages → Change…: pages are written into the new folder; Markdown files already there become pages too.
    func chooseFolder() {
        showWindow()
        let p = NSOpenPanel()
        p.canChooseFiles = false; p.canChooseDirectories = true; p.canCreateDirectories = true
        p.directoryURL = pagesDir
        p.message = "Dynadoro keeps each page here as a Markdown file. Markdown files already in the folder become pages too."
        p.prompt = "Use This Folder"
        p.beginSheetModal(for: window) { [weak self] resp in
            guard let self, resp == .OK, let u = p.url, u.standardizedFileURL != self.pagesDir.standardizedFileURL else { return }
            self.checkFolder(u)
        }
    }
    // Every Markdown file in the folder becomes a page, so one that holds other things is asked about first (FolderCheck).
    func checkFolder(_ u: URL) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let found = FolderCheck.look(u)
            DispatchQueue.main.async { self?.askAbout(u, found) }
        }
    }
    func askAbout(_ u: URL, _ found: FolderCheck.Answer) {
        let name = FileManager.default.displayName(atPath: u.path), a = NSAlert()
        switch found {
        case .fine: return confirmCloudOrUse(u)
        case .general:
            a.messageText = "Keep your pages in a folder of their own?"
            a.informativeText = "“\(name)” holds all kinds of files, and every Markdown file in it would become a page. Dynadoro can use a folder called “Dynadoro” inside it instead."
            a.addButton(withTitle: "Use “Dynadoro” Inside It")
        case .many(let n, let more):
            let count = NumberFormatter.localizedString(from: NSNumber(value: n), number: .decimal)
            a.messageText = n == 0 ? "“\(name)” is a very large folder" : "Turn \(more ? "more than " : "")\(count) files into pages?"
            a.informativeText = (n == 0 ? "Every Markdown file in it would become a page." : "“\(name)” has Markdown files that Dynadoro didn’t write. All of them would become pages.") + " If you sync, they’d go to your account too. A folder this big can also be slow."
            a.addButton(withTitle: "Choose Another…")
            a.addButton(withTitle: "Use This Folder")
        }
        a.addButton(withTitle: "Cancel") // Esc
        showWindow()
        a.beginSheetModal(for: window) { [weak self] r in
            if found == .general, r == .alertFirstButtonReturn { DispatchQueue.main.async { self?.confirmCloudOrUse(u.appendingPathComponent("Dynadoro", isDirectory: true)) } }
            if found != .general, r == .alertFirstButtonReturn { DispatchQueue.main.async { self?.chooseFolder() } } // once this sheet has gone
            if found != .general, r == .alertSecondButtonReturn { DispatchQueue.main.async { self?.confirmCloudOrUse(u) } }
        }
    }
    func confirmCloudOrUse(_ u: URL) {
        guard FolderCheck.isCloudSynced(u) else { useFolder(u); return }
        let name = FileManager.default.displayName(atPath: u.path), a = NSAlert()
        let signedIn = hasSignedInAccount(latestSync)
        if signedIn {
            a.messageText = "Keep your pages in a local folder?"
            a.informativeText = "“\(name)” is synced by iCloud Drive or cloud storage. Syncing the same folder two ways can cause duplicate edits or conflicts."
            a.addButton(withTitle: "Use ~/Dynadoro")
            a.addButton(withTitle: "Choose Another…")
            a.addButton(withTitle: "Use Anyway")
            a.addButton(withTitle: "Cancel")
        } else {
            a.messageText = "“\(name)” is in cloud storage"
            a.informativeText = "Dynadoro doesn’t manage iCloud or cloud sync. Files stored only in the cloud may take a moment to open."
            a.addButton(withTitle: "Use This Folder")
            a.addButton(withTitle: "Choose Another…")
            a.addButton(withTitle: "Cancel")
        }
        showWindow()
        a.beginSheetModal(for: window) { [weak self] r in
            guard let self else { return }
            if signedIn {
                if r == .alertFirstButtonReturn { self.useFolder(self.defaultPagesDir) }
                else if r == .alertSecondButtonReturn { DispatchQueue.main.async { self.chooseFolder() } }
                else if r == .alertThirdButtonReturn { self.useFolder(u) }
            } else {
                if r == .alertFirstButtonReturn { self.useFolder(u) }
                else if r == .alertSecondButtonReturn { DispatchQueue.main.async { self.chooseFolder() } }
            }
        }
    }
    func useFolder(_ u: URL) {
        guard u.standardizedFileURL != pagesDir.standardizedFileURL else { return }
        pagesDir = u
        rescanAll()
        watchPages()
        var d = diskInfo(full: true); d["switched"] = true
        pushDisk(d)
    }
}

trace("main")
let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()

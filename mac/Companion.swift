// The face: a small character that keeps you company from one spot on your screen while a block runs (docs/PRODUCT.md, "The face").
//
// Two parts, on purpose:
//   Companion   what it does: when it comes out, where it sits, what it reacts to.
//   PalArt      what it looks like: layers and one pose() call. Redraw the character here; nothing else has to change.
//
// It's still most of the time: the 60 fps timer runs only while something moves.
import Cocoa

// MARK: - What it looks like

final class PalArt {
    struct Pose {
        var eyeOpen: CGFloat = 1        // 0 shut … 1 open … 1.25 wide
        var look = CGPoint.zero         // where the eyes point, in art units (about -4…4)
        var mouth = Mouth.smile
        var brows = false, sweat: CGFloat = 0, armsUp: CGFloat = 0, resting = false, legs = true
    }
    enum Mouth { case smile, flat, wobble, open, o }

    // The art's own space: 72 × 76, y down. It sits at `seat`; the legs hang below that.
    static let size = CGSize(width: 72, height: 76), seat = CGPoint(x: 36, y: 67)
    let root = CALayer()
    private let body = CAGradientLayer(), shine = CAShapeLayer(), eyes = [CAShapeLayer(), CAShapeLayer()], brows = CAShapeLayer(), mouth = CAShapeLayer(), sweat = CAShapeLayer()
    private let legs = CAShapeLayer(), arms = CAShapeLayer(), zs = [CATextLayer(), CATextLayer()]
    private let ink = NSColor(srgbRed: 0.165, green: 0.07, blue: 0.035, alpha: 1).cgColor
    private static func rgb(_ h: Int) -> CGColor { NSColor(srgbRed: CGFloat(h >> 16 & 255) / 255, green: CGFloat(h >> 8 & 255) / 255, blue: CGFloat(h & 255) / 255, alpha: 1).cgColor }

    init(scale: CGFloat) {
        root.bounds = CGRect(origin: .zero, size: Self.size)
        root.anchorPoint = CGPoint(x: Self.seat.x / Self.size.width, y: Self.seat.y / Self.size.height)
        let shape = CGMutablePath()
        shape.move(to: CGPoint(x: 9, y: 58))
        shape.addCurve(to: CGPoint(x: 36, y: 16), control1: CGPoint(x: 9, y: 32), control2: CGPoint(x: 17, y: 16))
        shape.addCurve(to: CGPoint(x: 63, y: 58), control1: CGPoint(x: 55, y: 16), control2: CGPoint(x: 63, y: 32))
        shape.addCurve(to: CGPoint(x: 54, y: 67), control1: CGPoint(x: 63, y: 65), control2: CGPoint(x: 60, y: 67))
        shape.addLine(to: CGPoint(x: 18, y: 67))
        shape.addCurve(to: CGPoint(x: 9, y: 58), control1: CGPoint(x: 12, y: 67), control2: CGPoint(x: 9, y: 65))
        let mask = CAShapeLayer(); mask.path = shape; mask.contentsScale = scale
        body.frame = root.bounds; body.mask = mask
        body.startPoint = CGPoint(x: 0.15, y: 0.2); body.endPoint = CGPoint(x: 0.9, y: 0.9)
        for l in [legs, arms, brows, mouth, shine] { l.fillColor = nil; l.lineCap = .round; l.lineJoin = .round }
        legs.lineWidth = 6; arms.lineWidth = 6; brows.lineWidth = 2.4; mouth.lineWidth = 2.6; shine.lineWidth = 3
        brows.strokeColor = ink; mouth.strokeColor = ink; shine.strokeColor = NSColor(white: 1, alpha: 0.45).cgColor
        let sh = CGMutablePath(); sh.move(to: CGPoint(x: 19, y: 33)); sh.addCurve(to: CGPoint(x: 33, y: 22), control1: CGPoint(x: 22, y: 26), control2: CGPoint(x: 27, y: 23)); shine.path = sh
        let drop = CGMutablePath(); drop.move(to: CGPoint(x: 58, y: 26)); drop.addCurve(to: CGPoint(x: 63, y: 36), control1: CGPoint(x: 62, y: 32), control2: CGPoint(x: 63, y: 34))
        drop.addArc(center: CGPoint(x: 58.5, y: 36), radius: 4.5, startAngle: 0, endAngle: .pi, clockwise: false); drop.addCurve(to: CGPoint(x: 58, y: 26), control1: CGPoint(x: 54, y: 34), control2: CGPoint(x: 55, y: 32))
        sweat.path = drop; sweat.fillColor = Self.rgb(0xa9dcff)
        eyes.forEach { $0.fillColor = ink }
        for (i, z) in zs.enumerated() {
            z.string = "z"; z.font = NSFont.systemFont(ofSize: 13, weight: .bold); z.fontSize = i == 0 ? 13 : 10; z.contentsScale = scale; z.opacity = 0
            z.foregroundColor = .white; z.shadowOpacity = 0.5; z.shadowRadius = 1.5; z.shadowOffset = .zero
            z.frame = CGRect(x: i == 0 ? 52 : 59, y: i == 0 ? 4 : -3, width: 12, height: 17)
        }
        ([legs, arms, body, shine] + eyes + [brows, mouth, sweat] + zs).forEach { $0.contentsScale = scale; root.addSublayer($0) }
    }

    func pose(_ p: Pose) {
        body.colors = p.resting ? [Self.rgb(0x8ff0cc), Self.rgb(0x43bfae)] : [Self.rgb(0xffc06e), Self.rgb(0xff7657)]
        legs.strokeColor = Self.rgb(p.resting ? 0x37a897 : 0xe85f42); arms.strokeColor = Self.rgb(p.resting ? 0x3fb5a4 : 0xf0704f)
        let l = CGMutablePath(); for x in [26.0, 46.0] { l.move(to: CGPoint(x: x, y: 64)); l.addLine(to: CGPoint(x: x, y: 73)) }
        legs.path = l; legs.opacity = p.legs ? 1 : 0
        let a = CGMutablePath(), up = p.armsUp
        a.move(to: CGPoint(x: 12, y: 50)); a.addLine(to: CGPoint(x: 7 - 4 * up, y: 58 - 24 * up)); a.move(to: CGPoint(x: 60, y: 50)); a.addLine(to: CGPoint(x: 65 + 4 * up, y: 58 - 24 * up))
        arms.path = a; arms.opacity = p.legs ? 1 : 0
        let wide = p.eyeOpen < 0.35, rx: CGFloat = wide ? 4.2 : 3.4, ry = max(0.8, 4.6 * p.eyeOpen)
        for (e, x) in zip(eyes, [27.0, 45.0]) { e.path = CGPath(ellipseIn: CGRect(x: x + p.look.x - rx, y: 41 + p.look.y - ry, width: rx * 2, height: ry * 2), transform: nil) }
        var m = CGAffineTransform(translationX: p.look.x * 0.6, y: p.look.y * 0.6)
        let mo = CGMutablePath()
        switch p.mouth {
        case .smile: mo.move(to: CGPoint(x: 30, y: 50)); mo.addQuadCurve(to: CGPoint(x: 42, y: 50), control: CGPoint(x: 36, y: 56))
        case .flat: mo.move(to: CGPoint(x: 32, y: 52)); mo.addLine(to: CGPoint(x: 40, y: 52))
        case .wobble: mo.move(to: CGPoint(x: 29, y: 53)); mo.addQuadCurve(to: CGPoint(x: 36, y: 53), control: CGPoint(x: 32.5, y: 49)); mo.addQuadCurve(to: CGPoint(x: 43, y: 53), control: CGPoint(x: 39.5, y: 57))
        case .open: mo.move(to: CGPoint(x: 28, y: 49)); mo.addLine(to: CGPoint(x: 44, y: 49)); mo.addCurve(to: CGPoint(x: 36, y: 60), control1: CGPoint(x: 43.4, y: 56), control2: CGPoint(x: 41, y: 60)); mo.addCurve(to: CGPoint(x: 28, y: 49), control1: CGPoint(x: 31, y: 60), control2: CGPoint(x: 28.6, y: 56))
        case .o: mo.addEllipse(in: CGRect(x: 34, y: 49.5, width: 4, height: 5))
        }
        mouth.path = mo.copy(using: &m); mouth.fillColor = p.mouth == .open ? ink : nil
        let b = CGMutablePath(); b.move(to: CGPoint(x: 22, y: 33)); b.addLine(to: CGPoint(x: 30, y: 35)); b.move(to: CGPoint(x: 50, y: 33)); b.addLine(to: CGPoint(x: 42, y: 35))
        var bt = CGAffineTransform(translationX: p.look.x, y: p.look.y); brows.path = b.copy(using: &bt); brows.opacity = p.brows ? 1 : 0
        sweat.opacity = p.sweat > 0 ? Float(min(1, p.sweat)) : 0
    }

    // One small snore: the letters float off and fade. Core Animation runs it, so our own timer can stay off.
    func snore() {
        for (i, z) in zs.enumerated() {
            let up = CABasicAnimation(keyPath: "transform.translation"); up.fromValue = NSValue(size: NSSize(width: 0, height: 6)); up.toValue = NSValue(size: NSSize(width: 9, height: -18))
            let o = CAKeyframeAnimation(keyPath: "opacity"); o.values = [0, 0.95, 0]; o.keyTimes = [0, 0.3, 1]
            let g = CAAnimationGroup(); g.animations = [up, o]; g.duration = 2.4; g.beginTime = z.convertTime(CACurrentMediaTime(), from: nil) + Double(i) * 0.7
            z.add(g, forKey: "z")
        }
    }
}

// MARK: - What it does

final class Companion: NSObject {
    // The menu bar item's place on screen, "never come out again" (the page keeps the setting), and a nudge for the menu.
    var home: () -> NSRect? = { nil }
    var turnOff: () -> Void = {}
    var changed: () -> Void = {}

    var enabled = true { didSet { if enabled != oldValue { if enabled { sentHome = false }; changed(); settle() } } }
    // Sent back by a click: it stays in until this run is over.
    private var sentHome = false { didSet { changed() } }
    var wanted: Bool { enabled && !sentHome }
    func callBack() { sentHome = false; settle() }

    private var phase = "idle", since = 0.0, isBreak = false, left = 1.0
    private var out = false
    private var pos = NSPoint.zero, size: CGFloat = 0.3
    private var hop: (from: NSPoint, size: CGFloat, start: CFTimeInterval, going: Bool)?
    // Springs: a squash on landing, a lean when it's carried. Then the eyes, a blink, a cheer.
    private var squash: CGFloat = 0, squashV: CGFloat = 0, lean: CGFloat = 0, leanV: CGFloat = 0
    private var look = CGPoint.zero, lookTo = CGPoint.zero, blinkAt = 0.0, nextBlink = 0.0, nextSnore = 0.0, cheerUntil = 0.0, waveUntil = 0.0
    private var ticks = 0, last = 0.0, frames: Timer?, monitors: [Any] = []
    private var panel: NSPanel?, art: PalArt?
    private let full: CGFloat = 0.82                       // its size when out, as a fraction of the art
    private let box = NSSize(width: 128, height: 138), foot = NSPoint(x: 64, y: 34)   // the panel, and where it sits in it
    private var calm: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
    private var now: CFTimeInterval { CACurrentMediaTime() }

    // Four times a second, with the menu bar's clock.
    func update(phase p: String, isBreak b: Bool, left l: Double) {
        if p != phase, p == "idle" || p == "done" { sentHome = false }
        if p == "ready", phase != "ready" { waveUntil = now + 1.6; wake() }
        let changedMood = p != phase || b != isBreak
        if p != phase { since = now }
        phase = p; isBreak = b; left = max(0, min(1, l)); ticks += 1
        settle()
        guard out else { return }
        if hop == nil {
            if !sliding, let q = perch(), q != pos { pos = q; draw() } // the Dock or the displays changed
            let t = now
            if t > nextBlink { nextBlink = t + .random(in: 3...7); if !resting { blinkAt = t; wake() } }
            if resting, t > nextSnore { nextSnore = t + 5; if !calm { art?.snore() } }
            if changedMood || ticks % 8 == 0 { draw() }
        }
    }
    func cue(_ c: String) {
        guard out, c == "win" || c == "done" else { return }
        cheerUntil = now + 2.4; wake()
    }

    private var resting: Bool { isBreak && phase == "running" }
    private var cheering: Bool { now < cheerUntil }

    // Out while there's a run, unless it's off, sent home, or there's nowhere to sit.
    // Paused or waiting for you, it keeps you company for five minutes, then goes in until you carry on.
    private func settle() {
        let run = phase == "running" || ((phase == "paused" || phase == "ready") && now - since < 300) || (out && cheering)
        if wanted && run { if !out { comeOut() } } else if out { goHome() }
    }
    private func comeOut() {
        guard perch() != nil, let h = home() else { return }
        out = true; build()
        pos = NSPoint(x: h.minX + min(12, h.width / 2), y: h.minY + 2); size = 0.3; squash = 0; lean = 0; look = .zero
        nextBlink = now + 3; nextSnore = now + 2
        startHop(going: true); draw()
        panel?.orderFrontRegardless(); watch(true)
    }
    private func goHome() {
        out = false; watch(false); panel?.ignoresMouseEvents = true
        startHop(going: false)
    }
    private func startHop(going: Bool) {
        // Over the menu bar on the way, so it comes out of the item and not from behind it.
        panel?.level = .statusBar
        hop = (pos, size, now, going)
        if calm { finishHop() } else { wake() }
    }
    private func finishHop() {
        guard let h = hop else { return }
        hop = nil; panel?.level = .floating
        if h.going { size = full; if let p = perch() { pos = p }; if !calm { squashV = -7; wake() }; draw() } else { panel?.orderOut(nil) }
    }

    // MARK: Where to sit

    // One spot, and it stays there: switching apps or moving windows never moves it. It starts at the foot of the
    // screen with the menu bar, towards the right; drag it anywhere and it remembers. The panel isn't allowed into
    // full-screen spaces, so it never turns up over a film or a talk.
    private var placed: NSPoint? {
        get { UserDefaults.standard.string(forKey: "palSpot").map(NSPointFromString) }
        set { UserDefaults.standard.set(newValue.map(NSStringFromPoint), forKey: "palSpot") }
    }
    // Kept on a screen, clear of the Dock and menu bar, even after a display is unplugged.
    private func perch() -> NSPoint? {
        let p = placed
        guard let s = NSScreen.screens.first(where: { s in p.map { s.frame.contains($0) } ?? false }) ?? NSScreen.screens.first else { return nil }
        let v = s.visibleFrame, want = p ?? NSPoint(x: v.maxX - 120, y: v.minY + 5)
        return NSPoint(x: max(v.minX + 34, min(v.maxX - 34, want.x)), y: max(v.minY + 5, min(v.maxY - 60, want.y)))
    }
    // Carried to a new spot by the pointer.
    func place(_ p: NSPoint) {
        placed = p
        guard let q = perch() else { return }
        placed = q
        if !calm { leanV += max(-40, min(40, q.x - pos.x)) * 5 }
        pos = q; wake(); draw()
    }

    // MARK: The pointer

    private func watch(_ on: Bool) {
        monitors.forEach(NSEvent.removeMonitor); monitors = []
        guard on else { return }
        let types: NSEvent.EventTypeMask = [.mouseMoved, .leftMouseDragged]
        if let m = NSEvent.addGlobalMonitorForEvents(matching: types, handler: { [weak self] _ in self?.pointer() }) { monitors.append(m) }
        if let m = NSEvent.addLocalMonitorForEvents(matching: types, handler: { [weak self] e in self?.pointer(); return e }) { monitors.append(m) }
    }
    func pointer() {
        guard out, hop == nil, let panel else { return }
        let m = NSEvent.mouseLocation, c = NSPoint(x: pos.x, y: pos.y + 22), dx = m.x - c.x, dy = m.y - c.y
        // Only the body takes clicks; the rest of the little window lets them through.
        let on = abs(dx) < 25 && abs(dy) < 25
        if panel.ignoresMouseEvents == on, !sliding { panel.ignoresMouseEvents = !on }
        let near = hypot(dx, dy) < 150 && !resting
        let to = near ? CGPoint(x: max(-4, min(4, dx / 18)), y: max(-3, min(3, -dy / 18))) : .zero
        if to != lookTo { lookTo = to; wake() }
    }
    private var sliding = false, grab: (mouse: NSPoint, pos: NSPoint)?
    func mouseDown() { grab = (NSEvent.mouseLocation, pos); sliding = false }
    func mouseDragged() {
        guard let g = grab else { return }
        let m = NSEvent.mouseLocation, dx = m.x - g.mouse.x, dy = m.y - g.mouse.y
        if !sliding && hypot(dx, dy) < 4 { return }
        sliding = true
        place(NSPoint(x: g.pos.x + dx, y: g.pos.y + dy))
    }
    func mouseUp() {
        if grab != nil, !sliding { sendHome() }
        grab = nil; sliding = false
    }
    @objc func sendHome() { sentHome = true; settle() }
    @objc func neverAgain() { turnOff() }
    func menu() -> NSMenu {
        let m = NSMenu()
        for (t, a) in [("Back to the Menu Bar", #selector(sendHome)), ("Don’t Come Out Again", #selector(neverAgain))] { let i = NSMenuItem(title: t, action: a, keyEquivalent: ""); i.target = self; m.addItem(i) }
        return m
    }

    // MARK: Moving

    private func wake() {
        guard frames == nil, panel != nil else { return }
        last = now
        let t = Timer(timeInterval: 1.0 / 60, repeats: true) { [weak self] _ in self?.frame() }
        RunLoop.main.add(t, forMode: .common); frames = t
    }
    private func frame() {
        let t = now, dt = CGFloat(min(0.05, t - last)); last = t
        if hop != nil { stepHop(t) }
        squashV += (-squash * 260 - squashV * 13) * dt; squash = max(-0.3, min(0.3, squash + squashV * dt))
        leanV += (-lean * 120 - leanV * 9) * dt; lean = max(-28, min(28, lean + leanV * dt))
        look.x += (lookTo.x - look.x) * min(1, dt * 12); look.y += (lookTo.y - look.y) * min(1, dt * 12)
        draw()
        let still = hop == nil && !cheering && t > waveUntil && t - blinkAt > 0.2 && abs(squash) < 0.002 && abs(squashV) < 0.02 && abs(lean) < 0.1 && abs(leanV) < 1 && hypot(look.x - lookTo.x, look.y - lookTo.y) < 0.05
        if still { squash = 0; squashV = 0; lean = 0; leanV = 0; look = lookTo; draw(); frames?.invalidate(); frames = nil }
    }
    private func stepHop(_ t: CFTimeInterval) {
        guard let h = hop else { return }
        let k = CGFloat(min(1, (t - h.start) / 0.6))
        let to: NSPoint, end: CGFloat
        if h.going { to = perch() ?? pos; end = full } else if let r = home() { to = NSPoint(x: r.minX + min(12, r.width / 2), y: r.minY + 2); end = 0.3 } else { to = pos; end = 0.1 }
        // Up first, then down onto the edge; from the menu bar it simply drops.
        let fromBar = h.size < 0.5 && h.going, arc = fromBar ? 0 : max(30, min(110, abs(to.x - h.from.x) * 0.16 + 30))
        let ky = fromBar ? k * k : k
        pos = NSPoint(x: h.from.x + (to.x - h.from.x) * k, y: h.from.y + (to.y - h.from.y) * ky + sin(k * .pi) * arc)
        size = h.size + (end - h.size) * min(1, k * 1.3)
        lean = sin(k * .pi) * (to.x < h.from.x ? -14 : 14); leanV = 0
        if k >= 1 { lean = 0; finishHop() }
    }

    private func draw() {
        guard let panel, let art else { return }
        let t = now, p = 1 - left, focus = phase == "running" && !isBreak, wave = t < waveUntil, cheer = cheering
        var pose = PalArt.Pose(); pose.look = look; pose.legs = size > 0.45; pose.resting = resting
        if cheer { pose.eyeOpen = 0.25; pose.mouth = .open; pose.armsUp = 1 }
        else if resting { pose.eyeOpen = 0.1; pose.mouth = .o }
        else if phase == "paused" { pose.eyeOpen = 0.5; pose.mouth = .flat }
        else if phase == "ready" { pose.eyeOpen = 1.1; pose.armsUp = wave ? 0.75 + 0.25 * CGFloat(sin(t * 16)) : 0 }
        else if focus {
            if lookTo == .zero { pose.look.y += 2.2 } // eyes on the work
            if p > 0.88 { pose.eyeOpen = 1.2 }
            else if p > 0.6 { pose.eyeOpen = 0.78; pose.brows = true; pose.mouth = .wobble; pose.sweat = 1 }
            else if p > 0.25 { pose.eyeOpen = 0.78; pose.brows = true; pose.mouth = .flat }
        }
        if t - blinkAt < 0.14, !cheer { pose.eyeOpen = 0.1 }
        let jump = cheer && !calm ? abs(sin(CGFloat(cheerUntil - t) * 9)) * 18 : 0
        CATransaction.begin(); CATransaction.setDisableActions(true)
        art.pose(pose)
        // The layer it's in is flipped (y down), so a lean to the right is a positive angle.
        var m = CATransform3DMakeRotation((lean + (resting ? 7 : 0)) * .pi / 180, 0, 0, 1)
        m = CATransform3DScale(m, size * (1 - squash * 0.7), size * (1 + squash), 1)
        art.root.transform = m
        art.root.position = CGPoint(x: foot.x, y: box.height - foot.y - jump)
        CATransaction.commit()
        panel.setFrameOrigin(NSPoint(x: (pos.x - foot.x).rounded(), y: (pos.y - foot.y).rounded()))
    }

    private func build() {
        guard panel == nil else { return }
        let p = PalPanel(contentRect: NSRect(origin: .zero, size: box), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        p.isOpaque = false; p.backgroundColor = .clear; p.hasShadow = false; p.level = .floating; p.hidesOnDeactivate = false
        p.canHide = false; p.isReleasedWhenClosed = false; p.ignoresMouseEvents = true; p.isExcludedFromWindowsMenu = true
        p.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
        let v = PalView(frame: NSRect(origin: .zero, size: box)); v.pal = self
        let host = CALayer(); v.layer = host; v.wantsLayer = true
        // y runs down in the art. AppKit resets the flip on a view's own layer, so it goes on one inside it.
        let page = CALayer(); page.frame = CGRect(origin: .zero, size: box); page.isGeometryFlipped = true; host.addSublayer(page)
        let a = PalArt(scale: NSScreen.screens.map(\.backingScaleFactor).max() ?? 2)
        page.addSublayer(a.root)
        v.setAccessibilityElement(false)
        p.contentView = v; panel = p; art = a
    }
}

// macOS pushes a window down to keep it under the menu bar. Ours is mostly empty air, and if it's moved the face is
// drawn somewhere other than where we listen for clicks, so it can't be picked up again.
final class PalPanel: NSPanel {
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

// Takes the clicks: click to send it home, drag to put it somewhere else, right-click for its two choices.
final class PalView: NSView {
    weak var pal: Companion?
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func updateTrackingAreas() {
        super.updateTrackingAreas(); trackingAreas.forEach(removeTrackingArea)
        addTrackingArea(NSTrackingArea(rect: bounds, options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways], owner: self))
    }
    override func mouseMoved(with event: NSEvent) { pal?.pointer() }
    override func mouseExited(with event: NSEvent) { pal?.pointer() }
    override func mouseDown(with event: NSEvent) { pal?.mouseDown() }
    override func mouseDragged(with event: NSEvent) { pal?.mouseDragged() }
    override func mouseUp(with event: NSEvent) { pal?.mouseUp() }
    override func rightMouseDown(with event: NSEvent) { if let m = pal?.menu() { NSMenu.popUpContextMenu(m, with: event, for: self) } }
}

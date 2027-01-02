// Before a folder becomes the pages folder: would it bring in files that aren't anyone's pages? Every Markdown file in it
// and in the folders under it becomes a page, and goes to the account if there is one. So a general folder (all of
// Documents) gets a Dynadoro folder inside it instead, and one with a lot of other Markdown is asked about first.
// On its own so it can be tested without the app: tests/folder-check.sh.
import Foundation

struct FolderCheck {
    enum Answer: Equatable { case fine, general, many(count: Int, atLeast: Bool) }
    /// This many files Dynadoro didn't write is worth a question.
    static let many = 100
    static let maxFiles = 5_000, maxLooked = 50_000, maxDepth = 12

    /// Folders everything ends up in, whatever is in them today: they're never looked into.
    static func isGeneral(_ u: URL, home: URL = URL(fileURLWithPath: NSHomeDirectory())) -> Bool {
        let p = clean(u), h = clean(home), cloud = h + "/library/mobile documents"
        let named = ["", "/documents", "/desktop", "/downloads", "/library", "/movies", "/music", "/pictures", "/public", "/applications", "/dropbox", "/onedrive", "/google drive"].map { h + $0 }
        if named.contains(p) || p == cloud || p == cloud + "/com~apple~clouddocs" { return true }
        if h.hasPrefix(p == "/" ? "/" : p + "/") { return true } // the home folder is inside it
        let parts = p.split(separator: "/")
        if parts.count == 1 || (parts.count == 2 && parts[0] == "volumes") { return true } // the top of a disk
        let clouds = h + "/library/cloudstorage" // Google Drive, Dropbox and OneDrive, each in a folder of its own
        return p == clouds || (p.hasPrefix(clouds + "/") && p.dropFirst(clouds.count + 1).split(separator: "/").count == 1)
    }

    /// True when the folder lives inside a cloud-synced location (iCloud Drive, CloudStorage providers, legacy cloud
    /// folders, or a Desktop/Documents folder synced via iCloud).
    static func isCloudSynced(_ u: URL, home: URL = URL(fileURLWithPath: NSHomeDirectory())) -> Bool {
        let p = clean(u), h = clean(home)
        let roots = [
            h + "/library/mobile documents",
            h + "/library/cloudstorage",
            h + "/dropbox",
            h + "/onedrive",
            h + "/google drive",
        ]
        if roots.contains(where: { p == $0 || p.hasPrefix($0 + "/") }) { return true }
        let fm = FileManager.default
        var probe = u.resolvingSymlinksInPath().standardizedFileURL
        if fm.isUbiquitousItem(at: probe) { return true }
        while !fm.fileExists(atPath: probe.path) {
            let parent = probe.deletingLastPathComponent()
            if parent.path == probe.path { break }
            probe = parent
        }
        return fm.isUbiquitousItem(at: probe)
    }

    // Symbolic links followed, and capitals and accents one way: the Mac's disks don't tell them apart.
    private static func clean(_ u: URL) -> String {
        let p = u.resolvingSymlinksInPath().standardizedFileURL.path.precomposedStringWithCanonicalMapping.lowercased()
        return p.count > 1 && p.hasSuffix("/") ? String(p.dropLast()) : p
    }

    /// Looks inside, for `limit` seconds at most. Skips what the pages folder skips: hidden folders, bundles, links and code.
    static func look(_ root: URL, home: URL = URL(fileURLWithPath: NSHomeDirectory()), limit: TimeInterval = 3) -> Answer {
        if isGeneral(root, home: home) { return .general }
        let fm = FileManager.default, end = Date().addingTimeInterval(limit), keys: [URLResourceKey] = [.isDirectoryKey, .isSymbolicLinkKey, .isPackageKey]
        var others = 0, looked = 0, queue: [(URL, Int)] = [(root, 0)], next = 0
        while next < queue.count {
            let (dir, depth) = queue[next]; next += 1
            for u in (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: keys)) ?? [] {
                looked += 1
                if looked > maxLooked || others >= maxFiles || Date() > end { return .many(count: others, atLeast: true) }
                let n = u.lastPathComponent
                if n.hasPrefix(".") { // in iCloud, not on this Mac: ".Name.md.icloud". It may be anyone's, so it counts
                    if n.hasSuffix(".icloud"), isPage(String(n.dropFirst().dropLast(7))) { others += 1 }
                    continue
                }
                let v = try? u.resourceValues(forKeys: Set(keys))
                if v?.isDirectory == true {
                    if v?.isSymbolicLink != true, v?.isPackage != true, depth < maxDepth, n != "node_modules", !fm.fileExists(atPath: u.appendingPathComponent(".git").path) { queue.append((u, depth + 1)) }
                } else if isPage(n), !isOurs(u) { others += 1 }
            }
        }
        return others >= many ? .many(count: others, atLeast: false) : .fine
    }
    static func isPage(_ n: String) -> Bool { let e = (n as NSString).pathExtension.lowercased(); return e == "md" || e == "markdown" }
    /// A page Dynadoro wrote, going by the top of the file.
    static func isOurs(_ u: URL) -> Bool {
        guard let f = try? FileHandle(forReadingFrom: u) else { return false }
        defer { try? f.close() }
        let lines = String(decoding: (try? f.read(upToCount: 2048)) ?? Data(), as: UTF8.self).split(whereSeparator: \.isNewline)
        guard lines.first?.trimmingCharacters(in: .whitespaces) == "---" else { return false }
        for l in lines.dropFirst() { if l.hasPrefix("tempo:") { return true }; if l.hasPrefix("---") || l.hasPrefix("...") { return false } }
        return false
    }
}

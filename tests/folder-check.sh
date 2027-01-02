#!/usr/bin/env bash
# Which folders the Mac app asks about before keeping pages in them (mac/FolderCheck.swift), on made-up folders.
set -euo pipefail
cd "$(dirname "$0")/.."
T="$(mktemp -d "${TMPDIR:-/tmp}/dynadoro-folders.XXXXXX")"
cat > "$T/main.swift" <<'S'
import Foundation
let fm = FileManager.default, home = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("me"); var bad = 0
func dir(_ p: String) -> URL { let u = home.appendingPathComponent(p); try! fm.createDirectory(at: u, withIntermediateDirectories: true); return u }
func fill(_ p: String, _ n: Int, _ text: String = "# A note\n", ext: String = "md") { let d = dir(p); for i in 0..<n { try! text.write(to: d.appendingPathComponent("\(i).\(ext)"), atomically: false, encoding: .utf8) } }
func check(_ what: String, _ got: FolderCheck.Answer, _ want: FolderCheck.Answer) { if got != want { bad += 1 }; print(got == want ? "ok  " : "FAIL", what, got == want ? "" : "got \(got), wanted \(want)") }
func look(_ p: String, limit: TimeInterval = 10) -> FolderCheck.Answer { FolderCheck.look(dir(p), home: home, limit: limit) }
let ours = "---\ntempo: 1\nid: a\nkind: plan\n---\nWork - 20\n"

for p in ["", "Documents", "Desktop", "Downloads", "Library/Mobile Documents/com~apple~CloudDocs", "Library/CloudStorage/GoogleDrive-me"] { check("general: ~/\(p)", look(p), .general) }
check("general: in other capitals", FolderCheck.look(home.appendingPathComponent("documents"), home: home), .general)
for p in ["/", "/Users", "/Volumes/Disk"] { check("general: \(p)", FolderCheck.look(URL(fileURLWithPath: p), home: URL(fileURLWithPath: "/Users/me")), .general) }
try! fm.createSymbolicLink(at: home.appendingPathComponent("link"), withDestinationURL: home.appendingPathComponent("Documents")); check("general: a link to Documents", FolderCheck.look(home.appendingPathComponent("link"), home: home), .general)
check("empty", look("Documents/Dynadoro"), .fine)
fill("Documents/Few", 99); check("99 notes", look("Documents/Few"), .fine)
fill("Documents/Vault/Work", 60); fill("Documents/Vault/Home/Old", 60, ext: "markdown"); check("120 notes in folders", look("Documents/Vault"), .many(count: 120, atLeast: false))
fill("Documents/Mine/A", 400, ours); fill("Documents/Mine", 5); check("400 pages of ours and 5 notes", look("Documents/Mine"), .fine)
fill("Documents/Win", 150, ours.replacingOccurrences(of: "\n", with: "\r\n")); check("ours, with Windows line ends", look("Documents/Win"), .fine)
fill("Documents/Code/node_modules/x", 300); fill("Documents/Code/app/docs", 300); _ = dir("Documents/Code/app/.git"); fill("Documents/Code/.hidden", 300); fill("Documents/Code/pics", 300, ext: "png"); check("code, hidden folders and pictures don't count", look("Documents/Code"), .fine)
for i in 0..<120 { try! "x".write(to: dir("Documents/Cloud").appendingPathComponent(".\(i).md.icloud"), atomically: false, encoding: .utf8) }; check("still in iCloud", look("Documents/Cloud"), .many(count: 120, atLeast: false))
check("out of time", look("Documents/Vault", limit: -1), .many(count: 0, atLeast: true))
fill("Documents/Huge", 5_200); let t = Date(); check("more than it counts", look("Documents/Huge"), .many(count: 5_000, atLeast: true)); print(String(format: "     %.0f ms", Date().timeIntervalSince(t) * 1000))

func checkCloud(_ what: String, _ p: String, _ want: Bool, create: Bool = true) {
    let u = create ? dir(p) : home.appendingPathComponent(p)
    let got = FolderCheck.isCloudSynced(u, home: home)
    if got != want { bad += 1 }
    print(got == want ? "ok  " : "FAIL", what, got == want ? "" : "got \(got), wanted \(want)")
}
checkCloud("cloud: iCloud Drive root", "Library/Mobile Documents/com~apple~CloudDocs", true)
checkCloud("cloud: iCloud Drive subfolder", "Library/Mobile Documents/com~apple~CloudDocs/Dynadoro", true)
checkCloud("cloud: iCloud Mobile Documents container", "Library/Mobile Documents/iCloud~md~obsidian/Documents/Vault", true)
checkCloud("cloud: CloudStorage Dropbox subfolder", "Library/CloudStorage/Dropbox/Notes", true)
checkCloud("cloud: CloudStorage OneDrive subfolder", "Library/CloudStorage/OneDrive-Personal/Dynadoro", true)
checkCloud("cloud: CloudStorage GoogleDrive subfolder", "Library/CloudStorage/GoogleDrive-me/My Drive/Notes", true)
checkCloud("cloud: legacy Dropbox", "Dropbox/Dynadoro", true)
checkCloud("cloud: legacy OneDrive", "OneDrive/Dynadoro", true)
checkCloud("cloud: legacy Google Drive", "Google Drive/Dynadoro", true)
checkCloud("cloud: non-existent iCloud subfolder", "Library/Mobile Documents/com~apple~CloudDocs/NewFolder", true, create: false)
checkCloud("local: ~/Dynadoro", "Dynadoro", false)
checkCloud("local: ~/Notes", "Notes", false)
checkCloud("local: non-existent ~/Dynadoro/Sub", "Dynadoro/Sub", false, create: false)
checkCloud("local: sibling prefix ~/DropboxBackup", "DropboxBackup", false)

print(bad == 0 ? "All passed" : "\(bad) failed"); exit(bad == 0 ? 0 : 1)
S
swiftc -O mac/FolderCheck.swift "$T/main.swift" -o "$T/check"
"$T/check" "$T"

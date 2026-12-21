// Run on Mac from the repo root:
// swiftc apps/macos/macos/Vaaluation-macOS/{HomeActivity,GameLocator}.swift apps/macos/tests/HomeActivityReplay.swift -o /tmp/home-test && /tmp/home-test
import Foundation

@main
struct HomeActivityReplay {
  static func main() {
    let suite = "test.home." + UUID().uuidString
    let defaults = UserDefaults(suiteName: suite)!
    defer { defaults.removePersistentDomain(forName: suite) }
    let day = Calendar.current.startOfDay(for: Date())
    var now = day.addingTimeInterval(3600)
    var front: (String, pid_t)? = ("poe1", 123)
    let tracker = HomeActivity(defaults: defaults, clock: { now }, foreground: { front })
    tracker.tick()
    func advance(_ seconds: Int) {
      for _ in 0..<seconds {
        now.addTimeInterval(1)
        tracker.tick()
      }
    }
    func totals(_ game: String) -> [String: Double] {
      tracker.snapshot(game, at: now)["areas"] as! [String: Double]
    }
    func send(_ game: String, _ pid: Int, _ line: String) {
      tracker.receive(
        ["2026/11/27 16:38:44 461595047 df706388 [INFO Client \(pid)] " + line], game: game)
    }
    func generate(_ game: String, _ pid: Int, _ level: Int) {
      tracker.receive(
        [
          "2026/11/27 16:38:44 461594662 3e27650f [DEBUG Client \(pid)] Generating level \(level) area \"MapWorldsBoneCrypt\" with seed 4108969150"
        ], game: game)
    }
    generate("poe1", 123, 81)
    send("poe1", 123, "[SCENE] Set Source [(null)]")
    // Timings from two visits, including the duplicate PoE 1 entry event.
    send("poe1", 123, "[SCENE] Set Source [Bone Crypt]")
    advance(1)
    send("poe1", 123, ": You have entered Bone Crypt.")
    precondition(tracker.visits["poe1"]?.level == 81 && tracker.visits["poe1"]?.seconds == 1)
    advance(85)
    send("poe1", 123, "[SCENE] Set Source [Alpine Plateau Hideout]")
    precondition(tracker.visits["poe1"]?.level == nil)
    advance(42)
    send("poe1", 123, "[SCENE] Set Source [Bone Crypt]")
    precondition(tracker.visits["poe1"]?.seconds == 0)
    advance(151)
    precondition(tracker.visits["poe1"]?.seconds == 151)
    precondition(totals("poe1") == ["Bone Crypt": 237, "Alpine Plateau Hideout": 42])
    front = ("poe2", 456)
    tracker.tick()
    send("poe2", 456, "[SCENE] Set Source [The Bone Pits]")
    advance(142)
    send("poe2", 456, "[SCENE] Set Source [Act 2]")
    precondition(tracker.visits["poe2"] == nil)
    advance(5)
    send("poe2", 456, "[SCENE] Set Source [Bloodreaver Manor Hideout]")
    advance(131)
    send("poe2", 456, "[SCENE] Set Source [(null)]")
    front = nil
    tracker.tick()
    advance(30)
    precondition(
      totals("poe2") == ["The Bone Pits": 142, "Other areas": 5, "Bloodreaver Manor Hideout": 131])
    front = ("poe2", 456)
    tracker.tick()
    generate("poe2", 456, 36)
    send("poe2", 456, "[SCENE] Set Source [Chimeral Wetlands]")
    advance(8)
    front = nil
    tracker.tick()
    advance(14)
    send("poe2", 456, "[LOADING SCREEN] (Chimeral Wetlands) Duration = 22.282 seconds")
    front = ("poe2", 456)
    tracker.tick()
    advance(30)
    precondition(totals("poe2")["Loading"] == 8 && totals("poe2")["Chimeral Wetlands"] == 30)
    precondition(tracker.visits["poe2"]?.level == 36 && tracker.visits["poe2"]?.seconds == 30)
    generate("poe2", 789, 65)
    send("poe2", 456, "[SCENE] Set Source [A new area]")
    precondition(tracker.visits["poe2"]?.level == nil)
    front = ("poe1", 789)
    tracker.tick()
    advance(3)
    precondition(totals("poe1")["Other areas"] == 3)
    now = Calendar.current.date(byAdding: .day, value: 1, to: day)!.addingTimeInterval(-2)
    tracker.tick()
    advance(5)
    precondition(totals("poe1") == ["Other areas": 3] && totals("poe2").isEmpty)
    for role in ["Duelist", "Blood Mage"] {
      let prefix = "2026/12/13 22:03:53 123 abc [INFO Client 456] "
      let entry = "Tester (\(role)) is now level "
      let log = [": " + entry + "42", ": " + entry + "43", "@From Someone: " + entry + "99"].map {
        prefix + $0
      }.joined(separator: "\r\n")
      let events = HomeActivity.recentCharacters(Data(log.utf8), skipFirst: false)
      precondition(events.count == 1 && events[0]["level"] as? Int == 43)
    }
    let prefix = "2026/12/13 22:03:53 123 abc [INFO Client 456] "
    let levelUp = "Искра (Маг крови) достигает 12 уровня."
    let valid = prefix + ": " + levelUp
    let invalid = [
      "@От кого Игрок: " + levelUp,
      "#Игрок: " + levelUp,
      ": Игрок: " + levelUp,
      ": Искра (Маг крови) достигает 0 уровня.",
      ": Искра (Маг крови) достигает 101 уровня.",
      ": Искра (Маг крови) достигает 13",
      ": Искра (Маг крови) is now level 13 уровня.",
      ": Искра (Маг крови) достигает 13 уровня. Сообщение",
    ].map { prefix + $0 }
    for line in invalid { precondition(HomeActivity.characterEvent(line) == nil) }
    let lines = [prefix + ": Искра (Ведьма) достигает 11 уровня", valid] + invalid
    let russian = HomeActivity.recentCharacters(
      Data(lines.joined(separator: "\r\n").utf8), skipFirst: false)
    precondition(russian.count == 1 && russian[0]["level"] as? Int == 12)
    precondition(russian[0]["name"] as? String == "Искра" && russian[0]["role"] as? String == "Маг крови")
    tracker.receive(lines, game: "poe2")
    precondition(defaults.dictionary(forKey: "home.levelUp.poe2")?["level"] as? Int == 12)
    precondition(defaults.dictionary(forKey: "home.levelUp.poe1") == nil)
    print(
      "PASS: both games, repeat visits, menus, hideouts, background, relaunch, midnight and character lookup"
    )
  }
}

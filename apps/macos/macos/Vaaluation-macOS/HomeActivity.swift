import AppKit

// Daily timing and optional local character tracking.
// Count foreground time even before the next area transition is known.
final class HomeActivity {
  static let shared = HomeActivity()
  private let defaults: UserDefaults
  private let clock: () -> Date
  private let foreground: () -> (String, pid_t)?
  private var previous: Date

  init(
    defaults: UserDefaults = .standard, clock: @escaping () -> Date = Date.init,
    foreground: @escaping () -> (String, pid_t)? = {
      guard let app = NSWorkspace.shared.frontmostApplication, GameLocator.isGame(app) else {
        return nil
      }
      return (GameLocator.game(of: app), app.processIdentifier)
    }
  ) {
    self.defaults = defaults
    self.clock = clock
    self.foreground = foreground
    previous = clock()
  }
  private var activeGame: String?
  private var activePID: pid_t?
  struct Visit {
    let pid: pid_t
    let name: String
    let level: Int?
    var seconds: Double = 0
  }
  private(set) var visits: [String: Visit] = [:]
  private var nextLevel: [String: (pid: pid_t, level: Int, received: Date)] = [:]

  // A scene can appear well before loading finishes. Remember its starting
  // total so only foreground seconds from this visit can be reclassified.
  private var pendingLoad: [String: (day: Double, baseline: Double)] = [:]

  func start() {
    tick()
    Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in self.tick() }
  }

  private func key(_ game: String) -> String { "home.activity." + game }

  func snapshot(_ game: String, at now: Date = Date()) -> [String: Any] {
    let start = Calendar.current.startOfDay(for: now).timeIntervalSince1970
    let saved = defaults.dictionary(forKey: key(game))
    if let saved, saved["day"] as? Double == start { return saved }
    return ["day": start, "checks": 0, "areas": [String: Double]()]
  }

  func checked(_ game: String) {
    var data = snapshot(game)
    data["checks"] = (data["checks"] as? Int ?? 0) + 1
    defaults.set(data, forKey: key(game))
  }

  func tick() {
    let now = clock()
    defer {
      previous = now
      let front = foreground()
      activeGame = front?.0
      activePID = front?.1
    }
    guard let game = activeGame else { return }
    let elapsed = now.timeIntervalSince(previous)
    guard elapsed > 0, elapsed < 20 else { return }  // skip sleep, including across midnight
    let visit = visits[game]
    let name = visit?.pid == activePID ? visit?.name : nil
    // A visit spans midnight even though the daily totals reset.
    if name != nil { visits[game]?.seconds += elapsed }
    let seconds = min(elapsed, now.timeIntervalSince(Calendar.current.startOfDay(for: now)))
    guard seconds > 0 else { return }
    var data = snapshot(game, at: now)
    var totals = data["areas"] as? [String: Double] ?? [:]
    totals[name ?? "Other areas", default: 0] += seconds
    data["areas"] = totals
    defaults.set(data, forKey: key(game))
  }

  func resetArea() {
    tick()
    visits.removeAll()
    nextLevel.removeAll()
    pendingLoad.removeAll()
  }

  // Only English and Russian client system events. Never infer a player
  // from chat or the area level.
  private static let levelUp = try! NSRegularExpression(
    pattern:
      #"^\d{4}/\d{2}/\d{2} \d\d:\d\d:\d\d [^\[]*\[INFO Client \d+\] : ([\p{L}\p{M}\p{N}_'’\-]{1,64}) \(([\p{L} \-]{1,48})\) (?:is now level ([1-9]\d?|100)|достигает ([1-9]\d?|100) уровня)\.?\s*$"#
  )

  static func characterEvent(_ line: String) -> [String: Any]? {
    guard line.contains(" is now level ") || line.contains(" достигает ") else { return nil }
    let text = line as NSString
    guard
      let match = levelUp.firstMatch(in: line, range: NSRange(location: 0, length: text.length))
    else { return nil }
    let levelRange = match.range(at: match.range(at: 3).location == NSNotFound ? 4 : 3)
    guard let level = Int(text.substring(with: levelRange)) else { return nil }
    return [
      "name": text.substring(with: match.range(at: 1)),
      "role": text.substring(with: match.range(at: 2)), "level": level,
    ]
  }

  static func recentCharacters(_ data: Data, skipFirst: Bool) -> [[String: Any]] {
    var found = [[String: Any]]()
    var seen = Set<String>()
    let lines = data.split(separator: 10, omittingEmptySubsequences: false)
    for bytes in lines.dropFirst(skipFirst ? 1 : 0).reversed() where bytes.count < 1024 {
      guard let line = String(bytes: bytes, encoding: .utf8),
        let event = characterEvent(line), let name = event["name"] as? String,
        seen.insert(name).inserted
      else { continue }
      found.append(event)
      if found.count == 24 { break }
    }
    return found
  }

  func dashboard(_ game: String) -> [String: Any] {
    var result = snapshot(game)
    result["character"] = defaults.dictionary(forKey: "home.levelUp." + game)
    if let visit = visits[game],
      let app = NSRunningApplication(processIdentifier: visit.pid), GameLocator.isGame(app),
      GameLocator.game(of: app) == game
    {
      result["area"] = visit.name
      result["areaLevel"] = visit.level
      result["visitSeconds"] = visit.seconds
    }
    return result
  }

  // PoE 2 reports scene names, while PoE 1 also emits an entry message.
  // Generation can precede or follow the null scene marker. Only consume it
  // once, for the next named scene from this game process.
  private static let generation = try! NSRegularExpression(
    pattern:
      #"^\d{4}/\d{2}/\d{2} \d\d:\d\d:\d\d [^\[]*\[DEBUG Client (\d+)\] Generating level ([1-9]\d{0,2}) area "[^"]+"(?: with seed \d+)?\s*$"#
  )
  private static let transition = try! NSRegularExpression(
    pattern:
      #"^\d{4}/\d{2}/\d{2} \d\d:\d\d:\d\d [^\[]*\[INFO Client (\d+)\] (?:\[SCENE\] Set Source \[([^\]]{1,128})\]|: You have entered (.{1,128})\.)\s*$"#
  )
  private static let loaded = try! NSRegularExpression(
    pattern:
      #"^\d{4}/\d{2}/\d{2} \d\d:\d\d:\d\d [^\[]*\[INFO Client (\d+)\] \[LOADING SCREEN\] \((.{1,128})\) Duration = ([0-9.]+) seconds\s*$"#
  )

  private func finishLoading(_ line: String, game: String) {
    let text = line as NSString
    guard let pending = pendingLoad[game], let visit = visits[game],
      let match = Self.loaded.firstMatch(
        in: line, range: NSRange(location: 0, length: text.length)),
      Int32(text.substring(with: match.range(at: 1))) == visit.pid,
      text.substring(with: match.range(at: 2)) == visit.name,
      let duration = Double(text.substring(with: match.range(at: 3)))
    else { return }
    tick()
    pendingLoad[game] = nil
    let name = visit.name
    if let seconds = visits[game]?.seconds { visits[game]?.seconds = max(0, seconds - duration) }
    var data = snapshot(game, at: previous)
    var totals = data["areas"] as? [String: Double] ?? [:]
    let baseline = data["day"] as? Double == pending.day ? pending.baseline : 0
    let total = totals[name] ?? 0
    let loading = min(duration, total - baseline)
    guard loading > 0 else { return }
    totals[name] = total > loading ? total - loading : nil
    totals["Loading", default: 0] += loading
    data["areas"] = totals
    defaults.set(data, forKey: key(game))
  }

  func receive(_ lines: [String], game: String) {
    for line in lines.reversed() {
      guard let event = Self.characterEvent(line) else { continue }
      defaults.set(event, forKey: "home.levelUp." + game)
      break
    }
    for line in lines {
      if line.contains("Generating level ") {
        let text = line as NSString
        if let match = Self.generation.firstMatch(
          in: line, range: NSRange(location: 0, length: text.length)),
          let pid = Int32(text.substring(with: match.range(at: 1))),
          let level = Int(text.substring(with: match.range(at: 2)))
        {
          nextLevel[game] = (pid, level, clock())
        }
        continue
      }
      if line.contains("[LOADING SCREEN]") {
        finishLoading(line, game: game)
        continue
      }
      guard line.contains("Set Source [") || line.contains("You have entered ") else { continue }
      let text = line as NSString
      guard
        let match = Self.transition.firstMatch(
          in: line, range: NSRange(location: 0, length: text.length)),
        let pid = Int32(text.substring(with: match.range(at: 1)))
      else { continue }
      let name = text.substring(
        with: match.range(at: match.range(at: 2).location == NSNotFound ? 3 : 2))
      tick()
      // The PoE 2 world map emits "Act 2" etc. Loading and menu time
      // counts toward play time but must not inflate named area totals.
      let menu = name.range(of: #"^Act [0-9]+$"#, options: .regularExpression) != nil
      if name == "(null)" || name == "(unknown)" || menu {
        visits[game] = nil
        pendingLoad[game] = nil
        if name != "(null)" { nextLevel[game] = nil }
      } else {
        let scene = match.range(at: 2).location != NSNotFound
        // PoE 1 often announces the same scene twice, once in chat.
        if !scene, visits[game]?.pid == pid, visits[game]?.name == name { continue }
        let generation = nextLevel.removeValue(forKey: game)
        let level = generation.flatMap { item in
          item.pid == pid && (0...60).contains(previous.timeIntervalSince(item.received))
            ? item.level : nil
        }
        visits[game] = Visit(pid: pid, name: name, level: level)
        if scene {
          let data = snapshot(game, at: previous)
          let totals = data["areas"] as? [String: Double]
          pendingLoad[game] = (
            Calendar.current.startOfDay(for: previous).timeIntervalSince1970, totals?[name] ?? 0
          )
        } else {
          pendingLoad[game] = nil
        }
      }
    }
  }
}

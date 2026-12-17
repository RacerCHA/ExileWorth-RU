using System.Text.RegularExpressions;

namespace ExileWorth.Windows;

// Only explicit local level-up lines, never area levels, whispers or party chat.
internal sealed record BannerCharacter(string Name, string Role, string Base, int Level)
{
    private static readonly Regex Event = new(
        @"^\d{4}/\d\d/\d\d \d\d:\d\d:\d\d [^\[]*\[INFO Client \d+\] : ([\p{L}\p{M}\p{N}_'’\-]{1,64}) \(([A-Za-z \-]{1,48})\) is now level ([1-9]\d?|100)\.?\s*$",
        RegexOptions.CultureInvariant);
    private static readonly Dictionary<(string Game, string Role), string> Roles = new()
    {
        [("poe1", "Duelist")] = "Duelist",
        [("poe1", "Slayer")] = "Duelist",
        [("poe1", "Gladiator")] = "Duelist",
        [("poe1", "Champion")] = "Duelist",
        [("poe1", "Marauder")] = "Marauder",
        [("poe1", "Juggernaut")] = "Marauder",
        [("poe1", "Berserker")] = "Marauder",
        [("poe1", "Chieftain")] = "Marauder",
        [("poe1", "Ranger")] = "Ranger",
        [("poe1", "Deadeye")] = "Ranger",
        [("poe1", "Warden")] = "Ranger",
        [("poe1", "Pathfinder")] = "Ranger",
        [("poe1", "Scion")] = "Scion",
        [("poe1", "Ascendant")] = "Scion",
        [("poe1", "Reliquarian")] = "Scion",
        [("poe1", "Luminary")] = "Scion",
        [("poe1", "Shadow")] = "Shadow",
        [("poe1", "Assassin")] = "Shadow",
        [("poe1", "Saboteur")] = "Shadow",
        [("poe1", "Trickster")] = "Shadow",
        [("poe1", "Templar")] = "Templar",
        [("poe1", "Inquisitor")] = "Templar",
        [("poe1", "Hierophant")] = "Templar",
        [("poe1", "Guardian")] = "Templar",
        [("poe1", "Witch")] = "Witch",
        [("poe1", "Necromancer")] = "Witch",
        [("poe1", "Elementalist")] = "Witch",
        [("poe1", "Occultist")] = "Witch",
        [("poe2", "Druid")] = "Druid",
        [("poe2", "Shaman")] = "Druid",
        [("poe2", "Oracle")] = "Druid",
        [("poe2", "Duelist")] = "Duelist",
        [("poe2", "Knight")] = "Duelist",
        [("poe2", "Master-at-Arms")] = "Duelist",
        [("poe2", "Huntress")] = "Huntress",
        [("poe2", "Amazon")] = "Huntress",
        [("poe2", "Ritualist")] = "Huntress",
        [("poe2", "Spirit Walker")] = "Huntress",
        [("poe2", "Mercenary")] = "Mercenary",
        [("poe2", "Witchhunter")] = "Mercenary",
        [("poe2", "Gemling Legionnaire")] = "Mercenary",
        [("poe2", "Tactician")] = "Mercenary",
        [("poe2", "Monk")] = "Monk",
        [("poe2", "Invoker")] = "Monk",
        [("poe2", "Acolyte of Chayula")] = "Monk",
        [("poe2", "Martial Artist")] = "Monk",
        [("poe2", "Ranger")] = "Ranger",
        [("poe2", "Deadeye")] = "Ranger",
        [("poe2", "Pathfinder")] = "Ranger",
        [("poe2", "Shadow")] = "Shadow",
        [("poe2", "Assassin")] = "Shadow",
        [("poe2", "Infiltrator")] = "Shadow",
        [("poe2", "Sorceress")] = "Sorceress",
        [("poe2", "Stormweaver")] = "Sorceress",
        [("poe2", "Chronomancer")] = "Sorceress",
        [("poe2", "Disciple of Varashta")] = "Sorceress",
        [("poe2", "Warrior")] = "Warrior",
        [("poe2", "Titan")] = "Warrior",
        [("poe2", "Warbringer")] = "Warrior",
        [("poe2", "Smith of Kitava")] = "Warrior",
        [("poe2", "Witch")] = "Witch",
        [("poe2", "Blood Mage")] = "Witch",
        [("poe2", "Infernalist")] = "Witch",
        [("poe2", "Lich")] = "Witch",
    };

    public static BannerCharacter[] Recent(string path, string game)
    {
        using var file = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        file.Position = Math.Max(0, file.Length - 4 * 1024 * 1024);
        using var reader = new StreamReader(file);
        if (file.Position > 0) reader.ReadLine();
        var latest = new Dictionary<string, BannerCharacter>(StringComparer.OrdinalIgnoreCase);
        while (reader.ReadLine() is string line)
        {
            if (!line.Contains(" is now level ")) continue;
            var m = Event.Match(line);
            if (!m.Success || !Roles.TryGetValue((game, m.Groups[2].Value), out var portrait)) continue;
            string name = m.Groups[1].Value;
            latest[name] = new(name, m.Groups[2].Value, portrait, int.Parse(m.Groups[3].Value));
        }
        return latest.Values.OrderBy(c => c.Name).ToArray();
    }
}

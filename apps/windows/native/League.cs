namespace ExileWorth.Windows;

internal record League(string Id, string Text)
{
    // The trade API identifies leagues by id regardless of the game's language.
    // Use the localized title only in the UI and for matching Client.txt.
    public static string LabelFor(string id) => id switch
    {
        "Standard" => "Стандарт",
        "Hardcore" => "Одна жизнь",
        "Conquerors of Wraeclast" => "Завоеватели Рэкласта",
        _ => id,
    };

    public string DisplayName => LabelFor(Text);
    public override string ToString() => DisplayName;
}

import type { PriceWarning } from './pricing';

// Translate only for display. API errors, server details, retry data and search
// values remain untouched for both desktop clients.
const messages = new Map([
  ['No text to parse.', 'Описание предмета пусто.'],
  [
    'Text does not look like a copied Path of Exile item.',
    'В буфере обмена нет описания предмета Path of Exile.',
  ],
  [
    'Missing item name. Copy an item in the game and try again.',
    'Нет названия предмета. Скопируйте его из игры ещё раз.',
  ],
  [
    'Copy a complete item from the game client.',
    'Скопируйте полное описание предмета из игры.',
  ],
  [
    'No cluster-jewel modifiers were recognized. Copy the item again or check it on the trade site.',
    'Свойства кластерного самоцвета не распознаны. Скопируйте его ещё раз или проверьте на сайте торговли.',
  ],
  [
    'Missing map or waystone tier. Copy the complete item again.',
    'Не указан ранг карты или путевого камня. Скопируйте описание целиком.',
  ],
  [
    'The exchange catalogue could not be read. Try again later.',
    'Не удалось прочитать каталог обмена. Повторите попытку позже.',
  ],
  ['The trade API returned invalid JSON.', 'Сайт торговли вернул некорректный JSON.'],
  [
    'The item name table could not be read.',
    'Не удалось прочитать справочник предметов.',
  ],
  ['Invalid exchange history response.', 'Получены неверные данные об истории обмена.'],
  ['Price check superseded.', 'Началась новая проверка цены.'],
  ['Unknown minimum preset', 'Неизвестный вариант минимального значения.'],
  [
    'Unsupported search filters. Copy a listed item search.',
    'Эти фильтры не поддерживаются. Скопируйте ссылку на поиск объявлений.',
  ],
  [
    'Copy the full search address for the selected game and league.',
    'Скопируйте полную ссылку на поиск для выбранной игры и лиги.',
  ],
  [
    'This short link contains no filters. Use the full trade search URL or Watch item in Price Check.',
    'В короткой ссылке нет фильтров. Скопируйте полный адрес поиска или выберите «Отслеживать» после проверки цены.',
  ],
  [
    'No priced listings found. Try again later or adjust the search filters.',
    'Нет предложений с ценой. Измените фильтры или повторите поиск позже.',
  ],
  ['fetch failed', 'Не удалось подключиться к серверу. Проверьте соединение.'],
]);

const templates: readonly [RegExp, string][] = [
  [/^Cached first ask · (.+) · (\d+)s ago$/, 'Минимум из кэша · $1 · $2 с назад'],
  [
    /^Rate limited by the trade API\. Try again in (\d+)s\.$/,
    'Лимит запросов. Повторите через $1 с.',
  ],
  [/^Could not reach the trade API: /, 'Не удалось подключиться к сайту торговли. '],
  [/^The trade API rejected the search /, 'Сайт торговли отклонил запрос '],
  [
    /^The trade API returned an unexpected .+\. ExileWorth may need an update\.$/,
    'Формат ответа сайта торговли изменился. Возможно, потребуется обновить ExileWorth.',
  ],
  [/^Item names unavailable \((\d+)\)\.$/, 'Названия предметов недоступны (HTTP $1).'],
  [/^Exchange history unavailable \((\d+)\)\.$/, 'История обмена недоступна (HTTP $1).'],
  [
    /^Unrecognized rarity "(.+)"\..+$/,
    'Редкость «$1» не распознана. Скопируйте предмет из русского или английского клиента PoE 2.',
  ],
  [
    /^This (?:item's|cluster-jewel) modifier is not supported yet: “(.+)”\. Check this item on the trade site\.$/,
    'Свойство «$1» пока не поддерживается. Проверьте предмет на сайте торговли.',
  ],
  [
    /^"(.+)" is not a base type in (PoE [12])\..+$/,
    'Базовый тип «$1» не найден в $2. Проверьте выбор игры и попробуйте снова.',
  ],
  [
    /^No trade category for “(.+)” in (PoE [12])\..+$/,
    'Для «$1» нет торговой категории в $2. Проверьте выбор игры и заново скопируйте предмет.',
  ],
  [
    /^“(.+)” is not an exact item name in the trade catalogue\..+$/,
    'Название «$1» не найдено в торговом каталоге. Скопируйте описание предмета целиком.',
  ],
  [
    /^Cannot build a trade search for this item .+$/,
    'Не удалось составить запрос для этого предмета.',
  ],
  [
    /^Item level minimum exceeds the maximum\..+$/,
    'Минимальный уровень предмета выше максимального. Уменьшите минимум или отключите максимум.',
  ],
  [
    /^Quality minimum exceeds the maximum\..+$/,
    'Минимальное качество выше максимального. Уменьшите минимум или отключите максимум.',
  ],
];

export function russianTradeMessage(message: string): string {
  const match = messages.get(message);
  if (match !== undefined) return match;
  for (const [pattern, translation] of templates) {
    if (pattern.test(message)) return message.replace(pattern, translation);
  }
  return message;
}

export function russianTradeWarning(warning: PriceWarning): string {
  return warning.kind === 'single-seller'
    ? 'Большинство дешёвых предложений у одного продавца. У других цена может быть выше.'
    : 'Несколько самых дешёвых объявлений с одинаковой ценой разместили один или два продавца. Проверьте предложения других продавцов.';
}

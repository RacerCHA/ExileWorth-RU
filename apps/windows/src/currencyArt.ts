import forms from './currency-forms.json';
import rows from './currency-names.json';
import icons from './item-icons.json';

export const itemIcons: Record<string, string> = icons;
interface MoneyInfo {
  name: string;
  short: string;
  icon: string;
}
const index = new Map<string, MoneyInfo>();
// Trade ids are case-sensitive. For example "temporalis" is a key and
// "Temporalis" is the unique body armour it references.
const trades = new Map<string, MoneyInfo>();
const key = (s: string) => s.trim().toLowerCase().replace(/ё/g, 'е');
for (const row of rows) {
  const [name, short, icon] = row as [string, string, string, ...string[]];
  const info = { name, short, icon };
  if (row[5]) trades.set(row[5], info);
  for (const text of [name, ...row.slice(3)]) if (text) index.set(key(text), info);
}
export function moneyInfo(token: string): MoneyInfo {
  if (token.startsWith('ggg-') && Object.hasOwn(itemIcons, token))
    return { name: '', short: '', icon: token };
  return (
    trades.get(token.trim()) ??
    index.get(key(token)) ?? { name: token, short: token, icon: '' }
  );
}
const tokens =
  /(?<![\p{L}_-])(?:exalted(?: orb)?|divine(?: orb)?|chaos(?: orb)?|regal(?: orb)?|vaal(?: orb)?|orb of (?:alchemy|augmentation|transmutation|chance)|alch|aug|transmute|div|ex|gcp|annul|chance)(?![\p{L}_-])/giu;
export function localizeMoney(text: string) {
  return text.replace(tokens, (part) => moneyInfo(part).short);
}
const labels = [
  ...new Set(
    rows
      .filter((row) => row.length >= 5)
      .map(([label]) => label!)
      .filter(Boolean),
  ),
]
  .sort((a, b) => b.length - a.length)
  .map((label) => ({ label, normal: key(label) }));
export function findMoney(text: string): string | undefined {
  if (index.has(key(text))) return text;
  const token = text.match(tokens)?.[0];
  if (token) return token;
  const normalized = key(text);
  if (!/[а-я]/u.test(normalized)) return;
  return (
    labels.find(({ normal }) => normalized.includes(normal))?.label ??
    normalized.match(
      /(?<!\p{L})(возв\.|бож\.|хаос|алх\.|усил\.|превр\.|ваал|царей|удачи|отмены)(?!\p{L})/u,
    )?.[0]
  );
}

const counted = Object.entries(forms);
const plural = new Intl.PluralRules('ru');
/** Only amounts use inflection. Keep nominative labels in menus and search. */
export function countedMoney(currency: string, amount: string) {
  const name = moneyInfo(currency).name;
  const number = amount.replace(/\s/g, '').match(/(\d+(?:[.,]\d+)?)$/)?.[1];
  if (!number) return name;
  const category = plural.select(Number(number.replace(',', '.')));
  for (const [prefix, variants] of counted) {
    if (name === prefix || name.startsWith(prefix + ' ')) {
      const index =
        category === 'one' ? 0 : category === 'few' ? 1 : category === 'many' ? 2 : 3;
      return variants[index]! + name.slice(prefix.length);
    }
  }
  return name;
}

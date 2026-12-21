import rows from './currency-names.json';
import png from './currency-png.json';

export const currencyPng: Record<string, string> = png;
interface MoneyInfo {
  name: string;
  short: string;
  icon: string;
}
const index = new Map<string, MoneyInfo>();
const key = (s: string) => s.trim().toLowerCase().replace(/ё/g, 'е');
for (const row of rows) {
  const [name, short, icon] = row as [string, string, string, ...string[]];
  const info = { name, short, icon };
  for (const text of [name, ...row.slice(3)]) if (text) index.set(key(text), info);
}
export function moneyInfo(token: string): MoneyInfo {
  return index.get(key(token)) ?? { name: token, short: token, icon: '' };
}
const tokens =
  /(?<![\p{L}_-])(?:exalted(?: orb)?|divine(?: orb)?|chaos(?: orb)?|regal(?: orb)?|vaal(?: orb)?|orb of (?:alchemy|augmentation|transmutation|chance)|alch|aug|transmute|div|ex|gcp|annul|chance)(?![\p{L}_-])/giu;
export function localizeMoney(text: string) {
  return text.replace(tokens, (part) => moneyInfo(part).short);
}
const labels = [...new Set(rows.map(([label]) => label!).filter(Boolean))]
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

import { russianItemName } from '@vaaluation/item-parser';

type Reward = { label: string; total: number | null; each?: number };
const key = (name: string) =>
  name.trim().toLowerCase().replace(/ё/g, 'е').replace(/’/g, "'").replace(/\s+/g, ' ');

// Duplicate names are ambiguous. Never pick a cheaper tier by substring.
export function compareRewards(
  input: string,
  market: { name: string; rate: number }[],
): Reward[] {
  const prices = new Map<string, (typeof market)[number] | null>();
  const russian = /[а-яё]/i.test(input);
  for (const row of market) {
    const names = new Set([key(row.name)]);
    if (russian) names.add(key(russianItemName(row.name)));
    for (const id of names) prices.set(id, prices.has(id) ? null : row);
  }
  return input
    .split(/[;\r\n]/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line): Reward => {
      const match = /^([1-9][0-9]{0,3}|[Il])\s*[xXхХ×]\s*(.+)$/.exec(line);
      // OCR may read a standalone 1 as an uppercase I or lowercase L.
      const quantity =
        match && match[1] !== 'I' && match[1] !== 'l' ? Number(match[1]) : 1;
      const row = prices.get(key(match ? match[2]! : line));
      if (!row || !Number.isFinite(row.rate) || row.rate <= 0)
        return { label: line, total: null };
      return {
        label: quantity + '× ' + (russian ? russianItemName(row.name) : row.name),
        each: row.rate,
        total: quantity * row.rate,
      };
    })
    .sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
}

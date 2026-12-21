// The Russian fallback uses only the existing reward catalogue. A known item
// outside the catalogue must not become an offer just because OCR read its name.
const stacks = new Set([
  ...require('./runeshape-stacks.json'),
  ...Object.values(require('./runeshape-currencies.json')),
]);
const { skills, supports } = require('./runeshape-gems.json');
const names = new Map();
const normalize = (text) => text.trim().toLowerCase().replace(/\s+/gu, ' ');
for (const [ru, en] of require('../../../packages/item-parser/src/data/ru-items.json')) {
  if (!/[а-яё]/iu.test(ru)) continue;
  const key = normalize(ru);
  names.set(key, names.has(key) && names.get(key) !== en ? null : en);
}

function russianReward(label) {
  if (typeof label !== 'string' || label.length > 100) return;
  const text = normalize(label);
  // Never infer a missing digit, a tier, or a level from another row.
  const stack = /^([1-9]\d{0,3})\s*[xх×]\s*(.+)$/u.exec(text);
  if (stack) {
    const name = names.get(stack[2]);
    if (stacks.has(name)) return stack[1] + 'x ' + name;
    return;
  }
  const support = /^(?:камень поддержки|поддержка):\s*(.+)$/u.exec(text);
  if (support) {
    const name = names.get(support[1]);
    if (supports.includes(name)) return 'Support: ' + name;
    return;
  }
  const skill =
    /^(?:камень умения|умение) (?:уровень (\d{1,2})|(\d{1,2}) уровня):\s*(.+)$/u.exec(
      text,
    );
  if (!skill) return;
  const level = skill[1] ?? skill[2];
  const name = names.get(skill[3]);
  if (/^(?:[1-9]|1\d|20)$/.test(level) && skills.includes(name))
    return 'Skill Level ' + level + ': ' + name;
}

async function russianPanel(crops, native) {
  if (!native || crops.length < 3 || crops.length > 32) return [];
  const read = async (contrast) => {
    const labels = await native(crops, { language: 'ru', contrast });
    if (!Array.isArray(labels) || labels.length !== crops.length) return;
    const rows = labels.map(russianReward);
    if (rows.every(Boolean) && new Set(rows).size === rows.length) return rows;
  };
  const original = await read(false);
  if (!original) return [];
  const contrast = await read(true);
  return contrast && original.every((row, i) => row === contrast[i])
    ? ['#visible=' + original.length, ...original]
    : [];
}

module.exports = { russianPanel };

// Sorting some 3,200 named openings into folders: kind of game > opening > variation.
// The list names things by move order, so one system can sit under several names; those are brought together here.

const TOGETHER = [
  [/London System/, 'London System'],
  [/Colle System/, 'Colle System'],
  [/Torre Attack/, 'Torre Attack'],
  [/Stonewall Attack/, 'Stonewall Attack'],
  [/Budapest/, 'Budapest Gambit'],
  [/Veresov/, 'Richter-Veresov Attack'],
  [/^(Queen's Pawn Game|Indian Defense): Zukertort/, 'Zukertort Opening'],
  [/^Vienna Gambit/, 'Vienna Game'],
  [/^Neo-Grünfeld/, 'Grünfeld Defense'],
  [/^Blackmar-Diemer/, 'Blackmar-Diemer Gambit'],
  [/^Pseudo Queen's Indian/, "Queen's Indian Defense"],
];

/** The folder an opening belongs in. */
export function familyOf(name) {
  for (const [re, to] of TOGETHER) if (re.test(name)) return to;
  const head = name.split(':')[0].split(',')[0];
  return /^Queen's Gambit/.test(head) ? head : head.replace(/ (Accepted|Declined|Refused)$/, '');
}

/** The folder within that: the variation, or '' for the opening itself. */
export function branchOf(name) {
  const family = familyOf(name);
  const rest = name.includes(':') ? name.slice(name.indexOf(':') + 1).trim() : '';
  if (name === family) return '';
  if (TOGETHER.some(([re]) => re.test(name))) return name.replace(/,.*$/, '') === family ? '' : name.split(',')[0];
  if (!rest) return name.split(',')[0];
  return rest.split(',')[0];
}

export const KINDS = ['1.e4 e5', 'Sicilian (1.e4 c5)', 'Other answers to 1.e4', '1.d4 d5', 'Indian and other answers to 1.d4', '1.c4, 1.Nf3 and the rest'];

/** Index into KINDS, from the moves of the opening. */
export function kindOf([a, b]) {
  if (a === 'e4') return b === 'e5' || !b ? 0 : b === 'c5' ? 1 : 2;
  if (a === 'd4') return b === 'd5' || !b ? 3 : 4;
  return 5;
}

/**
 * names: [{ name, sans, n }] -> [{ kind, families: [{ name, n, main, items, branches: [{ name, items }] }] }], the most played first.
 * main: the entry that stands for the family.
 */
export function folders(names) {
  const families = new Map();
  for (const o of names) {
    const f = familyOf(o.name);
    if (!families.has(f)) families.set(f, { name: f, items: [] });
    families.get(f).items.push(o);
  }
  const kinds = KINDS.map((kind) => ({ kind, families: [] }));
  for (const f of families.values()) {
    f.items.sort((a, b) => b.n - a.n);
    const byLength = [...f.items].sort((a, b) => a.sans.length - b.sans.length || b.n - a.n);
    f.main = f.items.find((o) => o.name === f.name) || byLength[0];
    // a system reached in several ways is best shown by the way most games take
    if (TOGETHER.some(([, to]) => to === f.name)) f.main = f.items[0];
    f.n = Math.max(...f.items.map((o) => o.n));
    const branches = new Map();
    for (const o of f.items) {
      const b = branchOf(o.name);
      if (!b) continue;
      if (!branches.has(b)) branches.set(b, { name: b, items: [] });
      branches.get(b).items.push(o);
    }
    f.branches = [...branches.values()];
    kinds[kindOf(f.main.sans)].families.push(f);
  }
  for (const k of kinds) k.families.sort((a, b) => b.n - a.n);
  return kinds.filter((k) => k.families.length);
}

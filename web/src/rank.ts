export interface Findable { label: string; hint?: string; words?: string }

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Every typed word must appear somewhere; a match at the start of the name comes first. Accents never matter. */
export function rank<T extends Findable>(items: T[], query: string): T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return items;
  const score = (i: T) => {
    const label = plain(i.label), all = plain(`${i.label} ${i.hint ?? ''} ${i.words ?? ''}`);
    if (!words.every((w) => all.includes(w))) return -1;
    if (label.startsWith(words[0])) return 0;
    if (label.split(/\s+/).some((x) => x.startsWith(words[0]))) return 1;
    return label.includes(words[0]) ? 2 : 3;
  };
  return items.map((i) => ({ i, s: score(i) })).filter((x) => x.s >= 0).sort((a, b) => a.s - b.s).map((x) => x.i);
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export function shuffle<T>(arr: T[], rnd: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** 가중 비복원 추출(Efraimidis–Spirakis). 가중치가 클수록 자주 뽑힌다. */
export function weightedSample<T>(items: T[], weights: number[], m: number, rnd: () => number): T[] {
  return items
    .map((it, i) => ({ it, k: Math.pow(Math.max(rnd(), 1e-12), 1 / Math.max(weights[i] ?? 1, 1e-9)) }))
    .sort((a, b) => b.k - a.k)
    .slice(0, Math.min(m, items.length))
    .map((x) => x.it);
}

export function sample<T>(arr: T[], m: number, rnd: () => number): T[] {
  return shuffle(arr, rnd).slice(0, Math.min(m, arr.length));
}

import { shuffle } from "./rng.ts";

/**
 * Curveball 교환: 입찰별 응찰 업체 집합에서 두 입찰을 골라 서로 겹치지 않는 업체들을 무작위로 다시 나눈다.
 * 업체별 응찰 횟수와 입찰별 응찰 업체 수가 정확히 보존되므로, 참여 빈도가 업체마다 다른 귀무에서도 편향이 없다.
 */
export class Curveball {
  readonly sets: Set<string>[];
  private rnd: () => number;
  constructor(lists: string[][], rnd: () => number) {
    this.rnd = rnd;
    this.sets = lists.map((l) => new Set(l));
  }
  trade(times: number): void {
    const n = this.sets.length;
    if (n < 2) return;
    for (let t = 0; t < times; t++) {
      const i = Math.floor(this.rnd() * n);
      let j = Math.floor(this.rnd() * (n - 1));
      if (j >= i) j++;
      const a = this.sets[i]!, b = this.sets[j]!;
      const onlyA = [...a].filter((x) => !b.has(x));
      const onlyB = [...b].filter((x) => !a.has(x));
      if (onlyA.length === 0 || onlyB.length === 0) continue;
      const pool = shuffle([...onlyA, ...onlyB], this.rnd);
      onlyA.forEach((x) => a.delete(x));
      onlyB.forEach((x) => b.delete(x));
      pool.forEach((x, k) => (k < onlyA.length ? a : b).add(x));
    }
  }
  lists(): string[][] {
    return this.sets.map((s) => [...s]);
  }
}

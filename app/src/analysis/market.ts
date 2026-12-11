import type { Bid } from "./types.ts";

/** 시장 키: 시·군·구|블록, 시·도 키: 시·도|블록. 블록은 최신 학년도부터 거꾸로 blockYears개씩 자른다. */
export function marketKeys(bids: Bid[], blockYears: number): { marketKey: (b: Bid) => string; regionKey: (b: Bid) => string } {
  const maxYear = bids.length ? Math.max(...bids.map((b) => b.schoolYear)) : 0;
  const block = (b: Bid): number => Math.floor((maxYear - b.schoolYear) / blockYears);
  return { marketKey: (b) => `${b.sigungu}|${block(b)}`, regionKey: (b) => `${b.region}|${block(b)}` };
}

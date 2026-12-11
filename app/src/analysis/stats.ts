/** 정렬된 배열의 p분위수(선형 보간). */
export function quantile(sorted: number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const pos = (n - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** 이항분포 상단 확률 P(X >= k), X ~ Bin(n, p0). */
export function binomTail(n: number, k: number, p0: number): number {
  if (k <= 0) return 1;
  if (k > n) return 0;
  const r = p0 / (1 - p0);
  let pmf = Math.pow(1 - p0, n);
  let sum = 0;
  for (let x = 0; x <= n; x++) {
    if (x >= k) sum += pmf;
    pmf *= ((n - x) / (x + 1)) * r;
  }
  return Math.min(1, sum);
}

/** Benjamini–Hochberg q값. 입력 순서를 유지해 반환. */
export function benjaminiHochberg(p: number[]): number[] {
  const m = p.length;
  const order = p.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const q = new Array<number>(m).fill(1);
  let prev = 1;
  for (let r = m - 1; r >= 0; r--) {
    const [pv, idx] = order[r]!;
    prev = Math.min(prev, (pv * m) / (r + 1));
    q[idx] = prev;
  }
  return q;
}

export const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / a.length;
export const sd = (a: number[]): number => {
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
};

/** Deterministic pseudo-random helpers so demo data is stable between runs. */

export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function rng(seed: string | number): () => number {
  let a = typeof seed === "number" ? seed >>> 0 : hashString(seed);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(r: () => number, items: readonly T[]): T {
  return items[Math.floor(r() * items.length) % items.length];
}

export function between(r: () => number, min: number, max: number): number {
  return min + r() * (max - min);
}

export function intBetween(r: () => number, min: number, max: number): number {
  return Math.floor(between(r, min, max + 1));
}

/** Knuth's Poisson sampler — fine for the small rates we use. */
export function poisson(r: () => number, lambda: number): number {
  if (lambda <= 0) return 0;
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > L && k < 1000);
  return k - 1;
}

/** EAN-13 in the 200–299 "restricted circulation" range: guaranteed not to be a real retail product. */
export function demoEan(seed: string): string {
  const r = rng(`ean:${seed}`);
  let digits = `2${intBetween(r, 0, 9)}${intBetween(r, 0, 9)}`;
  while (digits.length < 12) digits += `${intBetween(r, 0, 9)}`;
  const sum = digits
    .split("")
    .map(Number)
    .reduce((s, d, i) => s + d * (i % 2 === 0 ? 1 : 3), 0);
  return `${digits}${(10 - (sum % 10)) % 10}`;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Price ending in .99/.95/.49 like real listings. */
export function retailPrice(r: () => number, value: number): number {
  const endings = [0.99, 0.95, 0.49, 0.99, 0.0];
  const whole = Math.max(1, Math.floor(value));
  return round2(whole + pick(r, endings));
}

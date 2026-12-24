// What is in the pack? Nappies, wipes and formula are sold in so many sizes
// that the pack price says very little: on 24 December 2026 Takealot listed
// size 2 nappies from about R2,76 to R18,76 each. This reads a listing's
// title into a count (or a weight) so the app can show a price per nappy,
// per wipe or per 100 g. Pure and without imports: sync-pricewatch and the
// app both load it.
//
// The rule that matters: a title that can be read two ways gives null, and
// the app then shows no unit price. A wrong "cheapest per nappy" is worse
// than none. The titles in the tests are real ones from the four shops.

export type PackKind = "nappy" | "wipe" | "formula";

export interface Pack {
  kind: PackKind;
  /** Nappies or wipes in total, or grams (ml when ready to feed). */
  amount: number;
  unit: "each" | "g" | "ml";
  /** Nappy size ("2", "4+") or formula stage ("1"), when the title says. */
  size: string | null;
}

/** HTML entities, including the doubly escaped ones Baby City's search page
 *  carries ("94&&#x23;039&#x3B;s" is "94's"). */
export function decodeEntities(input: string): string {
  let s = input;
  for (let i = 0; i < 3; i++) {
    const next = s
      .replace(/&&#x23;/gi, "&#").replace(/&amp;/gi, "&")
      .replace(/&#x([0-9a-f]{1,6});/gi, (m, h) => char(parseInt(h, 16)) ?? m)
      .replace(/&#(\d{1,7});/g, (m, d) => char(Number(d)) ?? m)
      .replace(/&quot;/gi, '"').replace(/&apos;/gi, "'").replace(/&nbsp;/gi, " ")
      .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
    if (next === s) break;
    s = next;
  }
  return s.replace(/\u00a0/g, " ");
}
const char = (n: number): string | null => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : null);

/** Lower case, accents dropped, so "NESTLÉ" and "Nestle" are one word. */
export function fold(s: string): string {
  return decodeEntities(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[\u2018\u2019`]/g, "'").replace(/[®™©]/g, "");
}

const NOT_A_NAPPY = /\b(bags?|sacks?|liners?|bins?|creams?|creme|cloth|reusable|washable|swim\w*|covers?|changing|balm|ointment|caddy|organi[sz]er|disposal|refills?|dolls?)\b/;
const NOT_WIPES = /\b(holder|container|dispenser|warmer|case|cloth|reusable)\b/;
const NOT_FORMULA = /\b(sterili[sz]\w*|maker|mixer|warmer|shaker|dispenser|bottles?|pourer|cereal|cerelac|nestum|nido|spoons?|container|bundle|combo)\b/;
const FORMULA_BRAND = /\b(nan|lactogen|pelargon|alula|infacare|similac|isomil|novalac|aptamil|s-?26)\b/;

function kindOf(t: string): PackKind | null {
  const wipe = /\bwipes?\b/.test(t);
  const nappy = /\b(napp(y|ies)|diapers?)\b/.test(t) || (/\b(pampers|huggies|cuddlers)\b/.test(t) && /\bsize\s*\d/.test(t));
  // "94's x 2 Diapers & 10 Wipes" is a bundle: no one unit price is true.
  if (wipe && nappy) return null;
  if (wipe) return NOT_WIPES.test(t) ? null : "wipe";
  if (nappy) return NOT_A_NAPPY.test(t) ? null : "nappy";
  const formula = FORMULA_BRAND.test(t) ||
    (/\b(formula|milk)\b/.test(t) && /\b(infant|baby|starter|follow[- ]?(up|on))\b/.test(t));
  return formula && !NOT_FORMULA.test(t) ? "formula" : null;
}

const uniq = (ns: number[]) => [...new Set(ns)];

/** How many nappies or wipes, or null when the title is not clear. */
function countOf(title: string, kind: "nappy" | "wipe"): number | null {
  const t = title
    // Numbers that are never a count: body weights, sizes, ages, percentages.
    .replace(/(up to|over|from)?\s*[<>+]?\s*\d+([.,]\d+)?\s*(-|–|to)?\s*(\d+([.,]\d+)?)?\s*\+?\s*kgs?\b/g, " ")
    .replace(/\bsize\s*\d(?!\d)(-\d(?!\d))?\+?/g, " ")
    .replace(/\bno\.?\s*\d\b/g, " ")
    .replace(/\d+([.,]\d+)?\s*%/g, " ")
    .replace(/\d+\s*(-\s*\d+)?\s*(months?|years?)\b/g, " ")
    .replace(/\s+/g, " ");

  const word = "(?:nappy pants|nappies|nappy|diapers?|wipes?|pants|count|pieces|disposable|packs?)";
  const products: number[] = [];
  const factors: number[] = [];
  const re = new RegExp(`(\\d+)(?:\\s*'?s)?(?: ${word})*\\s*[x×]\\s*(\\d+)`, "g");
  let rest = t.replace(re, (_m, a, b) => {
    products.push(Number(a) * Number(b));
    factors.push(Number(a), Number(b));
    return " ";
  });
  // A multiplier left over ("2 x Huggies … 66 Nappies") was not understood.
  if (/\d\s*[x×]\s|\s[x×]\s*\d/.test(rest)) return null;

  const singles: number[] = [];
  let bundled = false;
  rest = rest.replace(/\bpack of (\d+)|(\d+)\s*'?s?\s*(?:value |jumbo |mega )?packs?\b/g, (_m, a, b) => {
    const n = Number(a ?? b);
    // "4 Pack", "4s Value Pack": how many packs, not how many wipes.
    if (n < 12) bundled = true; else singles.push(n);
    return " ";
  });
  rest = rest.replace(new RegExp(`(\\d+)(?:\\s*'?s\\b|\\s*(?:baby )?(?:nappy|nappies|diapers?|wipes?|pants|count|pieces)\\b|\\s*\\(\\s*pack)`, "g"), (_m, a) => {
    singles.push(Number(a));
    return " ";
  });
  // "Huggies … Jumbo Pack Size 2 74": a bare number closing the title.
  const tail = rest.trim().match(/(?:^|[\s-])(\d{2,3})[\s/.)]*$/);
  if (tail && Number(tail[1]) >= 20) singles.push(Number(tail[1]));

  const totals = uniq(products);
  if (totals.length > 1) return null;
  const counts = uniq(singles);
  if (totals.length === 1) {
    // "336 (6x56)" agrees with itself; anything else said must be a factor.
    if (counts.some(n => n !== totals[0] && !factors.includes(n))) return null;
    return bundled ? null : totals[0];
  }
  if (counts.length === 0) return null;
  const max = Math.max(...counts);
  // No single pack of wipes holds more than about 120, so a bigger number
  // is the total ("4s Value Pack - 224 Wipes", "80 … Wipes 240 Pack").
  // Nappies have no such line, so there two numbers mean no answer.
  const isTotal = kind === "wipe" && max > 120;
  if (bundled || counts.length > 1) {
    return isTotal && counts.every(n => max % n === 0) ? max : null;
  }
  return max;
}

function weightOf(t: string): { amount: number; unit: "g" | "ml" } | null {
  const found: { amount: number; unit: "g" | "ml" }[] = [];
  const num = "(\\d+(?:[.,]\\d+)?)\\s*(kg|grams?|gr|g|ml|l)\\b";
  const read = (n: string, u: string, times: number) => {
    const big = u === "kg" || u === "l";
    found.push({
      amount: Math.round(Number(n.replace(",", ".")) * (big ? 1000 : 1) * times),
      unit: u === "ml" || u === "l" ? "ml" : "g",
    });
    return " ";
  };
  const rest = t
    .replace(new RegExp(`(\\d+)\\s*[x×]\\s*${num}`, "g"), (_m, k, n, u) => read(n, u, Number(k)))
    .replace(new RegExp(`${num}\\s*[x×]\\s*(\\d+)`, "g"), (_m, n, u, k) => read(n, u, Number(k)))
    .replace(new RegExp(num, "g"), (_m, n, u) => read(n, u, 1));
  if (/\b\d+\s*-?\s*packs?\b|\bpack of \d|\d\s*[x×]\s|\s[x×]\s*\d/.test(rest)) return null;
  if (found.length === 0) return null;
  if (found.some(f => f.amount !== found[0].amount || f.unit !== found[0].unit)) return null;
  return found[0];
}

function sizeOf(t: string, kind: PackKind): string | null {
  if (kind === "wipe") return null;
  if (kind === "nappy") {
    if (/\bsize\s*\d-\d(?!\d)/.test(t)) return null;
    const all = [...t.matchAll(/\bsize\s*(\d\+?)|\bno\.?\s*(\d)\b/g)].map(m => m[1] ?? m[2]);
    return new Set(all).size === 1 ? all[0] : null;
  }
  const m = t.match(/\bstage\s*(\d)\b/) ?? t.match(/\bno\.?\s*(\d)\b/) ??
    t.match(/\b(?:nan|optipro|gold|alula|lactogen|infacare|comfort|isomil|formula|symbiotic)\s+(\d)(?=\s|$)(?!\s*[x×])/);
  return m ? m[1] : null;
}

export function packOf(title: string): Pack | null {
  const t = fold(title);
  const kind = kindOf(t);
  if (!kind) return null;
  const size = sizeOf(t, kind);
  if (kind === "formula") {
    const w = weightOf(t);
    return w && w.amount >= 200 && w.amount <= 20_000 ? { kind, ...w, size } : null;
  }
  const amount = countOf(t, kind);
  // Outside this it is a misreading, or a sample pack nobody compares.
  if (amount === null || amount < 10 || amount > (kind === "nappy" ? 500 : 3000)) return null;
  return { kind, amount, unit: "each", size };
}

/** Rand per nappy, per wipe, or per 100 g / 100 ml. */
export function perUnit(price: number, pack: Pack): number {
  return pack.unit === "each" ? price / pack.amount : (price / pack.amount) * 100;
}

/** Things that share a unit price worth comparing: the same kind, the same
 *  size or stage, and powder never against ready to feed. */
export function packGroup(p: Pack): string | null {
  if (p.kind === "wipe") return "wipe";
  return p.size === null ? null : `${p.kind}:${p.size}:${p.unit}`;
}

// ---- the same pack at another shop ----

/** Range names that make two packs of one brand, size and count different
 *  products. If one title says it, the other has to. */
const RANGES = [
  "gold", "premium", "pants", "comfort", "extra", "overnight", "sensitive", "pure", "natural",
  "lactose", "ar", "ha", "protect", "soy", "isomil", "special", "gentle", "complete",
];
const FILLER = new Set([
  "infant", "formula", "baby", "milk", "powder", "starter", "follow", "up", "on", "stage", "tin", "can", "no",
  "from", "birth", "for", "young", "children", "the", "and", "with", "of", "to", "months", "month",
]);
const ranges = (t: string) => RANGES.filter(r => new RegExp(`\\b${r}s?\\b`).test(t)).join(",");

/** The brand, or a listing's first word when the shop gives none. */
const brandOf = (title: string, brand: string | null) =>
  fold(brand && brand.trim() ? brand : title.trim().split(/\s+/)[0] ?? "");

/** Is this worth asking "same product?" about. Null when the first title is
 *  not a pack this module can read, so the general rule applies. Otherwise 0,
 *  or a score: brand, kind, size, count and range all have to agree. A
 *  person still confirms it, or the barcode does. */
export function packScore(a: string, b: string, brand: string | null): number | null {
  const pa = packOf(a);
  if (!pa) return null;
  const pb = packOf(b);
  if (!pb || pa.kind !== pb.kind || pa.unit !== pb.unit || pa.amount !== pb.amount) return 0;
  if (pa.size !== pb.size) return 0;
  const fa = fold(a), fb = fold(b);
  const bw = brandOf(a, brand).split(/[^a-z0-9]+/).filter(Boolean);
  if (!bw.length || !bw.every(w => fb.includes(w))) return 0;
  if (ranges(fa) !== ranges(fb)) return 0;
  const own = (t: string) => new Set(t.split(/[^a-z0-9]+/)
    .filter(w => w.length > 1 && !/\d/.test(w) && !FILLER.has(w) && !bw.includes(w)));
  const A = own(fa), B = own(fb);
  const both = [...A].filter(w => B.has(w)).length;
  // Nestle makes NAN, Lactogen and Pelargon: the name itself must agree.
  if (pa.kind === "formula" && A.size > 0 && both / A.size < 0.75) return 0;
  return 0.5 + 0.5 * (both / Math.max(1, A.size + B.size - both));
}

/** What to type into another shop's search for this pack, or null. The
 *  general query is the title's first six words, which for a nappy is all
 *  marketing and loses the size. */
export function packQuery(title: string, brand: string | null): string | null {
  const p = packOf(title);
  if (!p) return null;
  const t = fold(title);
  const b = brandOf(title, brand);
  const range = RANGES.filter(r => new RegExp(`\\b${r}\\b`).test(t));
  if (p.kind === "nappy") return [b, ...range, p.size ? `size ${p.size}` : "", "nappies"].filter(Boolean).join(" ");
  if (p.kind === "wipe") return [b, ...range, "baby wipes"].join(" ");
  const own = t.split(/[^a-z0-9]+/).filter(w => w.length > 1 && !/\d/.test(w) && !FILLER.has(w) && !b.includes(w));
  return [b, ...own.slice(0, 4), p.size ?? ""].filter(Boolean).join(" ");
}

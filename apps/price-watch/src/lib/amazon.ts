// "Check Amazon": a search on Amazon.co.za for the person to read. Amazon
// refuses automated visits, so nothing here fetches it, tracks it or counts
// it in the comparison.
import { packQuery } from '../../supabase/functions/sync-pricewatch/pack';
import { searchQuery } from '../../supabase/functions/sync-pricewatch/shops';

// Grams need two digits: "5G" is a phone network.
const SIZE = /\b(?:\d+(?:[.,]\d+)?\s?(?:tb|gb|ml|l|kg)|\d{2,}\s?g)\b/i;

export function amazonSearchUrl(title: string, brand: string | null): string {
  let q = searchQuery(title, brand);
  // The query keeps only the first few words, and a 256GB phone is not a
  // 512GB one. It also splits "2.2L" in two. Nappies, wipes and formula
  // already carry their size, and "3-8 kg" there is the baby's weight.
  const size = packQuery(title, brand) ? null : title.match(SIZE)?.[0].toLowerCase().replace(/\s/g, '');
  if (size) {
    q = q.replace(size.replace(/[.,]/, ' '), size);
    if (!q.replace(/\s/g, '').includes(size)) q += ` ${size}`;
  }
  return `https://www.amazon.co.za/s?k=${encodeURIComponent(q.trim() || title)}`;
}

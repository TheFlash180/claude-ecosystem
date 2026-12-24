import { describe, expect, it } from 'vitest';
import { amazonSearchUrl } from '../amazon';

const typed = (title: string, brand: string | null = null) => {
  const u = new URL(amazonSearchUrl(title, brand));
  expect(u.origin + u.pathname).toBe('https://www.amazon.co.za/s');
  return u.searchParams.get('k');
};

describe('amazonSearchUrl', () => {
  it('searches for the product, without the marketing', () => {
    expect(typed('HUAWEI FreeBuds SE 2 | 40-Hour Battery Life | Fast Charging - Ceramic White', 'Huawei'))
      .toBe('huawei freebuds se 2');
    expect(typed('LEGO® Icons Bonsai Tree 10281 Building Blocks Toy Set (878 Pieces)', 'LEGO')).toContain('10281');
  });

  it('keeps the capacity, once and in one piece', () => {
    expect(typed('Samsung Galaxy S26 Ultra 5G 256GB Parallel Import', 'Samsung')).toBe('samsung galaxy s26 ultra 5g 256gb');
    expect(typed('Samsung Galaxy S26 Ultra 5G Dual SIM Smartphone 512 GB', 'Samsung')).toMatch(/ 512gb$/);
    expect(typed('Elektra 2.2L White Ultrasonic Humidifier with Aroma Diffuser', 'Elektra')).toMatch(/^elektra 2\.2l /);
  });

  it("does not take the baby's weight for a pack size", () => {
    expect(typed('Pampers Anti-Rash Shield Taped Size 2 (3-8 kg) 94 Nappies, Lotion With Aloe', 'Pampers')).not.toContain('kg');
  });

  it('still searches when nothing is left of the title', () => {
    expect(typed('(ABC) & more')).toBeTruthy();
  });
});

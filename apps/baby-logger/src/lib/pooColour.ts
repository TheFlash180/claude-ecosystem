// What colour was it, and is that what you'd expect on this day of life?
// Pure: no React, no Supabase.
//
// Sources:
//  - NHS "How to change your baby's nappy" (What baby poo looks like): the
//    first poo, meconium, is sticky and greenish-black, in the first 48
//    hours; "after a few days the poo will change to a yellow or mustard
//    colour"; formula-fed poo is darker brown, some formulas make it dark
//    green; "If your baby's poos look pale, this can be a sign of jaundice";
//    blood in them is a reason to talk to a doctor.
//  - NHS "Jaundice in babies": ask for urgent advice if a baby over 24 hours
//    old has jaundice and "their poo is a pale creamy colour (keep a sample of
//    poo to show a midwife or doctor)".
//  - UNICEF UK breastfeeding assessment tool: Day 1-2 meconium, Day 3-4
//    "changing stools", then yellow. NHS "Is my baby getting enough milk?":
//    from the fourth day, at least 2 yellow poos a day. Poo still dark after
//    that is one of the signs the tool uses to ask whether feeding is going
//    well, so it is worth mentioning, not a verdict.
import type { NappyEvent } from '../types';
import { dayKey, daysBetween } from './eventTime';

export const NAPPY_SOURCE = {
  name: "NHS — How to change your baby's nappy (what baby poo looks like)",
  url: 'https://www.nhs.uk/conditions/baby/caring-for-a-newborn/how-to-change-your-babys-nappy/',
} as const;

export type PooColour = 'black' | 'green' | 'yellow' | 'brown' | 'pale' | 'red';

export const COLOURS: { value: PooColour; label: string; swatch: string }[] = [
  // The swatches are the one place this app shows a literal colour on
  // purpose: they *are* the colour being described. They keep their hue in
  // night mode, deliberately, and are small enough not to glow.
  { value: 'black', label: 'Black', swatch: '#2b2420' },
  { value: 'green', label: 'Green', swatch: '#5d6b2e' },
  { value: 'yellow', label: 'Yellow', swatch: '#d9a62e' },
  { value: 'brown', label: 'Brown', swatch: '#7a5230' },
  { value: 'pale', label: 'Pale / white', swatch: '#e8e0c8' },
  { value: 'red', label: 'Red / blood', swatch: '#a3322c' },
];

export function colourLabel(c: PooColour | null | undefined): string | null {
  return COLOURS.find((x) => x.value === c)?.label ?? null;
}

export function isPooColour(v: unknown): v is PooColour {
  return COLOURS.some((x) => x.value === v);
}

export interface PooNote {
  status: 'ok' | 'low' | 'info';
  colour: PooColour;
  message: string;
}

/** Day of life when meconium should have given way: NHS "from the fourth
 *  day" yellow; a day's grace on top before it is worth mentioning. */
export const STILL_DARK_FROM_DAY = 5;

/** A note on the most recent poo with a colour, if it was in the last 48
 *  hours. Older colours say nothing about today. */
export function pooNote(
  nappies: Pick<NappyEvent, 'nappy_type' | 'logged_at' | 'colour'>[],
  birthDate: string | null,
  now = Date.now(),
): PooNote | null {
  let last: Pick<NappyEvent, 'nappy_type' | 'logged_at' | 'colour'> | null = null;
  for (const n of nappies) {
    if (n.nappy_type === 'wet' || !n.colour) continue;
    if (!last || Date.parse(n.logged_at) > Date.parse(last.logged_at)) last = n;
  }
  if (!last || !last.colour) return null;
  const at = Date.parse(last.logged_at);
  if (now - at > 48 * 3600000 || at > now + 5 * 60000) return null;
  const colour = last.colour;
  const day = birthDate ? daysBetween(birthDate, dayKey(new Date(at))) + 1 : null;

  switch (colour) {
    case 'pale':
      return {
        status: 'low', colour,
        message: 'Pale, chalky or creamy poo can be a sign of jaundice. Keep the nappy and call your midwife, clinic or doctor today.',
      };
    case 'red':
      return {
        status: 'low', colour,
        message: 'Red in a nappy can be blood. Keep the nappy and talk to your doctor or clinic today.',
      };
    case 'black':
      if (day !== null && day >= STILL_DARK_FROM_DAY) {
        return {
          status: 'low', colour,
          message: `Still dark on day ${day}. Poo usually turns yellow by about day 4 as milk comes in. `
            + 'If it really is still dark (not just an old nappy), mention it to your midwife or clinic today.',
        };
      }
      return { status: 'ok', colour, message: 'Dark, sticky meconium is normal in the first days.' };
    case 'green':
      return {
        status: 'info', colour,
        message: day !== null && day <= 4
          ? 'Greenish poo is normal while meconium changes to yellow.'
          : 'Green can be normal, and some formulas make poo dark green. Watch the next few.',
      };
    case 'yellow':
      return { status: 'ok', colour, message: 'Yellow or mustard is what milk poo looks like.' };
    case 'brown':
      return { status: 'ok', colour, message: 'Brown is normal, especially with formula.' };
  }
}


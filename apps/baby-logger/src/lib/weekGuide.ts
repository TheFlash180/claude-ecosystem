// What to expect at her age, safe sleep, and when to get help. Plain content;
// the wording is deliberately hedged ("usually", "many babies") because every
// baby differs, and every concern ends in "your midwife or clinic", never a
// conclusion. Sources are the ones in guidance.ts (SOURCES).

export interface WeekGuide {
  title: string;
  points: string[];
}

const BANDS: { upTo: number; guide: WeekGuide }[] = [
  {
    upTo: 3,
    guide: {
      title: 'The first days',
      points: [
        'Little and often: from day 2, at least 8–12 feeds in 24 hours is normal. Feed when she shows early hunger cues (stirring, rooting, hands to her mouth) rather than waiting for crying.',
        'Her first poos are black and sticky (meconium). They turn greener, then soft and yellow by about day 4 or 5.',
        'Losing some weight in the first 3–4 days is normal.',
        'Jaundice (yellow skin or whites of the eyes) is most noticeable around day 3. Check her in daylight. If you think she is yellow, tell your midwife or clinic the same day; in the first 24 hours of life it is urgent.',
      ],
    },
  },
  {
    upTo: 7,
    guide: {
      title: 'The end of week one',
      points: [
        'From about day 5–6, expect at least 6 heavy wet nappies and at least 2 soft yellow poos every 24 hours.',
        'Keep the cord stump clean and dry. It usually falls off by itself within about two weeks. See the clinic if it smells, oozes, or the skin around it turns red.',
        'Your clinic will want to see you both in the first week and again at 6 weeks. Take her Road to Health booklet to every visit.',
        'Sleep is short and round the clock at this age. Day and night will sort themselves out over the coming weeks.',
      ],
    },
  },
  {
    upTo: 14,
    guide: {
      title: 'Week two',
      points: [
        'Most babies are back to their birth weight by 2–3 weeks.',
        'Jaundice usually fades by about 2 weeks. If she is still yellow, or her poo is pale or chalky, or her pee is dark yellow, see the clinic.',
        'Evening cluster feeding (several feeds close together) is common and normal.',
      ],
    },
  },
  {
    upTo: 28,
    guide: {
      title: 'Weeks three and four',
      points: [
        'Growth spurts: some days she may want to feed far more than usual. Feeding as often as she wants is what builds the milk supply.',
        'All babies cry, and crying often increases over these weeks. If her cry sounds different (high-pitched, weak) or she is not her usual self, get her checked.',
        'Keep up safe sleep every time: on her back, in her own cot, in your room.',
      ],
    },
  },
  {
    upTo: 42,
    guide: {
      title: 'Weeks five and six',
      points: [
        'Many babies give their first real smile around 6 weeks.',
        'Crying often peaks around 6–8 weeks, then eases. It is fine to put her down safely in her cot and take a few minutes if you need them.',
        'Her 6-week clinic visit includes a check-up and her first round of routine vaccines. Take the Road to Health booklet.',
      ],
    },
  },
  {
    upTo: 84,
    guide: {
      title: 'Weeks seven to twelve',
      points: [
        'She will be awake and alert for longer. Short spells of tummy time while she is awake and watched help her neck and shoulders.',
        'Her next vaccines are due at 10 and 14 weeks. The clinic records them in the Road to Health booklet.',
        'Feeds often space out a little, though growth spurts still bring hungry days.',
      ],
    },
  },
];

const LATER: WeekGuide = {
  title: 'From three months',
  points: [
    'Keep the Road to Health booklet up to date at every clinic visit.',
    'Safe sleep still applies: on her back, in her own cot, in your room for at least the first 6 months.',
  ],
};

export function weekGuide(day: number): WeekGuide {
  return BANDS.find((b) => day <= b.upTo)?.guide ?? LATER;
}

/** NHS safe-sleep advice, shortened. */
export const SAFE_SLEEP: string[] = [
  'Always on her back to sleep, feet at the foot of the cot.',
  'In her own cot or crib, in the same room as you, for every sleep for at least the first 6 months.',
  'A firm, flat mattress with nothing in the cot that could cover her face or head.',
  'Never sleep with her on a sofa or in an armchair.',
  'Keep the room at about 16–20°C, and keep her away from smoke.',
];

export interface RedFlags {
  emergency: string[];
  sameDay: string[];
}

/** NHS fever-in-children and jaundice-in-babies pages, for a baby under 3
 *  months. South African numbers: 10177 is the national ambulance line, 112
 *  the emergency number from any cell phone. */
export const RED_FLAGS: RedFlags = {
  emergency: [
    'Difficulty breathing: grunting, the tummy sucking in under the ribs, or very fast breathing',
    'Blue, grey or very pale skin, lips or tongue, or blotchy skin',
    'Very drowsy, floppy or hard to wake',
    'A fit (seizure)',
    'A rash that does not fade when you press a glass against it',
    'Not feeding at all, or not responding to you as she normally does',
    'Yellow skin (jaundice) in the first 24 hours of life',
  ],
  sameDay: [
    'A temperature of 38°C or higher (under 3 months, always get her seen promptly)',
    'Fewer wet nappies, or nappies that are not very wet',
    'Not wanting to feed, or not her usual self',
    'Jaundice that is new, getting worse, or still there after 2 weeks',
    'Pale, chalky poo or dark yellow pee',
  ],
};

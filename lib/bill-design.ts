const everyday = {
  classic: 'Classic',
  flowers: 'Wildflowers',
  paws: 'Paw prints',
  citrus: 'Citrus slices',
  koi: 'Koi pond',
  postage: 'Postage stamps',
  'night-sky': 'Night sky',
  gingham: 'Picnic gingham',
  coffee: 'Coffee break',
  waves: 'Ocean waves',
  cranes: 'Paper cranes',
  berries: 'Strawberry patch',
  vinyl: 'Vinyl records',
} as const;

const christmas = {
  'christmas-trees': 'Christmas trees',
  'christmas-snow': 'First snow',
  'christmas-gingerbread': 'Gingerbread',
  'christmas-cardinals': 'Cardinals & firs',
  'christmas-village': 'Snow village',
  'christmas-knit': 'Winter knit',
} as const;

const newYear = {
  'new-year-fireworks': 'Fireworks',
  'new-year-midnight': 'Midnight bells',
  'new-year-toast': 'Golden toast',
} as const;

const lunarNewYear = {
  'lunar-lanterns': 'Red lanterns',
  'lunar-blossoms': 'Peach blossoms',
  'lunar-envelopes': 'Lucky envelopes',
} as const;

export const billDesigns = { ...everyday, ...christmas, ...newYear, ...lunarNewYear };
export const billCollections = {
  Christmas: christmas,
  'New Year · January 1': newYear,
  'Lunar New Year': lunarNewYear,
  Everyday: everyday,
};

export type BillDesign = keyof typeof billDesigns;

export const paperControls = {
  ink: { label: 'Ink strength', min: 0, max: 165 },
  size: { label: 'Pattern size', min: 65, max: 155 },
};
export const paperStep = 5;
export type PaperSettings = Record<keyof typeof paperControls, number>;
export const defaultPaperSettings: PaperSettings = { ink: 100, size: 100 };

export function paperStyle({ ink, size } = defaultPaperSettings) {
  return { '--paper-ink': ink / 100, '--paper-scale': size / 100 } as import('react').CSSProperties;
}

// Store adjustments alongside the design in share_links.paper. Default settings
// keep the original bare design key, including for already-published receipts.
export function encodeBillPaper(paper: BillDesign, { ink, size } = defaultPaperSettings) {
  return ink === 100 && size === 100 ? paper : `${paper}:${ink}:${size}`;
}

export function decodeBillPaper(value: unknown): { paper: BillDesign; paperSettings: PaperSettings } {
  const [key, ink, size, extra] = typeof value === 'string' ? value.split(':') : [];
  if (!Object.hasOwn(billDesigns, key)) return { paper: 'classic', paperSettings: defaultPaperSettings };
  const paper = key as BillDesign;
  const valid = (text: string, { min, max }: { min: number; max: number }) =>
    /^\d{1,3}$/.test(text) && +text >= min && +text <= max && +text % paperStep === 0;
  if (extra !== undefined || !valid(ink, paperControls.ink) || !valid(size, paperControls.size)) {
    return { paper, paperSettings: defaultPaperSettings };
  }
  return { paper, paperSettings: { ink: +ink, size: +size } };
}

export const guestCopy = {
  heading: (name: string) => `Our tab, ${name}`,
  coveredByMe: 'What I paid',
  coveredByYou: 'What you paid',
  balance: (net: number) => net > 0 ? 'to me' : net < 0 ? 'to you' : 'settled',
};

export const demoSharingNote = 'Demo bills open on tally-demo-one.vercel.app, the same site as the rest of the demo. Bills shared from the personal app open on a separate site. Recipients can view only the shared bill. The link gives them no access to the personal app or its other financial data.';

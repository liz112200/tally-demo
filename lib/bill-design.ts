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

export function readBillDesign(value: unknown): BillDesign {
  return typeof value === 'string' && Object.hasOwn(billDesigns, value)
    ? value as BillDesign
    : 'classic';
}

export const guestCopy = {
  heading: (name: string) => `Our tab, ${name}`,
  coveredByMe: 'What I paid',
  coveredByYou: 'What you paid',
  balance: (net: number) => net > 0 ? 'to me' : net < 0 ? 'to you' : 'settled',
};

export const demoSharingNote = 'Demo bills open on tally-demo-one.vercel.app, the same site as the rest of the demo. Bills shared from the personal app open on a separate site. Recipients can view only the shared bill. The link gives them no access to the personal app or its other financial data.';

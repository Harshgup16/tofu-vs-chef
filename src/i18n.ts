export interface ChefCopy {
  name: string;
  level: string;
  who: string;
  lead: string;
  first: string;
  words: string[];
  parts: string[];
}

export interface Strings {
  title: string;
  prep: string;
  start: string;
  again: string;
  home: string;
  share: string;
  copied: string;
  toGo: string;
  hintTouch: string;
  hintKey: string;
  resume: string;
  records: string;
  practiceTitle: string;
  hitsTitle: string;
  hitsSub: string;
  recentTitle: string;
  copyText: string;
  copiedShort: string;
  clearLog: string;
  confirmClear: string;
  noRuns: string;
  soupLine: string;
  unscathed: string;
  tofuLeft: string;
  bestNew: (prev: string) => string;
  bestFirst: string;
  bestShow: (val: string) => string;
  practiceRun: string;
  shortBy: (cm: number) => string;
  netWarn: string;
  logHeader: (name: string) => string;
  colZone: string;
  colLines: string;
  colHurt: string;
  bookFine: string;
  chefs: ChefCopy[];
}

export const S: Strings = {
  title: 'Tofu vs Chef',
  prep: 'Prepping',
  start: 'Start',
  again: 'Play again',
  home: 'Title',
  share: 'Copy Result',
  copied: 'Copied!',
  toGo: 'To go',
  hintTouch: 'Slide left and right',
  hintKey: 'Move with ← → or drag',
  resume: 'Tap to resume',
  records: 'Records',
  practiceTitle: 'Practice from a section',
  hitsTitle: 'Hits taken',
  hitsSub: 'median of last 10 runs',
  recentTitle: 'Recent runs',
  copyText: 'Copy as text',
  copiedShort: 'Copied',
  clearLog: 'Clear log',
  confirmClear: 'Tap again to clear',
  noRuns: 'No runs yet.',
  soupLine: "You're cubed\nand ready to serve.",
  unscathed: 'Made it without a scratch',
  tofuLeft: 'Tofu intact',
  bestNew: (p) => `New best (prev ${p})`,
  bestFirst: 'First record',
  bestShow: (v) => `Best: ${v}`,
  practiceRun: 'Practice run',
  shortBy: (cm) => `${cm} cm short of the finish`,
  netWarn: 'Watch the cross-cut!',
  logHeader: (n) => `${n} — Records & Practice`,
  colZone: 'Section',
  colLines: 'Lines hit',
  colHurt: 'Hit / Total',
  bookFine: 'Stored locally in this browser only. Practice runs do not count toward your best record.',
  chefs: [
    {
      name: 'Head Chef',
      level: 'Normal',
      who: 'Head Chef',
      lead: 'Sprint the cutting board.<br>Keep as much tofu intact as you can.',
      first: 'Dodge the light lines and charge ahead',
      words: ['', 'Picking up speed', 'Second blade drawn', 'Blind cuts — track the blade', 'Full tempo now', 'Final kitchen rush'],
      parts: ['', 'Faster cuts', 'Twin blades & grid', 'Blind cuts', 'High speed', 'Kitchen finale'],
    },
    {
      name: 'Iaido',
      level: 'Hard',
      who: 'Iaido Master',
      lead: 'Blades lock in mid-air.<br>Step clear before the strike snaps.',
      first: 'Wait for the lock — then move',
      words: ['', 'Twin lines', 'Early snaps ahead', 'Lines fade — remember them', 'Faster draws', 'Steel cage'],
      parts: ['', 'Twin lines', 'Early snaps', 'Fading lines', 'Quick draw', 'Steel cage'],
    },
    {
      name: 'Triple',
      level: 'Very hard',
      who: 'Triple Blade',
      lead: 'Three arcs per swing.<br>Thread the gap between them.',
      first: 'Slip right between the three arcs',
      words: ['', 'Picking up the pace', 'Shifting angles', 'Tracking cuts', 'Relentless speed', 'Waltz of blades'],
      parts: ['', 'Fast triple', 'Shifting angles', 'Tracking cuts', 'Relentless trio', 'Blade waltz'],
    },
  ],
};

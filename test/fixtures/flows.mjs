// Invented data in the shape that flowItems() (scripts/seed-lib.mjs) reads: window.BRIEFING.flows of the briefing's
// Flow improvement tab, and the ranked list. The real tab is in the private EnglishBright repository.
// Deterministic (no clock, no random numbers). Every name, number, address and token here is fake.
//
// What the data holds, so that each assertion of the test has something to catch:
//   - the three impact levels, mixed in the source order and in the rank order;
//   - ranks that are not in order in the source;
//   - the same title in several features, and as an improvement and a bug of one feature (ext must keep them apart);
//   - a "ranked" section that repeats every improvement (flowItems() must skip it, or ext values repeat);
//   - fake personal data and fake tokens, one kind per text, in every field that goes into a context.

const FEATURES = 27;
const IMPROVEMENTS = 12; // per feature: 324 in total
const BUGS = 3; // per group: 27 features + 1 group without a feature = 84 in total
const TOTAL = FEATURES * IMPROVEMENTS;
const RANK_STEP = 137; // no common factor with TOTAL, so every rank occurs once

const IMPACTS = ['low', 'high', 'medium'];
const EFFORTS = ['small', 'medium', 'large'];

// One per rule of scrub(). The tokens are built from parts, so that no secret scanner takes them for real ones.
const FAKE = [
  '+6281200000000',
  '0812-0000-0000',
  'fake.person@example.invalid',
  ['eyJ' + 'FAKE'.repeat(4), 'FAKE'.repeat(4), 'FAKE'.repeat(4)].join('.'),
  'phc_' + 'FAKE'.repeat(6),
  'deadbeef'.repeat(4),
];
const fake = (n) => FAKE[n % FAKE.length];

const pad = (n) => String(n).padStart(2, '0');

/** The flows tab and its ranked list: {flows, ranks}, the two arguments of flowItems(). */
export function flowsFixture() {
  const features = [];
  const ranked = [];
  const ranks = new Map();
  const bugBlocks = [];
  let n = 0;

  for (let f = 1; f <= FEATURES; f++) {
    const id = `sample-feature-${pad(f)}`;
    const title = `Sample feature ${pad(f)}`;
    const blocks = [{ p: `Invented introduction of ${title}.` }];
    for (let k = 1; k <= IMPROVEMENTS; k++, n++) {
      const name = `Make sample step ${pad(k)} shorter`; // the same titles in every feature
      const heading = `${name} — impact ${IMPACTS[n % 3]} · effort ${EFFORTS[(n + f) % 3]}`;
      const rank = ((n * RANK_STEP + 50) % TOTAL) + 1;
      blocks.push(
        { h: `${k}. ${heading}` },
        {
          ul: [
            `**Problem.** The sample screen shows ${fake(n)} to the wrong role.`,
            `**Evidence.** The sample log has the text ${fake(n + 1)} in line ${k}.`,
            `**Suggestion.** Remove ${fake(n + 2)} from the sample screen.`,
            `**Users affected.** The sample role that wrote ${fake(n + 3)}.`,
            `**Also seen in.** The sample page of ${fake(n + 4)}.`,
          ],
        },
      );
      ranks.set(`${id}|${name}`, { rank, sentence: `Make **sample step ${pad(k)}** of ${title} shorter for ${fake(n + 5)}.` });
      ranked.push({ rank, heading });
    }
    features.push({ id, title, blocks });
    bugBlocks.push({ h: title }, { ul: bugLines(f) });
  }
  bugBlocks.push({ h: 'Sample group without a feature' }, { ul: bugLines(0) });
  ranked.sort((a, b) => a.rank - b.rank);

  return {
    flows: {
      sections: [
        { id: 'ranked', title: 'Ranked list', blocks: ranked.flatMap((r) => [{ h: `${r.rank}. ${r.heading}` }, { ul: ['**Problem.** See the feature.'] }]) },
        ...features,
        { id: 'bugs', title: 'Bugs', blocks: [{ p: 'Invented introduction of the bugs.' }, ...bugBlocks] },
      ],
    },
    ranks,
  };
}

/** The bugs of one group. The first one has the title of an improvement of the same feature. */
function bugLines(group) {
  return Array.from({ length: BUGS }, (_, b) => {
    const title = b === 0 ? 'Make sample step 01 shorter' : `Sample button ${b} does nothing`;
    const n = group * BUGS + b;
    return `**${title}.** The sample answer holds ${fake(n)}. Where: sample/file-${pad(group)}.ts, near ${fake(n + 1)}`;
  });
}

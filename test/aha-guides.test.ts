// Slice 4: the research reports and the guides (R17).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const docs = join(dirname(fileURLToPath(import.meta.url)), '../docs');
const TOPICS = ['01-research', '02-communicate', '03-manage-a-project', '04-work-in-a-team', '05-lead', '06-code', '07-code-architecture', '08-clean-code', '09-design', '10-manage', '11-prototype'];

describe('the guides', () => {
  it('R17: each topic has one report and one guide of 200 lines at most that links its report', () => {
    for (const dir of ['guides', 'research']) expect(readdirSync(join(docs, dir)).sort()).toEqual(TOPICS.map((t) => `${t}.md`));
    for (const t of TOPICS) {
      const guide = readFileSync(join(docs, 'guides', `${t}.md`), 'utf8');
      const report = readFileSync(join(docs, 'research', `${t}.md`), 'utf8');
      expect(guide.trimEnd().split('\n').length, t).toBeLessThanOrEqual(200);
      expect(guide, t).toContain(`(../research/${t}.md)`);
      expect(new Set(report.match(/https:\/\/[^\s)]+/g)).size, t).toBeGreaterThanOrEqual(3);
      for (const [dir, text] of [['guides', guide], ['research', report]] as const) {
        for (const [, link] of text.matchAll(/\]\((?!https:)([^)#]+)\)/g)) expect(existsSync(join(docs, dir, link!)), `${dir}/${t}: ${link}`).toBe(true);
      }
    }
  });
});

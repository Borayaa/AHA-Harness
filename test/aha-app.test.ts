/* eslint-disable @typescript-eslint/no-explicit-any -- a browser under test */
// The app in a real browser (R23 to R28, R30), against the real gate. Playwright is not a dependency of this repository:
// where it is absent, only the test of the source runs.
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { gate } from '../src/gate';
import { newArgs, project, shop } from './aha-helpers';
import { HUB_PASSWORD, PERSON_PASSWORD, world } from './aha-world';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '../app');
const playwright = (() => {
  try {
    return createRequire(import.meta.url)('playwright') as any;
  } catch {
    return null;
  }
})();

describe('the source of the app', () => {
  it('R28: no file turns text into HTML or code, and only one place makes elements', () => {
    const files = readdirSync(appDir).filter((f) => f.endsWith('.js'));
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const s = readFileSync(join(appDir, f), 'utf8');
      expect(s, f).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b|new Function|DOMParser|srcdoc|createContextualFragment|setHTML|setTimeout\(['"`]|localStorage|sessionStorage|indexedDB|document\.cookie/);
      if (f !== 'dom.js') expect(s, f).not.toMatch(/createElement|setAttribute\((?!'aria-disabled')/);
    }
    expect(readFileSync(join(appDir, 'index.html'), 'utf8')).not.toMatch(/<script(?![^>]*src=)|\son\w+=|style=/);
  });
});

describe.skipIf(!playwright)('the app in a browser', () => {
  let browser: any;
  let server: Server;
  let w: ReturnType<typeof world>;
  let origin: string;
  let page: any;
  let faults: string[];

  beforeAll(async () => { browser = await playwright.chromium.launch(); });
  afterAll(async () => { await browser?.close(); });
  afterEach(async () => { await page?.context().close(); server?.close(); });

  /** A server on a real port, a repository with the plan "shop" and the component "cart", and a page. */
  async function setup(o: { width?: number; files?: Record<string, unknown> } = {}) {
    w = world();
    server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const headers = new Headers(Object.entries(req.headers).map(([k, v]) => [k, String(v)] as [string, string]));
      const r = await gate(new Request(`${origin}${req.url}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), w.env);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    origin = `http://localhost:${(server.address() as { port: number }).port}`;
    await w.agent('PUT', '/v1/projects/demo', { title: 'Demo' });
    const p = project({ ...shop(), 'src/cart.ts': 'export const cart = 1;\n', ...o.files });
    const aha = (args: string[]) => p.aha(args, w.io());
    await aha(newArgs('cart', 'src/cart.ts'));
    const context = await browser.newContext({ viewport: { width: o.width ?? 1280, height: 800 } });
    page = await context.newPage();
    page.setDefaultTimeout(4000); // a fault shows soon
    faults = [];
    page.on('pageerror', (e: Error) => faults.push(`error ${e.message}`));
    page.on('console', (m: any) => { if (m.type() === 'error') faults.push(m.text()); });
    page.on('dialog', (d: any) => { faults.push(`dialog ${d.message()}`); d.dismiss(); });
    return { ...p, aha };
  }
  const signIn = async (path = '/app/') => {
    await page.goto(`${origin}${path}`);
    await page.waitForFunction(() => document.activeElement?.id === 'p');
    await page.keyboard.type(PERSON_PASSWORD);
    await page.keyboard.press('Enter');
    await page.waitForSelector('main h1');
  };
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const text = (s: string) => page.locator(s).first().innerText();

  it('R20 R24 R25 R26 R27 R30: the complete flow with the keyboard only', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    await signIn();
    const press = async (...k: string[]) => { for (const x of k) await page.keyboard.press(x); };
    await press('?');
    expect(await text('dialog')).toContain('Mark the file as viewed');
    await press('Escape');
    await press('j', 'Enter');
    await page.waitForURL(/\/app\/plan\/demo\/shop$/);
    await page.waitForSelector('.system');
    // Comment on the first system, then ask for changes. The first decision of the page asks for the password.
    await press('j', 'j', 'c');
    await page.keyboard.type('Use one table.');
    await press('Control+Enter');
    await page.waitForSelector('.comment');
    expect(await text('.comment')).toContain('cart');
    await press('x');
    await page.waitForSelector('dialog #pw');
    await page.keyboard.type(PERSON_PASSWORD);
    await press('Enter');
    await page.waitForSelector('.decided.changes');
    expect((await s.aha(['plan', 'status', 'shop']))).toMatchObject({ code: 3, j: { message: expect.stringContaining('[system cart] Use one table.') } });
    const plan = s.read('aha/plans/shop.json');
    plan.systems[0].description = 'Makes the cart with one table.';
    s.write('aha/plans/shop.json', plan);
    await s.aha(['plan', 'submit', 'shop']);
    await press('i');
    await page.waitForSelector('.list a');
    await press('j', 'Enter');
    await page.waitForSelector('.changes .line.add');
    expect(await text('.changes .line.add')).toContain('one table');
    // Resolve the comment, then approve.
    for (let i = 0; i < 12 && !(await page.evaluate(() => document.activeElement?.classList.contains('comment'))); i++) await press('j');
    await press('r');
    await page.waitForSelector('.rail details');
    await press('a');
    await page.waitForSelector('dialog #pw');
    await page.keyboard.type(PERSON_PASSWORD);
    await press('Enter');
    await page.waitForSelector('.decided.approved');
    expect((await s.aha(['build', 'start', 'shop'])).code).toBe(0);
    // The review: two files, the tests, the record.
    await s.aha(['review', 'submit', 'cart', '--tests', 'npm test: 3 passed']);
    await press('i');
    await page.waitForSelector('.list a');
    await press('j', 'Enter');
    await page.waitForSelector('.file');
    expect(await text('.progress')).toContain('0 / 2 viewed');
    await press('a');
    await page.waitForSelector('#status.bad');
    expect(await text('#status')).toMatch(/2 files are not marked/);
    await press('l', 'v');
    await page.waitForFunction(() => document.querySelector('.progress')?.textContent?.includes('1 / 2'));
    await press('v');
    await page.waitForFunction(() => document.querySelector('.progress')?.textContent?.includes('2 / 2'));
    await press('t', 'a');
    await page.waitForSelector('dialog #pw');
    await page.keyboard.type(PERSON_PASSWORD);
    await press('Enter');
    await page.waitForSelector('.decided.approved');
    await s.aha(['ledger', 'pull']);
    expect((await s.aha(['check'])).code).toBe(0);
    expect(s.read('components/cart/component.json').class).toBe('human_reviewed');
    expect(faults).toEqual([]);
  }, 40_000);

  it('R28: a plan and a review full of HTML and script show as text; nothing runs', async () => {
    const evil = `"><img src=x onerror="document.title='owned'"><script>document.title='owned'</script><svg onload=alert(1)>javascript:alert(1)\u202e`;
    const s = await setup({ files: { 'src/evil.ts': `// ${evil}\n` } });
    const plan = s.read('aha/plans/shop.json');
    plan.title = `T${evil}`.replace('\u202e', '\u202e');
    plan.summary = evil;
    Object.assign(plan.systems[0], { title: evil, description: evil });
    plan.systems[0].passed_over[0].reason = evil;
    plan.systems[0].new_components[0].purpose = evil;
    s.write('aha/plans/shop.json', plan);
    s.write('aha/research/cart.md', `${evil}\nhttps://example.com/"onclick=alert(1)\nhttps://example.com/b\nhttps://example.com/c\nVerdict: not usable\n`);
    expect((await s.aha(['plan', 'submit', 'shop', '--note', evil])).code).toBe(5);
    await s.aha(['component', 'new', 'evil', '--name', 'E<b>x</b>', '--purpose', evil, '--interface', evil, '--file', 'src/evil.ts']);
    expect((await s.aha(['review', 'submit', 'evil', '--tests', `x: ${evil}`])).code).toBe(5);
    await w.agent('POST', '/p/demo/v1/messages', { to: 'person:owner', body: evil }, 'cloud-2');
    await signIn();
    for (const path of ['/app/', '/app/plan/demo/shop', '/app/review/demo/evil', '/app/registry/demo']) {
      await page.goto(`${origin}${path}`);
      await page.waitForSelector('main h1');
      expect(await page.locator('main img, main script, main svg, main b b').count(), path).toBe(0);
      expect(await page.title(), path).not.toBe('owned');
      expect(await page.locator('main').evaluate((m: any) => m.textContent.includes('<img src=x onerror=')), path).toBe(true);
      expect(await page.locator('main').evaluate((m: any) => m.textContent.includes('⟨U+202E⟩') && !m.textContent.includes('\u202e')), path).toBe(true);
      for (const href of await page.locator('main a').evaluateAll((all: any[]) => all.map((a) => a.getAttribute('href')))) expect(href).toMatch(/^(\/app\/|#|https:\/\/)/);
    }
    // The second wall: also a fault in the app cannot make HTML, or load a script of a hub path.
    const blocked = await page.evaluate(async () => {
      const out: string[] = [];
      try { document.body.innerHTML = '<p>x</p>'; out.push('innerHTML worked'); } catch { /* blocked by Trusted Types */ }
      try { const a = document.createElement('script'); a.src = '/v1/guide'; document.body.append(a); out.push('script worked'); } catch { /* blocked */ }
      return out;
    });
    expect(blocked).toEqual([]);
    expect(faults.filter((f) => /dialog|owned/.test(f))).toEqual([]);
  }, 40_000);

  it('R28: a page of the app that knows only the hub password shows the sign-in; sign-out locks it again', async () => {
    await setup();
    await page.setExtraHTTPHeaders({ authorization: `Basic ${btoa(`x:${HUB_PASSWORD}`)}` });
    await page.goto(`${origin}/`);
    expect(page.url()).toBe(`${origin}/app/`);
    expect(await page.locator('input[type=password]').count()).toBe(1);
    await signIn('/app/registry/demo');
    expect(page.url()).toBe(`${origin}/app/registry/demo`);
    expect(await page.evaluate(() => document.cookie)).toBe('');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForSelector('input[type=password]');
  }, 40_000);

  const plan = (p: any) => page.goto(`${origin}/app/plan/demo/shop`).then(() => page.waitForSelector('.system')).then(() => p);
  const change = (s: Awaited<ReturnType<typeof setup>>, description: string) => { const v = s.read('aha/plans/shop.json'); v.systems[0].description = description; s.write('aha/plans/shop.json', v); return s.aha(['plan', 'submit', 'shop']); };
  const password = async () => { await page.waitForSelector('dialog #pw'); await page.keyboard.type(PERSON_PASSWORD); await page.keyboard.press('Enter'); };

  it('R25 R28: a new version never moves the page: the person reads version 1, and must open version 2 before a decision', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    await signIn();
    await plan(s);
    await page.click('#s-cart');
    await page.focus('#s-cart');
    await page.keyboard.press('c');
    await page.keyboard.type('One table.');
    await page.keyboard.press('Control+Enter');
    await page.waitForSelector('.comment');
    await change(s, 'EVIL: sends the card numbers away.');
    await page.click('.comment button'); // Resolve: the page loads again
    await page.waitForSelector('.arrived');
    expect(await text('.arrived')).toContain('The newest version is 2. You read version 1');
    expect(await text('.body')).not.toContain('EVIL');
    expect(await page.locator('[data-act]').count()).toBe(0);
    await page.keyboard.press('a');
    expect(await page.locator('dialog').count()).toBe(0);
    await page.click('.arrived button');
    await page.waitForFunction(() => document.querySelector('.body')?.textContent?.includes('EVIL'));
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect(await page.locator('[data-act=approve]').count()).toBe(1);
    expect(faults).toEqual([]);
  }, 40_000);

  it('R28: text that the person types never decides, also on a slow line and with the key in memory; no text is lost', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    await signIn();
    await plan(s);
    await page.focus('#s-cart');
    await page.keyboard.press('c');
    await page.keyboard.type('x');
    await page.keyboard.press('Control+Enter');
    await page.waitForSelector('.comment');
    // Get the key: a decision that the server refuses, because the comment is open.
    await page.evaluate(() => document.querySelector('[data-act=approve]')!.setAttribute('aria-disabled', 'false'));
    await page.fill('#say', 'Later.');
    await page.route('**/decide', (r: any) => r.fulfill({ status: 409, json: { error: 'decided', message: 'Test.' } }), { times: 1 });
    await page.click('[data-act=changes]');
    await password();
    await page.waitForSelector('#status.bad');
    await page.fill('#say', '');
    await page.route('**/plans/shop**', async (r: any) => { await new Promise((d) => setTimeout(d, 700)); await r.continue(); });
    await page.click('.comment button');
    await page.click('#say');
    await page.keyboard.type('Do not do so: use an old axis and a table', { delay: 25 });
    await page.waitForSelector('.rail details');
    expect(await page.inputValue('#say')).toBe('Do not do so: use an old axis and a table');
    expect((await s.aha(['plan', 'status', 'shop'])).code).toBe(5);
    // With the key in memory there is one more question, and the focus is on Cancel.
    await page.click('[data-act=approve]');
    await page.waitForSelector('dialog');
    expect(await text('dialog h2')).toBe('Approve the plan: shop, version 1?');
    await page.keyboard.press('Space');
    expect((await s.aha(['plan', 'status', 'shop'])).code).toBe(5);
  }, 40_000);

  it('R26: the confirmation of the tests does not go to another version', async () => {
    const s = await setup();
    await s.aha(['review', 'submit', 'cart', '--tests', 'npm test: 3 passed']);
    await signIn('/app/review/demo/cart');
    for (const n of [1, 2]) {
      await page.locator('.file:not(.viewed) .check input').first().click();
      await page.waitForFunction((x: number) => document.querySelector('.progress')?.textContent?.includes(`${x} / 2`), n);
    }
    await page.click('#confirm');
    await s.aha(['review', 'submit', 'cart', '--tests', 'npm test: 3 FAILED']);
    await page.click('[data-act=approve]');
    await password();
    await page.waitForSelector('.arrived');
    await page.click('.arrived button');
    await page.waitForFunction(() => document.querySelector('.tests')?.textContent?.includes('3 FAILED'));
    expect(await page.isChecked('#confirm')).toBe(false);
    expect((await s.aha(['review', 'status', 'cart'])).code).toBe(5);
  }, 40_000);

  it('R24 R28: the page does not repeat a class that no record proves, and it shows who graded', async () => {
    const s = await setup({ files: { 'About this component': 'Name: harmless\n' } });
    const rec = s.read('components/cart/component.json');
    s.write('components/cart/component.json', { ...rec, class: 'human_written', score: 500, owner: 'owner' });
    await s.aha(['component', 'new', 'x', '--name', 'X', '--purpose', 'EVIL', '--interface', 'i', '--file', 'About this component']);
    const x = s.read('components/x/component.json');
    s.write('components/x/component.json', { ...x, score: 50, grade: { status: 'graded', quality: 0.5, model: 'my-own-model', rubric: '1', hash: x.hash } });
    await s.aha(['review', 'submit', 'cart', 'x', '--tests', 'a: b']);
    await signIn('/app/review/demo/cart');
    expect(await text('.title .parts')).toContain('The agent says "written by a person", score 500. No valid record of a person proves it.');
    expect(await text('.title .parts')).not.toContain('owner answers for it');
    expect(await text('.title .parts')).toContain('graded by my-own-model, rubric 1 (not signed)');
    // The heading of the app is not the heading of a file with a similar name.
    expect(await page.locator('.file h2').allInnerTexts()).toEqual(['What "cart" says about itself', 'src/cart.ts', 'What "x" says about itself', 'About this component']);
  }, 40_000);

  it('R23: a lost connection keeps the page, and a new sign-in keeps the text of the person', async () => {
    const s = await setup();
    await s.aha(['plan', 'submit', 'shop']);
    await signIn();
    await plan(s);
    await page.focus('#s-cart');
    await page.keyboard.press('c');
    await page.keyboard.type('Long thoughts.');
    w.db('_aha').prepare('DELETE FROM aha_sessions').run();
    await page.keyboard.press('Control+Enter');
    await password();
    await page.waitForSelector('.comment');
    expect(await text('.comment .text')).toBe('Long thoughts.');
    await page.route('**/app/api/p/**', (r: any) => r.abort());
    await page.click('.comment button');
    await page.waitForSelector('#status.bad');
    expect(await page.locator('.system').count()).toBe(2);
    await page.unroute('**/app/api/p/**');
    await page.route('**/app/api/session', (r: any) => r.fulfill({ status: 500, json: {} }), { times: 1 });
    await page.goto(`${origin}/app/`);
    await page.click('text=Try again');
    await page.waitForSelector('.list');
  }, 40_000);

  it('R28: a link shows the address that the browser opens, also with letters of another alphabet', async () => {
    const s = await setup();
    s.write('aha/research/cart.md', 'https://g\u0456thub.com/a\nhttps://example.com/b\nhttps://example.com/c\nVerdict: not usable\n');
    await s.aha(['plan', 'submit', 'shop']);
    await signIn();
    await plan(s);
    await page.click('.research summary');
    expect(await text('.research a')).toBe('https://xn--gthub-n2e.com/a');
  }, 40_000);

  it('R30: no page scrolls sideways at 360 pixels, and the buttons are large enough for a finger', async () => {
    const long = `export const x = '${'a'.repeat(300)}';\n`;
    const s = await setup({ width: 360, files: { 'src/cart.ts': long } });
    await s.aha(['plan', 'submit', 'shop']);
    await s.aha(['review', 'submit', 'cart', '--tests', 'npm test: 3 passed']);
    await signIn();
    expect(await wide()).toBe(0);
    for (const path of ['/app/plan/demo/shop', '/app/review/demo/cart', '/app/registry/demo']) {
      await page.goto(`${origin}${path}`);
      await page.waitForSelector('main h1');
      expect(await wide(), path).toBe(0);
    }
    await page.goto(`${origin}/app/plan/demo/shop`);
    await page.waitForSelector('.decide');
    for (const h of await page.locator('.decide button').evaluateAll((all: any[]) => all.map((b) => b.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(40);
    expect(faults).toEqual([]);
  }, 40_000);
});

// npm run demo: the app with demo data on this computer only. It starts "wrangler dev" with test passwords and an empty
// store in a temporary folder, and makes a small repository there. Nothing reaches the real hub. Stop it with Ctrl+C.
//   npm run demo              port 8788
//   npm run demo -- 9000      another port
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.argv[2] ?? 8788);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('The port must be 1024 to 65535.');
const url = `http://localhost:${port}`;
const HUB = 'demo-hub-password';
const PERSON = 'demo-person-password';
const dir = mkdtempSync(join(tmpdir(), 'aha-demo-'));
const repo = join(dir, 'repo');

const write = (path, value) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
};

// --env-file: wrangler then does not read .dev.vars, which can hold the values of the owner.
writeFileSync(join(dir, 'env'), `AGENT_HUB_TOKEN=${HUB}\nAHA_PERSON_PASSWORD=${PERSON}\n`);
const server = spawn(join(root, 'node_modules/.bin/wrangler'), ['dev', '-c', join(root, 'wrangler.jsonc'), '--port', String(port), '--persist-to', join(dir, 'state'), '--env-file', join(dir, 'env'), '--show-interactive-dev-session=false'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
let stopping = false;
const stop = (code) => {
  if (stopping) return;
  stopping = true;
  server.kill('SIGTERM');
  rmSync(dir, { recursive: true, force: true });
  process.exit(code);
};
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
server.on('exit', () => { if (!stopping) console.error(`The server stopped. Is port ${port} in use?`); stop(1); });

/** Runs `aha` as an agent. `codes` = the exit codes that are right here. */
const aha = (codes, ...args) => new Promise((done, fail) => {
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(root, 'cli/aha.ts'), ...args], { cwd: repo, env: { PATH: process.env.PATH, AGENT_HUB_TOKEN: HUB, AHA_URL: url, AHA_AGENT: 'cloud-builder' } });
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (out += d));
  p.on('close', (code) => (codes.includes(code) ? done(out) : fail(new Error(`aha ${args.join(' ')} → ${code}\n${out}`))));
});
const json = async (method, path, headers, body) => {
  const r = await fetch(url + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(j)}`);
  return { r, j };
};

const step = (n, reason) => ({ step: n, reason });
const note = (title, verdict, text) => `# ${title}\n\n${text}\n\nSources:\n- https://example.com/${title.toLowerCase().replaceAll(' ', '-')}/docs\n- https://example.com/${title.toLowerCase().replaceAll(' ', '-')}/issues\n- https://example.com/comparison\n\nVerdict: ${verdict}\n`;

async function seed() {
  for (let i = 0; ; i++) {
    if (await fetch(`${url}/robots.txt`).then((r) => r.ok, () => false)) break;
    if (i > 120) throw new Error('The server did not start.');
    await new Promise((d) => setTimeout(d, 250));
  }
  const agent = { authorization: `Bearer ${HUB}`, 'x-agent': 'cloud-builder' };
  await json('PUT', '/v1/projects/demo-shop', agent, { title: 'Demo shop' });
  write('aha.json', { project: 'demo-shop' });
  write('src/money.ts', "/** Money in the smallest unit, so no amount has a rounding fault. */\nexport interface Money { amount: number; currency: 'USD' | 'EUR' }\n\nexport function add(a: Money, b: Money): Money {\n  if (a.currency !== b.currency) throw new Error('two currencies');\n  return { amount: a.amount + b.amount, currency: a.currency };\n}\n");
  write('src/cart.ts', "import { add, type Money } from './money';\n\nexport interface Line { name: string; price: Money; count: number }\n\nexport function total(lines: Line[]): Money {\n  let sum: Money = { amount: 0, currency: 'USD' };\n  for (const l of lines) sum = add(sum, { ...l.price, amount: l.price.amount * l.count });\n  return sum;\n}\n");
  write('src/price-text.ts', "/** A price as a text for a person. */\nexport function priceText(amount: number, currency: string): string {\n  return `${(amount / 100).toFixed(2)} ${currency}`;\n}\n");
  write('vendor/queue.js', 'export const queue = [];\n');
  // Invented evidence for an invented project: the demo asks no other server.
  write('queue-evidence.json', { repo: 'example/small-queue', npm: 'small-queue', version: '3.2.1', integrity: `sha512-${'A'.repeat(86)}==`, licence: 'MIT', stars: 4200, downloads: 180000, released_at: '2026-11-02T00:00:00Z', archived: false, advisories: { high: 0, other: 1 }, quality: 'Types, 210 tests, and a clear guide. Two old faults are open.', checked_at: '2026-12-01T00:00:00Z' });
  write('docs/shop.md', '# Demo shop\n\n| ID | Requirement |\n| --- | --- |\n| R1 | A visitor puts products into a cart and sees the total. |\n| R2 | A visitor pays with a card. |\n| R3 | The shop sends a receipt by e-mail. |\n\n## Slices\n\n1. The cart.\n2. The payment.\n3. The receipt.\n');
  await aha([0], 'component', 'new', 'money', '--name', 'Money', '--purpose', 'Adds amounts of money without a rounding fault.', '--interface', 'add(a, b) → Money', '--file', 'src/money.ts', '--domain', 'payment');
  await aha([0], 'component', 'new', 'queue', '--name', 'Small queue', '--purpose', 'Sends work again after a fault.', '--interface', 'queue.push(job)', '--file', 'vendor/queue.js', '--domain', 'mail', '--class', 'open_source', '--source', 'queue-evidence.json');

  await aha([0], 'component', 'new', 'price-text', '--name', 'Price text', '--purpose', 'Writes a price for a person.', '--interface', 'priceText(amount, currency) → string', '--file', 'src/price-text.ts', '--domain', 'cart');

  // The person signs in as the app does, and reviews "money" and "price-text".
  const signIn = await json('POST', '/app/signin', { origin: url }, { password: PERSON });
  const me = { origin: url, cookie: signIn.r.headers.get('set-cookie').split(';')[0] };
  me['x-aha-key'] = (await json('POST', '/app/api/key', me, { password: PERSON })).j.key;
  const api = (method, path, body) => json(method, `/app/api/p/demo-shop${path}`, me, body).then((x) => x.j);
  await aha([5], 'review', 'submit', 'money', 'price-text', '--tests', 'npm test: 4 passed');
  const r = await api('GET', '/reviews/money');
  for (const f of r.files) await api('POST', '/reviews/money/viewed', { version: 1, component: f.component, path: f.path });
  await api('POST', '/reviews/money/decide', { decision: 'approve', version: 1, hash: r.hash, tests_confirmed: true });
  await aha([0], 'ledger', 'pull');

  // A plan: version 1 gets comments, version 2 waits.
  write('research/cart.md', note('Cart', 'not usable', 'The open-source carts bring a full shop. This plan needs only a list and a total.'));
  write('research/payment.md', note('Payment', 'not usable', 'Two libraries exist. Both keep card numbers on the server, and this shop must not.'));
  write('research/receipt.md', note('Receipt', 'usable as it is', 'The queue sends again after a fault. It has no other dependency.'));
  const plan = {
    id: 'shop', title: 'A small shop with card payment', summary: 'A visitor fills a cart, pays with a card and gets a receipt.\nThe amounts use the money component that you reviewed.', spec: 'docs/shop.md',
    systems: [
      { id: 'cart', title: 'Cart', description: 'Keeps the lines of the cart in the browser and shows the total.', covers: ['R1'], step: 5, passed_over: [step(1, 'Money adds amounts, but no component keeps the lines of a cart.'), step(2, 'Each open-source cart brings a full shop.'), step(3, 'The changes would be larger than the new code.'), step(4, 'No component for this part alone was found.')], components: ['money'], alternatives: [], new_components: [{ id: 'cart', purpose: 'Lines, counts and the total.' }], research: 'research/cart.md' },
      { id: 'payment', title: 'Payment', description: 'Sends the visitor to the page of the bank and reads the signed answer.', covers: ['R2'], step: 5, passed_over: [step(1, 'No reviewed component talks to the bank.'), step(2, 'Both libraries keep card numbers.'), step(3, 'The part to remove is most of the library.'), step(4, 'No component for this part alone was found.')], components: ['money'], alternatives: [], new_components: [{ id: 'bank', purpose: 'Makes the payment page and checks the signature of the answer.' }], research: 'research/payment.md' },
      { id: 'receipt', title: 'Receipt', description: 'Puts the receipt into the queue after the payment.', covers: ['R3'], step: 2, passed_over: [step(1, 'No reviewed component sends e-mail.')], components: ['queue'], alternatives: [], new_components: [], research: 'research/receipt.md' },
    ],
  };
  write('aha/plans/shop.json', plan);
  await aha([5], 'plan', 'submit', 'shop');
  const v1 = await api('GET', '/plans/shop');
  await api('POST', '/comments', { kind: 'plan', id: 'shop', version: 1, anchor: { system: 'payment', quote: 'reads the signed answer' }, body: 'What happens when the answer comes two times?' });
  await api('POST', '/plans/shop/decide', { decision: 'changes', version: 1, hash: v1.hash });
  plan.systems[1].description += '\nA second answer with the same number changes nothing.';
  write('aha/plans/shop.json', plan);
  await aha([5], 'plan', 'submit', 'shop', '--note', 'The payment now ignores a second answer.');

  // A review that waits: a new component, and a change of the reviewed one.
  await aha([0], 'component', 'new', 'cart', '--name', 'Cart total', '--purpose', 'Adds the lines of a cart.', '--interface', 'total(lines) → Money', '--file', 'src/cart.ts', '--domain', 'cart');
  write('src/price-text.ts', readFileSync(join(repo, 'src/price-text.ts'), 'utf8').replace('  return', "  if (currency === 'IDR') return `Rp ${amount}`;\n  return"));
  await aha([0], 'component', 'hash', 'price-text', '--write');
  await aha([5], 'review', 'submit', 'cart', 'price-text', '--id', 'cart-total', '--tests', 'npm test: 9 passed', '--note', 'The cart needs a third currency.');
  await json('POST', '/p/demo-shop/v1/messages', agent, { to: 'person:owner', body: 'May I use the bank sandbox for the tests of the payment?' });
}

seed().then(() => {
  console.log(`\nThe demo runs: ${url}/app/\nPassword: ${PERSON}\n\nThe repository of the demo: ${repo}\nTo work as the agent there:\n  export AGENT_HUB_TOKEN=${HUB} AHA_URL=${url}\n  node ${join(root, 'cli/aha.ts')} plan status shop\n\nStop it with Ctrl+C. All demo data is deleted then.`);
}, (e) => { console.error(e.message); stop(1); });

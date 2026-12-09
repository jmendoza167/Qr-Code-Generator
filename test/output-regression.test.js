// Output regression: runs the real CLI on a fixed set of inputs and compares
// a hash of every output (PNG pixels, SVG and terminal bytes, warnings,
// inspect JSON) with test/fixtures/output-hashes.json. PNGs are hashed after
// decoding, so a different zlib in another Node version does not count as a
// change. Every PNG is also read back with `qrgen inspect` and must give the
// exact input.
//
// After an intended output change, re-record the hashes:
//   QRGEN_UPDATE_HASHES=1 node --test test/output-regression.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from '../src/render/png-decode.js';

const CLI = fileURLToPath(new URL('../bin/qrgen.js', import.meta.url));
const HASHES = fileURLToPath(new URL('./fixtures/output-hashes.json', import.meta.url));
const UPDATE = process.env.QRGEN_UPDATE_HASHES === '1';
const expected = UPDATE ? {} : JSON.parse(readFileSync(HASHES, 'utf8'));
const actual = {};
const dir = mkdtempSync(join(tmpdir(), 'qrgen-output-'));

const sha = (data) => createHash('sha256').update(data).digest('hex').slice(0, 16);

function run(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'buffer' });
  assert.equal(r.status, 0, `qrgen ${args.join(' ')}: ${r.stderr}`);
  return r;
}

function check(key, data) {
  actual[key] = sha(data);
  if (!UPDATE) assert.equal(actual[key], expected[key], `${key} changed`);
}

before(() => {
  writeFileSync(
    join(dir, 'logo.svg'),
    '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><script>alert(1)</script>' +
      '<defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs>' +
      '<rect width="40" height="20" rx="4" fill="url(#g)" onclick="x()"/><text x="4" y="14">Hi &amp; bye</text></svg>',
  );
  run(['logo', '-o', 'logo.png', '-s', '3', '--fg', '#c13584']);
});

after(() => {
  rmSync(dir, { recursive: true, force: true });
  if (UPDATE) writeFileSync(HASHES, `${JSON.stringify(actual, null, 1)}\n`);
});

const WIFI = 'WIFI:T:WPA;S:Home Net;P:s3cr\\;et;;';
const VCARD =
  'BEGIN:VCARD\r\nVERSION:3.0\r\nN:Mendoza;Javier;;;\r\nFN:Javier Mendoza\r\nTEL:+34 600 000 000\r\n' +
  'EMAIL:a@example.com\r\nURL:https://example.com/a,b\r\nEND:VCARD\r\n';

// [output file, CLI arguments, text the PNG must decode to (null for SVG)]
const FILES = [
  ['text.png', ['hello world', '-o', 'text.png'], 'hello world'],
  ['url.png', ['https://example.com/path?q=1', '-o', 'url.png'], 'https://example.com/path?q=1'],
  ['wifi.png', ['wifi', '--ssid', 'Home Net', '--pass', 's3cr;et', '-o', 'wifi.png'], WIFI],
  ['contact.png', ['contact', '--name', 'Javier Mendoza', '--phone', '+34 600 000 000', '--email', 'a@example.com', '--url', 'https://example.com/a,b', '-o', 'contact.png'], VCARD],
  ['numeric-H.png', ['0123456789012345', '-e', 'H', '-o', 'numeric-H.png'], '0123456789012345'],
  ['big.png', ['x'.repeat(600), '-o', 'big.png', '-s', '4'], 'x'.repeat(600)],
  ['styled-rounded.png', ['https://example.com/s', '--shape', 'rounded', '--finder', 'circle', '--gradient', '#ff0000,#0000ff', '-o', 'styled-rounded.png'], 'https://example.com/s'],
  ['styled-dots.png', ['https://example.com/d', '--shape', 'dots', '--finder', 'rounded', '--finder-color', '#123456', '--gradient-dir', 'radial', '--gradient', '#000,#333', '-o', 'styled-dots.png'], 'https://example.com/d'],
  ['logo.png.png', ['https://example.com/logo', '--logo', 'logo.png', '--logo-bg', '#fff', '-o', 'logo.png.png'], 'https://example.com/logo'],
  ['url.svg', ['https://example.com/path?q=1', '-o', 'url.svg'], null],
  ['styled.svg', ['https://example.com/s', '--shape', 'rounded', '--finder', 'circle', '--gradient', '#ff0000,#0000ff', '-o', 'styled.svg'], null],
  ['dots.svg', ['https://example.com/d', '--shape', 'dots', '--finder', 'rounded', '--finder-color', '#123456', '-o', 'dots.svg'], null],
  ['logo-png.svg', ['https://example.com/logo', '--logo', 'logo.png', '-o', 'logo-png.svg'], null],
  ['logo-svg.svg', ['https://example.com/logo', '--logo', 'logo.svg', '--logo-size', '25', '-o', 'logo-svg.svg'], null],
];

for (const [name, args, text] of FILES) {
  test(`qrgen ${name}: same output${text === null ? '' : ', decodes to the input'}`, () => {
    const { stderr } = run(args);
    const bytes = readFileSync(join(dir, name));
    if (name.endsWith('.png')) {
      const image = decodePng(bytes);
      check(name, Buffer.concat([Buffer.from(`${image.width}x${image.height}:`), image.data]));
    } else {
      check(name, bytes);
    }
    check(`${name}:stderr`, stderr);
    if (text !== null) {
      const { stdout } = run(['inspect', name, '--json']);
      assert.equal(JSON.parse(stdout).text, text);
      check(`${name}:inspect`, stdout);
    }
  });
}

test('terminal output and --info are unchanged', () => {
  check('term:hello', run(['hello', '--info']).stdout);
  check('term:ascii-invert', run(['HELLO WORLD', '--ascii', '--invert', '-m', '1']).stdout);
});

const PAYLOADS = [
  'https://paypal.com@evil.example/login?next=https://bit.ly/x',
  'www.xn--pple-43d.com/verify',
  'https://www.google.com/url?q=www.paypa1-secure.top/signin&x=1',
  'mailto:a@b.co?subject=hi&body=see%20https://amaz0n.co/billing.',
  'smsto:+15551234:go to www.bit.ly/abc!',
  'tel:*21*5551234%23',
  'WIFI:T:nopass;S:Free;H:true;;',
  '\\\\evil.example\\share',
  'java\tscript:alert(1)',
  'BEGIN:VCARD\nURL:paypal.com.evil.example/x\nNOTE:https://t.co/z\nEND:VCARD',
  'plain ‮text\u001b',
];

test('inspect reports on hostile payloads are unchanged', () => {
  PAYLOADS.forEach((payload, i) => {
    const r = spawnSync(process.execPath, [CLI, 'inspect', '--text', payload, '--json'], { cwd: dir, encoding: 'utf8' });
    check(`inspect:${i}`, `${r.status}|${r.stdout}`);
  });
});

test('every recorded hash was checked', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
});

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSvg, embedSvgLogo, standaloneSvgLogo } from '../src/render/svg-sanitize.js';

const LOGO = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<!-- a comment -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 50" width="200" height="100" onload="alert(1)">
  <script>alert('x')</script>
  <script type="text/javascript" src="https://evil.example/x.js"></script>
  <style>@import url("https://evil.example/a.css"); .a { fill: red; }</style>
  <circle cx="25" cy="25" r="20" fill="#f00" onclick="steal()" />
  <rect x="50" y="10" width="40" height="30" style="fill:url(https://evil.example/p.png);stroke:#000"/>
  <image href="https://evil.example/track.gif" width="1" height="1"/>
  <image xlink:href="data:image/png;base64,AAAA" width="10" height="10"/>
  <use href="#part"/>
  <a href="javascript:alert(1)"><text x="5" y="45">hi</text></a>
  <foreignObject width="10" height="10"><div>html</div></foreignObject>
</svg>`;

describe('sanitizeSvg', () => {
  const result = sanitizeSvg(LOGO);

  test('keeps the drawing and the aspect ratio from the viewBox', () => {
    assert.match(result.inner, /<circle cx="25" cy="25" r="20" fill="#f00"\s*\/>/);
    assert.match(result.inner, /<rect x="50" y="10" width="40" height="30"/);
    assert.match(result.inner, /<text x="5" y="45">hi<\/text>/);
    assert.deepEqual(result.viewBox, [0, 0, 100, 50]);
    assert.equal(result.aspect, 2);
  });

  test('removes scripts, event handlers and foreignObject', () => {
    assert.doesNotMatch(result.inner, /<script/i);
    assert.doesNotMatch(result.inner, /alert/);
    assert.doesNotMatch(result.inner, /\bon\w+=/i);
    assert.doesNotMatch(result.inner, /foreignObject/i);
    assert.doesNotMatch(result.inner, /<div>/);
  });

  test('removes external references but keeps data: URIs and #fragments', () => {
    assert.doesNotMatch(result.inner, /evil\.example/);
    assert.doesNotMatch(result.inner, /javascript:/i);
    assert.doesNotMatch(result.inner, /@import/);
    assert.match(result.inner, /xlink:href="data:image\/png;base64,AAAA"/);
    assert.match(result.inner, /<use href="#part"\s*\/>/);
    assert.match(result.inner, /stroke:#000/);
  });

  test('drops the XML prolog, doctype and comments', () => {
    assert.doesNotMatch(result.inner, /<\?xml|<!DOCTYPE|<!--/);
  });

  test('aspect from width/height when there is no viewBox; square by default', () => {
    const r = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg" width="30px" height="10"><rect width="30" height="10"/></svg>');
    assert.deepEqual(r.viewBox, [0, 0, 30, 10]);
    assert.equal(r.aspect, 3);
    const bare = sanitizeSvg('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>');
    assert.deepEqual(bare.viewBox, [0, 0, 100, 100]);
    assert.equal(bare.aspect, 1);
  });

  test('rejects text that is not an SVG document', () => {
    assert.throws(() => sanitizeSvg('<html><body>no</body></html>'), /not an SVG/i);
    assert.throws(() => sanitizeSvg(''), /not an SVG/i);
  });
});

describe('embedSvgLogo', () => {
  // The logo used to be inlined as a nested <svg>. It is now a base64 data
  // URI <image>, so its markup is never part of the outer document.
  test('embeds the sanitized content as a base64 <image> positioned at the box', () => {
    const markup = embedSvgLogo(LOGO, { x: 10.5, y: 12.25, w: 8, h: 4 });
    const m = /^<image href="data:image\/svg\+xml;base64,([A-Za-z0-9+/]+={0,2})" x="10.5" y="12.25" width="8" height="4" preserveAspectRatio="xMidYMid meet"\/>$/.exec(markup);
    assert.ok(m, markup.slice(0, 120));
    assert.doesNotMatch(markup, /<svg|<script|onload|evil/);
    const logo = Buffer.from(m[1], 'base64').toString('utf8');
    assert.match(logo, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" xmlns:xlink="http:\/\/www\.w3\.org\/1999\/xlink" width="100" height="50" viewBox="0 0 100 50">/);
    assert.match(logo, /<\/svg>$/);
    assert.match(logo, /<circle cx="25" cy="25" r="20" fill="#f00"\/>/);
    assert.doesNotMatch(logo, /<script|onload|evil/);
  });
});

describe('standaloneSvgLogo: attributes of the root element', () => {
  // Icon sets (Feather, Lucide, Heroicons) put fill="none" stroke="..." on
  // the root; without them every outline turns into a black blob.
  test('presentation attributes are kept', () => {
    const logo = standaloneSvgLogo('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#f00" stroke-width="2" class="icon"><path d="M4 4L20 20"/></svg>');
    const root = logo.slice(0, logo.indexOf('>') + 1);
    for (const attribute of ['fill="none"', 'stroke="#f00"', 'stroke-width="2"', 'class="icon"']) assert.ok(root.includes(attribute), attribute);
    for (const name of ['width', 'height', 'viewBox', 'xmlns']) assert.equal(root.split(` ${name}="`).length, 2, `${name} appears once`);
  });

  test('they go through the same sanitizer as every other attribute', () => {
    const logo = standaloneSvgLogo('<svg viewBox="0 0 1 1" onload="alert(1)" fill="url(https://evil.example/a)" style="fill:url(//evil.example/b)" href="https://evil.example/c" stroke="url(url(https://evil.example/d))"><g/></svg>');
    assert.doesNotMatch(logo, /onload|alert|evil/);
  });
});

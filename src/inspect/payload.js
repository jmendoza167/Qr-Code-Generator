/**
 * What kind of thing is in the QR code? Phones treat a payload differently
 * depending on how it starts: a URL is opened, WIFI: joins a network,
 * BEGIN:VCARD adds a contact, mailto:/sms:/tel: start a message or call.
 * This module classifies the decoded text and pulls out the parts the
 * checks need, including any URLs hidden inside message bodies or contact
 * cards. Pure string work, bounded by the payload length and small caps.
 */
import { DANGEROUS_SCHEMES } from './data.js';

const MAX_EMBEDDED_URLS = 20;
/** Formats made of ";"-terminated fields: email, contact and bookmark codes of older phones. */
const DELIMITED_SCHEMES = ['matmsg', 'mecard', 'mebkm'];
const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;
/**
 * A bare domain with optional path: example.com, www.example.com/page,
 * example.com:8080/x?y. Letters of any script count, so a lookalike domain
 * written without a scheme is still recognised as a domain.
 */
const BARE_DOMAIN_RE =
  /^(?:[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]{0,61}[\p{L}\p{M}\p{N}])?\.)+(?:xn--[a-z0-9-]{1,59}|\p{L}[\p{L}\p{M}]{1,62})(?::\d{1,5})?(?:[/?#][^\s]*)?$/iu;
/** An IPv4 address with a port or a path: "192.168.1.1/login". On its own it could be anything, so it stays text. */
const BARE_IP_RE = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5}(?:[/?#]\S*)?|[/?#]\S*)$/;
/**
 * A protocol-relative link, "//host/path": the same as https:// to anything
 * that resolves it. The host is one character class with nothing after it
 * that can also match it, so the match is linear; the caller checks for a dot.
 */
const PROTOCOL_RELATIVE_RE = /^\/\/([^\s/?#\\]+)(?:[/?#]\S*)?$/;
/** A Windows network path, "\\server\share": opening it connects to that server. */
const UNC_PATH_RE = /^\\\\([^\s\\/]+)/;
/**
 * Something before "@", then a domain, then a port or a path, without a
 * scheme: "paypal.com@evil.example/login". Phones open it as a link to
 * evil.example. The port or path is required, so an email address stays text.
 */
const BARE_USERINFO_RE =
  /^[^\s/?#@\\]+@(?:[\p{L}\p{N}](?:[\p{L}\p{M}\p{N}-]{0,61}[\p{L}\p{M}\p{N}])?\.)+(?:xn--[a-z0-9-]{1,59}|\p{L}[\p{L}\p{M}]{1,62})(?::\d{1,5}(?:[/?#][^\s]*)?|[/?#][^\s]*)$/iu;
/**
 * URLs inside free text: http(s):// or www. up to whitespace or a quote/bracket.
 * Linear: a fixed prefix followed by one greedy character class.
 */
const EMBEDDED_URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'()[\]]+/gi;

/** Sentence punctuation that ends up glued to a URL in prose ("see https://x.example."). */
const TRAILING_PUNCTUATION = '.,;:!?';

/**
 * Strip trailing sentence punctuation. A backwards loop instead of
 * /[.,;:!?]+$/: that regex is retried from every position of a punctuation
 * run that is not at the end, so "!" x n followed by a letter costs O(n^2).
 * The text comes from a decoded QR code and is attacker-controlled.
 */
export function trimTrailingPunctuation(text) {
  let end = text.length;
  while (end > 0 && TRAILING_PUNCTUATION.includes(text[end - 1])) end--;
  return end === text.length ? text : text.slice(0, end);
}

/** URLs mentioned in a piece of free text, trailing punctuation removed, at most `limit`. */
export function extractUrls(text, where, limit = MAX_EMBEDDED_URLS) {
  const found = [];
  if (limit <= 0) return found;
  for (const match of text.matchAll(EMBEDDED_URL_RE)) {
    found.push({ url: trimTrailingPunctuation(match[0]), where });
    if (found.length >= limit) break;
  }
  return found;
}

/** WIFI:T:WPA;S:ssid;P:password;H:true;; with backslash escapes inside values. */
function parseWifi(text) {
  const fields = {};
  let i = 'WIFI:'.length;
  while (i < text.length) {
    const colon = text.indexOf(':', i);
    if (colon < 0) break;
    const key = text.slice(i, colon).toUpperCase();
    let value = '';
    let j = colon + 1;
    while (j < text.length && text[j] !== ';') {
      if (text[j] === '\\' && j + 1 < text.length) j++;
      value += text[j];
      j++;
    }
    fields[key] = value;
    i = j + 1;
    if (text[i] === ';') break; // the terminating ";;"
  }
  return {
    security: (fields.T ?? '').toUpperCase() === 'NOPASS' ? 'nopass' : (fields.T ?? '').toUpperCase(),
    ssid: fields.S ?? '',
    password: fields.P ?? '',
    hidden: (fields.H ?? '').toLowerCase() === 'true',
  };
}

/** Lines of a vCard, continuation lines folded back, as { name, value }. */
function parseVCard(text) {
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const lines = [];
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    // "item1.URL;type=pref" -> "URL": drop the parameters and the group prefix.
    const name = line.slice(0, colon).split(';')[0].split('.').pop().toUpperCase();
    lines.push({ name, value: line.slice(colon + 1) });
  }
  return lines;
}

/** Query parameters by lower-case name. Repeated ones are joined: apps disagree on which one they use. */
function decodeQuery(query) {
  const params = {};
  for (const [name, value] of new URLSearchParams(query)) {
    const key = name.toLowerCase();
    params[key] = Object.hasOwn(params, key) ? `${params[key]} ${value}` : value;
  }
  return params;
}

/** mailto:addr?subject=..&body=.. */
function parseEmail(text, scheme) {
  const rest = text.slice(scheme.length + 1);
  const q = rest.indexOf('?');
  const params = q >= 0 ? decodeQuery(rest.slice(q + 1)) : {};
  return { to: q >= 0 ? rest.slice(0, q) : rest, subject: params.subject ?? '', body: params.body ?? '' };
}

/**
 * smsto:+1555:body, where the body is free text and may contain "?", or
 * sms:+1555?body=.. (iOS also takes "&body=" and ";body=" after the number).
 */
function parseSms(text, scheme) {
  const rest = text.slice(scheme.length + 1);
  const separator = rest.search(/[:?&]/);
  const bodyAt = rest.search(/[?&;]body=/i);
  if (rest[separator] === ':' && (bodyAt < 0 || separator < bodyAt)) return { to: rest.slice(0, separator), body: rest.slice(separator + 1) };
  const to = separator >= 0 ? rest.slice(0, separator) : rest;
  return { to: to.split(';')[0], body: bodyAt >= 0 ? decodeQuery(rest.slice(bodyAt + 1)).body : '' };
}

/** tel:+1555;ext=1 -> the number to dial, percent-decoded ("%23" is "#"). */
function parsePhone(text, scheme) {
  const number = text.slice(scheme.length + 1).split(/[;?]/)[0];
  try {
    return { number: decodeURIComponent(number) };
  } catch {
    return { number };
  }
}

/**
 * @typedef {Object} Payload
 * @property {'url'|'wifi'|'vcard'|'email'|'phone'|'sms'|'geo'|'text'|'scheme'} type
 * @property {string|null} scheme     lower-case scheme, if the text starts with one
 * @property {string|null} urlText    for type 'url': the URL to analyse (a bare domain gets https:// in front)
 * @property {boolean} noScheme       for type 'url': true when the payload had no scheme
 * @property {{url: string, where: string}[]} embeddedUrls  URLs found inside bodies, vCard fields or free text
 * @property {Object|null} wifi, sms, email, phone
 * @property {{host: string}|null} share  a Windows network path (\\server\share) or smb: link
 * @property {{name: string, value: string}[]|null} vcard
 */

/** @returns {Payload} */
export function classifyPayload(text) {
  const trimmed = text.trim();
  const base = { type: 'text', scheme: null, urlText: null, noScheme: false, embeddedUrls: [], wifi: null, sms: null, email: null, phone: null, share: null, vcard: null };

  if (/^WIFI:/i.test(trimmed)) return { ...base, type: 'wifi', scheme: 'wifi', wifi: parseWifi(trimmed) };
  if (/^BEGIN:VCARD/i.test(trimmed)) {
    const vcard = parseVCard(trimmed);
    const embeddedUrls = [];
    // Stop scanning once the cap is reached: a card with thousands of lines
    // full of links should not be fully extracted only to be cut down.
    for (const { name, value } of vcard) {
      if (embeddedUrls.length >= MAX_EMBEDDED_URLS) break;
      if (name === 'URL') {
        const address = value.trim();
        const scheme = address.match(SCHEME_RE)?.[1].toLowerCase();
        if (DANGEROUS_SCHEMES.includes(scheme)) embeddedUrls.push({ url: address, where: 'vCard URL' });
        // The field is always a URL, so without a scheme ("example.com:80" has none) it only needs a dot to be one.
        else if ((!scheme || scheme.includes('.')) && address.includes('.') && !/^www\./i.test(address)) {
          embeddedUrls.push({ url: `https://${address}`, where: 'vCard URL' });
        }
      }
      embeddedUrls.push(...extractUrls(value, `vCard ${name}`, MAX_EMBEDDED_URLS - embeddedUrls.length));
    }
    return { ...base, type: 'vcard', scheme: null, vcard, embeddedUrls: embeddedUrls.slice(0, MAX_EMBEDDED_URLS) };
  }

  // Before the scheme test: in "example.com:8080" the part before the colon looks like one.
  // A real scheme ("mailto:a@b.co?x") has no dot; "paypal.com:443@evil.example/" only looks like one.
  const leading = trimmed.match(SCHEME_RE)?.[1];
  const hasScheme = leading !== undefined && !leading.includes('.');
  if (BARE_DOMAIN_RE.test(trimmed) || BARE_IP_RE.test(trimmed) || (!hasScheme && BARE_USERINFO_RE.test(trimmed))) {
    return { ...base, type: 'url', noScheme: true, urlText: `https://${trimmed}` };
  }
  if (PROTOCOL_RELATIVE_RE.exec(trimmed)?.[1].includes('.')) return { ...base, type: 'url', noScheme: true, urlText: `https:${trimmed}` };
  const unc = trimmed.match(UNC_PATH_RE);
  if (unc) return { ...base, share: { host: unc[1] } };

  const schemeMatch = trimmed.match(SCHEME_RE);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === 'http' || scheme === 'https' || DANGEROUS_SCHEMES.includes(scheme)) return { ...base, type: 'url', scheme, urlText: trimmed };
    if (scheme === 'mailto') {
      const email = parseEmail(trimmed, scheme);
      return { ...base, type: 'email', scheme, email, embeddedUrls: extractUrls(`${email.subject} ${email.body}`, 'email body') };
    }
    if (scheme === 'tel') {
      return { ...base, type: 'phone', scheme, phone: parsePhone(trimmed, scheme), embeddedUrls: extractUrls(trimmed, 'tel: link') };
    }
    if (scheme === 'sms' || scheme === 'smsto' || scheme === 'mms') {
      const sms = parseSms(trimmed, scheme);
      return { ...base, type: 'sms', scheme, sms, embeddedUrls: extractUrls(sms.body, 'SMS body') };
    }
    // Map apps search for the "q=" text, and some open a link found there.
    if (scheme === 'geo') return { ...base, type: 'geo', scheme, embeddedUrls: extractUrls(trimmed, 'geo: link') };
    if (scheme === 'smb') {
      const host = trimmed.slice(scheme.length + 1).replace(/^\/\//, '').split(/[/?#]/)[0];
      return { ...base, type: 'scheme', scheme, share: { host }, embeddedUrls: extractUrls(trimmed, 'smb: link') };
    }
    // In these formats ";" ends a field; anywhere else it can be part of a URL.
    const fields = DELIMITED_SCHEMES.includes(scheme) ? trimmed.replaceAll(';', ' ') : trimmed;
    return { ...base, type: 'scheme', scheme, embeddedUrls: extractUrls(fields, `${scheme}: link`) };
  }

  // URL parsers drop tabs and line breaks, so "java<tab>script:" still runs.
  const joined = trimmed.replace(/[\t\r\n]/g, '');
  const hidden = joined.match(SCHEME_RE)?.[1].toLowerCase();
  if (hidden === 'http' || hidden === 'https' || DANGEROUS_SCHEMES.includes(hidden)) return { ...base, type: 'url', scheme: hidden, urlText: joined };
  return { ...base, embeddedUrls: extractUrls(trimmed, 'text') };
}

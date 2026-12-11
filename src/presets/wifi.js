/**
 * Wi-Fi network payload, the de-facto format introduced by ZXing and read by
 * every phone camera:
 *
 *     WIFI:T:<WPA|WEP|nopass>;S:<ssid>;P:<password>;H:true;;
 *
 * Pure JS, no Node APIs: the website will build the same strings.
 */
import { assertNoControlCharacters } from './control-characters.js';

const SECURITY_ALIASES = {
  wpa: 'WPA',
  wpa2: 'WPA',
  wpa3: 'WPA',
  'wpa/wpa2': 'WPA',
  wep: 'WEP',
  nopass: 'nopass',
  none: 'nopass',
  open: 'nopass',
};

/** "wpa2" -> "WPA", "none" -> "nopass"; undefined -> "WPA". */
export function normalizeWifiSecurity(input) {
  if (input === undefined || input === null || input === '') return 'WPA';
  const alias = String(input).trim().toLowerCase();
  const type = Object.hasOwn(SECURITY_ALIASES, alias) ? SECURITY_ALIASES[alias] : undefined;
  if (!type) throw new RangeError(`Unknown Wi-Fi security type ${JSON.stringify(input)}: use WPA, WEP or nopass`);
  return type;
}

/** Backslash-escape the characters that have meaning in the format. */
export function escapeWifiValue(value) {
  return String(value).replace(/([\\;,:"])/g, '\\$1');
}

/**
 * @param {Object} options
 * @param {string} options.ssid
 * @param {string} [options.password]   required unless security is nopass
 * @param {string} [options.security]   WPA (default), WEP or nopass
 * @param {boolean} [options.hidden]    network does not broadcast its SSID
 * @returns {string}
 */
export function buildWifiPayload({ ssid, password, security, hidden = false } = {}) {
  if (typeof ssid !== 'string' || ssid.length === 0) throw new RangeError('Wi-Fi ssid is required');
  // A line break inside a field can make a reader see fields the author never wrote.
  assertNoControlCharacters('Wi-Fi ssid', ssid);
  const type = normalizeWifiSecurity(security);
  if (typeof password === 'string') assertNoControlCharacters('Wi-Fi password', password);
  const hasPassword = typeof password === 'string' && password.length > 0;
  if (type === 'nopass' && hasPassword) {
    throw new RangeError('An open network (security nopass) cannot have a password');
  }
  if (type !== 'nopass' && !hasPassword) {
    throw new RangeError(`A ${type} network needs a password (or use --security nopass)`);
  }

  let payload = `WIFI:T:${type};S:${escapeWifiValue(ssid)};`;
  if (hasPassword) payload += `P:${escapeWifiValue(password)};`;
  if (hidden) payload += 'H:true;';
  return `${payload};`;
}

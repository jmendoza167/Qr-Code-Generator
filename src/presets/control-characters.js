/**
 * Control characters in preset fields. Pure JS, no Node APIs.
 *
 * None of them can be typed into a phone's Wi-Fi settings or contact form,
 * and `qrgen inspect` flags them as suspicious, so the presets refuse them
 * instead of writing codes our own inspector would warn about.
 */

// C0, DEL, C1 and the Unicode line and paragraph separators.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
// The same without tab, LF and CR: text fields that escape line breaks (vCard) may keep them.
const CONTROL_EXCEPT_LINE_BREAKS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/;

/**
 * Throw a RangeError naming the field, the code point and its position.
 * The value itself is never echoed.
 *
 * @param {string} label  e.g. "Wi-Fi ssid"
 * @param {string} value
 * @param {{ allowLineBreaks?: boolean }} [options]  also accept tab, LF and CR
 */
export function assertNoControlCharacters(label, value, { allowLineBreaks = false } = {}) {
  const match = (allowLineBreaks ? CONTROL_EXCEPT_LINE_BREAKS : CONTROL).exec(value);
  if (!match) return;
  const code = match[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
  const rule = allowLineBreaks ? 'control characters other than line breaks and tabs are' : 'line breaks and other control characters are';
  throw new RangeError(`The ${label} contains a control character (U+${code} at position ${match.index + 1}): ${rule} not allowed`);
}

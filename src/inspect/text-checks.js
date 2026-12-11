/**
 * Checks that apply to any payload: characters that are invisible or that
 * change how the text is displayed or interpreted.
 */
import { finding } from './url-checks.js';

/**
 * Bidirectional embeddings, overrides and isolates (U+202A..202E, U+2066..2069).
 * Built from escapes so the source itself contains no invisible bidi characters.
 */
const BIDI_RE = new RegExp('[\\u202a-\\u202e\\u2066-\\u2069]', 'g');
/** C0 and C1 control characters except tab, line feed and carriage return. */
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
/**
 * Characters that display as nothing: soft hyphen, Mongolian vowel separator,
 * zero-width space, line/paragraph separators, word joiner and the invisible
 * operators, and the BOM away from the start. ZWJ, ZWNJ and the LRM/RLM marks
 * are left out: emoji sequences and right-to-left text use them every day.
 */
const INVISIBLE_RE = /[\u00ad\u180e\u200b\u2028\u2029\u2060-\u2064]|(?!^)\ufeff/g;

/**
 * @param {string} text
 * @returns {Array<{id: string, severity: string, title: string, detail: string, where: string}>}
 */
export function inspectText(text) {
  const findings = [];
  const bidi = text.match(BIDI_RE);
  if (bidi) {
    findings.push(
      finding(
        'text-bidi',
        'high',
        'Bidirectional override characters',
        `${bidi.length} invisible character${bidi.length === 1 ? '' : 's'} that can display the text reversed, so what you read is not what gets opened.`,
      ),
    );
  }
  const control = text.match(CONTROL_RE);
  if (control) {
    findings.push(
      finding(
        'text-control',
        'medium',
        'Control characters in the content',
        `${control.length} control character${control.length === 1 ? '' : 's'} (such as ESC) that a terminal or app may interpret instead of display.`,
      ),
    );
  }
  const invisible = text.match(INVISIBLE_RE);
  if (invisible) {
    findings.push(
      finding(
        'text-invisible',
        'low',
        'Invisible characters in the content',
        `${invisible.length} character${invisible.length === 1 ? '' : 's'} that take no space on screen (such as a zero-width space), so the text holds more than it shows.`,
      ),
    );
  }
  return findings;
}

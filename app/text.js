// Text from agents is not trusted. The app and the command `aha` show it with this function.

/**
 * Makes characters visible that can hide or move other text: control characters (also the ones that drive a
 * terminal), zero-width characters and the marks that change the direction of writing. A tab and a new line stay.
 * @param {unknown} s
 * @returns {string}
 */
export function visible(s) {
  return String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202f\u205f-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{e0000}-\u{e0fff}\u{1d173}-\u{1d17a}]/gu, (c) => `⟨U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩`);
}

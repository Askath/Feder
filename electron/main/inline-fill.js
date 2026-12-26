// Put the gap in the original prose so the model sees real line breaks and
// both sides of the cursor, rather than a serialized note to reproduce.
function fillPrompt(prefix, suffix, notes) {
  const sources = notes.map(({ title, text }) => title + '\n' + text).join('\n\n');
  const context = sources ? 'Reference only:\n' + sources + '\n\n' : '';
  return context + 'Text with one gap:\n' + prefix + '<FILL>' + suffix;
}

function inlineFill(output, prefix, suffix, notes) {
  let fill = output.trimEnd().split(/[\r\n\u2028\u2029]/, 1)[0];
  if (
    !fill ||
    fill.length > 240 ||
    /\\[nr]|(?:^|\s)#{1,6}\s|<FILL>|~~~|^\s*[{[]/i.test(fill) ||
    fill.includes('```')
  )
    return '';

  // Remove the longest echo starting at a word boundary, including the
  // typed part of a word if the model returned that word in full.
  const before = prefix.trimEnd().split('\n').at(-1);
  const lower = fill.trimStart().toLowerCase();
  for (let n = Math.min(before.length, lower.length); n > 0; n--) {
    const start = before.length - n;
    if (start > 0 && /[\p{L}\p{N}]/u.test(before[start - 1])) continue;
    if (!lower.startsWith(before.slice(start).toLowerCase())) continue;
    if (/\s$/.test(prefix) && /^[\p{L}\p{N}]/u.test(lower.slice(n))) continue;
    fill = fill.trimStart().slice(n);
    if (!/[\p{L}\p{N}]/u.test(fill)) return '';
    break;
  }

  // A completion can echo the text after the gap, including punctuation.
  const after = suffix.trimStart().split('\n')[0];
  for (let n = Math.min(after.length, fill.length); n > 0; n--) {
    if (n < after.length && /[\p{L}\p{N}]/u.test(after[n - 1]) && /[\p{L}\p{N}]/u.test(after[n]))
      continue;
    if (
      /^\s/.test(suffix) &&
      /[\p{L}\p{N}]/u.test(after[0]) &&
      n < fill.length &&
      /[\p{L}\p{N}]/u.test(fill[fill.length - n - 1])
    )
      continue;
    if (!fill.toLowerCase().endsWith(after.slice(0, n).toLowerCase())) continue;
    fill = fill.slice(0, -n);
    break;
  }
  if (/\s$/.test(prefix)) fill = fill.trimStart();
  if (/^\s/.test(suffix)) fill = fill.trimEnd();
  if (!fill.trim() || fill.length > 100 || fill.trim().split(/\s+/).length > 14) return '';
  const phrase = fill.trim().toLowerCase();
  if (
    phrase.length >= 24 &&
    [prefix, suffix, ...notes.map((note) => note.text)].some((text) =>
      text.toLowerCase().includes(phrase),
    )
  )
    return '';
  return fill;
}

module.exports = { fillPrompt, inlineFill };

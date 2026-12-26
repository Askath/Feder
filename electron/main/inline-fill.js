// Put the gap in the original prose so the model sees real line breaks and
// both sides of the cursor, rather than a serialized note to reproduce.
function fillPrompt(prefix, suffix, notes) {
  const sources = notes.map(({ title, text }) => title + '\n' + text).join('\n\n');
  const context = sources ? 'Reference only:\n' + sources + '\n\n' : '';
  return context + 'Text with one gap:\n' + prefix + '|CURSOR|' + suffix;
}

function needsSpace(left, right) {
  return (
    /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N},;:!?.)\]”]$/u.test(left) &&
    /^[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{N}]/u.test(right)
  );
}

function inlineFill(output, prefix, suffix, notes) {
  let fill = output.trimEnd().split(/[\r\n\u2028\u2029]/, 1)[0];
  // Some models wrap even plain prose in Markdown-escaped angle brackets.
  if (/^(?:\\?<)?(?:FILL|CURSOR)(?:\\?>)?$/i.test(fill.trim()) || fill.includes('|CURSOR|'))
    return '';
  const wrapped = fill.trim().match(/^\\?<([^<>]+?)\\?>$/);
  if (wrapped) fill = wrapped[1].trim();
  if (
    !fill ||
    /[<>]/.test(fill) ||
    fill.length > 240 ||
    /\\[nr]|(?:^|\s)#{1,6}\s|~~~|^\s*[{[]/i.test(fill) ||
    fill.includes('```')
  )
    return '';

  // Remove the longest echo starting at a word boundary, including the
  // typed part of a word if the model returned that word in full.
  const before = prefix.trimEnd().split('\n').at(-1);
  let joinedLeft = false;
  const lower = fill.trimStart().toLowerCase();
  for (let n = Math.min(before.length, lower.length); n > 0; n--) {
    const start = before.length - n;
    if (start > 0 && /[\p{L}\p{N}]/u.test(before[start - 1])) continue;
    if (!lower.startsWith(before.slice(start).toLowerCase())) continue;
    const extendsWord = /^[\p{L}\p{N}]/u.test(lower.slice(n));
    if (extendsWord && (/\s$/.test(prefix) || /^\s/.test(fill))) continue;
    joinedLeft = extendsWord;
    fill = fill.trimStart().slice(n);
    if (!/[\p{L}\p{N}]/u.test(fill)) return '';
    break;
  }

  // A completion can echo the text after the gap, including punctuation.
  let joinedRight = false;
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
    joinedRight = /[\p{L}\p{N}]$/u.test(fill) && /^[\p{L}\p{N}]/u.test(after);
    break;
  }
  // Repair whitespace lost by the provider without splitting a completed
  // word, or inserting spaces between characters in unspaced scripts.
  fill = fill.trim();
  const left = prefix.match(/[\p{L}\p{M}]+$/u)?.[0];
  const first = fill.match(/^[\p{L}\p{M}]+/u)?.[0];
  if (left && first && !joinedLeft) {
    const word = (left + first).toLowerCase();
    joinedLeft = [prefix, suffix, ...notes.map((n) => n.text)].some((text) =>
      text
        .toLowerCase()
        .split(/[^\p{L}\p{M}]+/u)
        .includes(word),
    );
  }
  if (!joinedLeft && needsSpace(prefix, fill)) fill = ' ' + fill;
  if (!joinedRight && needsSpace(fill, suffix)) fill += ' ';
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

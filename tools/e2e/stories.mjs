/**
 * Story ids of a spec, read from its header comment. A spec opens with a doc comment whose lead names the stories it covers, before a `·`:
 *   HU-CON-16 / 17 / 04 · …         HU-CON-01, 07, 08, 09 · …       HU-CRM-01…12 · …
 *   HU-VEN-12 and HU-VEN-13 · …     HU-VEN-05 + HU-VEN-37 · …       HU-VEN-26 · … . HU-VEN-27 · …
 * Ids in the prose after the `·` (prerequisites, cross references) do not count.
 */

/** Expands the lead of one header segment ("HU-CON-16 / 17 / 04", "HU-CRM-01…12") into full ids. */
export function expandLead(lead) {
  const ids = [];
  let module = null;
  let width = 2;
  let previous = null;
  let range = false;
  for (const token of lead.matchAll(/HU-([A-Z]+)-(\d+)|(\d+)|(…|\.\.\.)/g)) {
    if (token[4]) {
      range = true;
      continue;
    }
    if (token[1]) {
      module = token[1];
      width = token[2].length;
    }
    if (!module) continue;
    const value = Number(token[2] ?? token[3]);
    if (range && previous !== null) {
      for (let n = previous + 1; n < value; n++) ids.push(`HU-${module}-${String(n).padStart(width, '0')}`);
    }
    ids.push(`HU-${module}-${String(value).padStart(width, '0')}`);
    previous = value;
    range = false;
  }
  return ids;
}

/**
 * The story ids a doc comment in front of one test (or of its `test.describe`) names: its lead, up to the first `·` or the end of the
 * first sentence ("HU-VEN-08 · …", "HU-VEN-24 and HU-VEN-25. Nobody…").
 */
export function storiesOfComment(comment) {
  const text = comment.replace(/^\s*\/?\*+\/?\s?/gm, ' ').replace(/\s+/g, ' ').trim();
  if (!text.startsWith('HU-')) return [];
  const lead = text.split(/·|\.\s/)[0];
  return [...new Set(expandLead(lead))];
}

/** The story ids a spec's header names, in order and without repeats. */
export function storiesOfSpec(source) {
  const header = /\/\*\*([\s\S]*?)\*\//.exec(source)?.[1] ?? '';
  const text = header.replace(/^\s*\*\s?/gm, ' ').replace(/\s+/g, ' ');
  const segments = text.split('·');
  const ids = [];
  for (const segment of segments.slice(0, -1)) {
    // the lead is what follows the end of the previous sentence
    const lead = segment.split(/\.\s|\)\s/).pop() ?? '';
    for (const id of expandLead(lead)) if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

// The SCI text parser: vocabulary, grammar and Said matching.
//
// A sentence becomes a tree of roles, using the game's own grammar (vocab.900):
// 0x141 root, 0x142 direct object, 0x143 indirect object, 0x144 modifier, 0x145 ignored.
// A Said spec is compiled to phrases and matched against that tree.
const u16 = (b, i) => b[i] | b[i + 1] << 8;
const ROOT = 0x141, DOBJ = 0x142, IOBJ = 0x143, MOD = 0x144, CLASS = 0x146, GROUP = 0x14d;
const ANY = 0xfff;

function readWords(b, later) {
  const words = new Map();
  let p = later ? 510 : 52, prev = '';
  while (p + 4 < b.length) {
    let word = prev.slice(0, b[p++]);
    if (later) {
      while (p < b.length && b[p]) word += String.fromCharCode(b[p++]);
      p++;
    } else for (;;) { const c = b[p++]; word += String.fromCharCode(c & 127); if (c & 128 || p >= b.length) break; }
    if (p + 3 > b.length) break;
    const id = b[p] << 16 | b[p + 1] << 8 | b[p + 2];
    p += 3;
    if (!words.has(word)) words.set(word, []);
    words.get(word).push({ cls: id >> 12, group: id & 0xfff });
    prev = word;
  }
  return words;
}

function readSuffixes(b) {
  const out = [];
  let p = 0;
  const text = () => { let s = ''; while (p < b.length && b[p]) s += String.fromCharCode(b[p++]); p++; return s.replace('*', ''); };
  const mask = () => { const v = b[p] << 8 | b[p + 1]; p += 2; return v; };
  while (p < b.length && b[p] !== 255) out.push({ suffix: text(), cls: mask(), stem: text(), from: mask() });
  return out.filter(s => Number.isInteger(s.from) && s.suffix);
}

function readGrammar(b) {
  const rules = new Map();
  for (let p = 0; p + 20 <= b.length && u16(b, p); p += 20) {
    const parts = [];
    for (let i = p + 2; i + 4 <= p + 20 && u16(b, i); i += 4) parts.push([u16(b, i), u16(b, i + 2)]);
    if (!rules.has(u16(b, p))) rules.set(u16(b, p), []);
    rules.get(u16(b, p)).push(parts);
  }
  return rules;
}

export class Parser {
  synonyms = new Map();
  tree = null;

  constructor(resources) {
    const later = resources.dialect && resources.dialect !== 'sci0';
    const main = resources.get('vocab', later ? 900 : 0), suffix = resources.get('vocab', later ? 902 : 901), grammar = resources.get('vocab', later ? 901 : 900);
    this.words = main ? readWords(main, later) : new Map();
    this.suffixes = suffix ? readSuffixes(suffix) : [];
    this.rules = grammar ? readGrammar(grammar) : new Map();
  }

  lookup(word) {
    const found = [...this.words.get(word) ?? []];
    if (!found.length) for (const { suffix, cls, stem, from } of this.suffixes) {
      if (!word.endsWith(suffix)) continue;
      for (const w of this.words.get(word.slice(0, word.length - suffix.length) + stem) ?? [])
        if (w.cls & from) found.push({ cls, group: w.group });
    }
    if (!found.length && /^\d+$/.test(word)) found.push({ cls: 0x100, group: 0xffd });
    return found;
  }

  /** Returns {bad: word} for an unknown word, {ok: false} for bad grammar, or {ok: true}. */
  parse(input) {
    this.tree = null;
    const tokens = [];
    for (const word of input.toLowerCase().match(/[a-z0-9'-]+/g) ?? []) {
      const senses = this.lookup(word);
      if (!senses.length) return { bad: word };
      if (senses.every(s => s.cls === 0xff)) continue; // words the game chose to skip
      tokens.push(senses.map(s => ({ ...s, group: this.synonyms.get(s.group) ?? s.group })));
    }
    if (!tokens.length) return { ok: false };
    this.tree = this.#grammar(tokens);
    return { ok: !!this.tree };
  }

  // Top-down with memoised spans. The first parse in rule order wins, as in the original.
  #grammar(tokens) {
    const memo = new Map();
    const expand = (symbol, at) => {
      const key = symbol * 256 + at;
      if (memo.has(key)) return memo.get(key);
      const ends = new Map();
      memo.set(key, ends); // a left-recursive rule sees no results, so it ends
      for (const parts of this.rules.get(symbol) ?? []) {
        const step = (i, pos, kids) => {
          if (i === parts.length) { if (!ends.has(pos)) ends.set(pos, kids); return; }
          const [role, value] = parts[i];
          if (role === CLASS || role === GROUP) {
            const sense = tokens[pos]?.find(s => role === CLASS ? s.cls & value : s.group === value);
            if (sense) step(i + 1, pos + 1, [...kids, { group: sense.group }]);
          } else for (const [end, sub] of expand(value, pos)) step(i + 1, end, [...kids, { role, kids: sub }]);
        };
        step(0, at, []);
      }
      return ends;
    };
    const kids = expand(this.rules.has(0x13f) ? 0x13f : 0x13c, 0).get(tokens.length);
    return kids ? { role: ROOT, kids } : null;
  }

  /** Match a compiled spec in the heap. Returns {match, claim}. */
  said(bytes) {
    if (!this.tree) return { match: false, claim: false };
    const spec = compileSaid(bytes);
    const match = matches(spec, this.tree);
    return { match, claim: match && !spec.open };
  }
}

// ---- Said specs ----
// , or   / part   ( ) group   [ ] optional   < modifier   > do not claim
const OR = 0xf0, SLASH = 0xf2, OPEN = 0xf3, CLOSE = 0xf4, OPT = 0xf5, END_OPT = 0xf6, LESS = 0xf8, MORE = 0xf9;

export function compileSaid(b) {
  const t = [];
  for (let i = 0; i < b.length && b[i] !== 0xff;) {
    if (b[i] >= 0xf0) t.push({ op: b[i++] });
    else { t.push({ word: b[i] << 8 | b[i + 1] }); i += 2; }
  }
  let p = 0;
  const is = (op, n = 0) => t[p + n]?.op === op;
  // choice: item , item …        phrase: choice < choice < choice …
  function item() {
    if (is(OPEN)) { p++; const inner = phrase(); if (is(CLOSE)) p++; return inner; }
    if (is(OPT) && !is(SLASH, 1)) { p++; const inner = phrase(); if (is(END_OPT)) p++; return { ...inner, optional: true }; }
    if (t[p]?.word !== undefined) return { word: t[p++].word };
    p++; return { any: [], mods: [] };
  }
  function choice() {
    const any = [item()];
    while (is(OR)) { p++; any.push(item()); }
    return any;
  }
  function phrase() {
    const out = { any: [], mods: [] };
    const at = () => t[p]?.word !== undefined || is(OPEN) || is(OPT) && !is(SLASH, 1) && !is(LESS, 1);
    if (at()) out.any = choice();
    for (;;) {
      if (is(LESS)) { p++; out.mods.push({ any: choice() }); }
      else if (is(OPT) && is(LESS, 1)) { p += 2; out.mods.push({ any: choice(), optional: true }); if (is(END_OPT)) p++; }
      else return out;
    }
  }
  const spec = { parts: [phrase()], open: false };
  while (p < t.length) {
    if (is(MORE)) { spec.open = true; p++; }
    else if (is(OPT) && is(SLASH, 1)) { p += 2; spec.parts.push({ ...phrase(), optional: true }); if (is(END_OPT)) p++; }
    else if (is(SLASH)) { p++; spec.parts.push(phrase()); }
    else p++;
  }
  return spec;
}

const heads = n => n.group !== undefined ? [n.group] : n.kids.filter(k => k.group !== undefined || k.role === ROOT).flatMap(heads);
// Modifiers at this depth, then those of the root, the root's root, and so on.
function modifiers(n) {
  if (n.group !== undefined) return [];
  const own = n.kids.filter(k => k.role === MOD);
  return [...own, ...own.flatMap(modifiers), ...n.kids.filter(k => k.role === ROOT).flatMap(modifiers)];
}
function find(n, role) {
  if (n.group !== undefined) return null;
  return n.kids.find(k => k.role === role) ?? n.kids.filter(k => k.role === ROOT).map(k => find(k, role)).find(Boolean) ?? null;
}

function phraseMatches(phrase, node) {
  if (phrase.word !== undefined) return phrase.word === ANY || heads(node).includes(phrase.word);
  if (phrase.any.length && !phrase.any.some(a => phraseMatches(a, node) || a.optional && !heads(node).length)) return false;
  const present = modifiers(node);
  return phrase.mods.every(m =>
    present.some(n => m.any.some(a => phraseMatches(a, n))) ||
    m.any.some(a => a.any && a.any.length && phraseMatches(a, { role: ROOT, kids: present.map(n => ({ ...n, role: ROOT })) })) ||
    m.optional && !present.length || m.any.every(a => a.optional) && !present.length);
}

function matches(spec, tree) {
  const [verb, ...objects] = spec.parts;
  if (!phraseMatches(verb, tree)) return false;
  return [DOBJ, IOBJ].every((role, i) => {
    const node = find(tree, role), part = objects[i];
    if (!part) return !node || spec.open; // unexpected object: only an open spec accepts it
    if (!node) return !!part.optional || !part.any.length && !part.mods.length;
    return phraseMatches(part, node);
  });
}

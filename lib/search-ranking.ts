export function foldSearchText(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

const chineseWords = new Intl.Segmenter("zh", { granularity: "word" });

export function compileSearchQuery(query: string) {
  const folded = foldSearchText(query.trim());
  const tokens = folded.match(/"[^"]+"|\S+/gu) ?? [];
  const terms = [...new Set(tokens.flatMap((word) => {
    if (word.startsWith('"') && word.endsWith('"') && word.length > 2) return [word.slice(1, -1)];
    if (/^\p{Script=Han}{4,}$/u.test(word)) {
      return Array.from(chineseWords.segment(word), ({ segment }) => segment);
    }
    return [word];
  }))];
  const phrase = tokens.some((word) => /^".+"$/u.test(word))
    ? tokens.map((word) => word.replace(/^"(.+)"$/u, "$1")).join(" ")
    : folded;
  return { phrase, terms };
}

export interface SearchMatch {
  score: number;
  start: number;
  end: number;
}

const wordCharacter = /[\p{Script=Latin}\p{Number}_]/u;

function wholeWord(text: string, start: number, end: number) {
  return !(wordCharacter.test(text[start] ?? "") && wordCharacter.test(text[start - 1] ?? ""))
    && !(wordCharacter.test(text[end - 1] ?? "") && wordCharacter.test(text[end] ?? ""));
}

export function rankSearchText(text: string, query: ReturnType<typeof compileSearchQuery>): SearchMatch | undefined {
  if (!query.phrase) return;
  const folded = foldSearchText(text);
  const exact = folded.indexOf(query.phrase);
  if (exact !== -1) {
    if (folded.trim() === query.phrase) return { start: exact, end: exact + query.phrase.length, score: 100 };
    let occurrence = exact;
    for (let i = 0; occurrence !== -1 && i < 24; i++) {
      const end = occurrence + query.phrase.length;
      if (wholeWord(folded, occurrence, end)) return { start: occurrence, end, score: 82 };
      occurrence = folded.indexOf(query.phrase, occurrence + 1);
    }
    return { start: exact, end: exact + query.phrase.length, score: 65 };
  }
  if (query.terms.length < 2) return;
  const hits = query.terms.map((term) => ({ term, index: folded.indexOf(term) }));
  if (hits.some(({ index }) => index === -1)) return;

  // Look for a nearby ordered occurrence even if an earlier mention is far away.
  let best: SearchMatch | undefined;
  const firstTerm = hits[0].term;
  const maxSpan = query.terms.reduce((total, term) => total + term.length, 120);
  let start = hits[0].index;
  for (let attempt = 0; start !== -1 && attempt < 20; attempt++) {
    let end = start + firstTerm.length;
    for (const term of query.terms.slice(1)) {
      const next = folded.indexOf(term, end);
      end = next < 0 ? Infinity : next + term.length;
      if (end - start > maxSpan) break;
    }
    const span = end - start;
    if (span <= maxSpan) {
      const score = 61 - span / maxSpan * 10;
      if (!best || score > best.score) best = { start, end, score };
    }
    start = folded.indexOf(firstTerm, start + firstTerm.length);
  }
  if (best) return best;

  const earliest = Math.min(...hits.map(({ index }) => index));
  const latest = Math.max(...hits.map(({ index, term }) => index + term.length));
  const span = latest - earliest;
  if (span <= maxSpan) return { start: earliest, end: latest, score: 48 - span / maxSpan * 10 };
}

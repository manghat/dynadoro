// Round-trip test for pages as Markdown files (docs/ARCHITECTURE.md "Pages on disk").
// Runs the real code from web/app.js (the Parser, Outline and Markdown sections), no copies.
//   node tests/markdown.test.mjs                      sample pages + edge cases
//   node tests/markdown.test.mjs path/to/state.json   … plus every page in that state file (use a copy)
// Exits non-zero on any difference.
import { readFileSync } from 'node:fs';

const src = readFileSync(process.env.TEMPO_APP || new URL('../web/app.js', import.meta.url), 'utf8');
const section = (name, until) => {
  const a = src.indexOf(`// ───────────────────────── ${name} `), b = src.indexOf(`// ───────────────────────── ${until} `);
  if (a < 0 || b < 0) throw new Error(`section ${name} not found`);
  return src.slice(a, b);
};
const grab = (re) => { const m = src.match(re); if (!m) throw new Error(`not found: ${re}`); return m[0]; };
const code = [
  grab(/const SAMPLE_PLAN = `[\s\S]*?`;/), grab(/const SAMPLE_PROJECT = `[\s\S]*?`;/),
  'const S = { settings: { pomo: 25 } };',
  "const cap = (s) => s ? s[0].toUpperCase() + s.slice(1) : s;",
  section('Parser', 'Outline'), section('Outline', 'Syntax colour'), section('Markdown', 'Pages on disk'),
  grab(/const COPY = \{[\s\S]*?\n {2}\};/),
  'return { SAMPLE_PLAN, SAMPLE_PROJECT, COPY, toMarkdown, fromMarkdown, pageDue, withDue, samePage, pageKey, stemFor, fitsStem, foreignToText, textToBody, bodyToText, codeFences };',
].join('\n');
const M = new Function(code)();

let fails = 0, checks = 0;
const show = (s) => JSON.stringify(s);
function fail(what, a, b) {
  fails++;
  console.log(`✗ ${what}`);
  if (a !== undefined) {
    const A = String(a).split('\n'), B = String(b).split('\n');
    for (let i = 0; i < Math.max(A.length, B.length); i++) if (A[i] !== B[i]) { console.log(`   line ${i + 1}: ${show(A[i])}\n        vs ${show(B[i])}`); break; }
  }
}
function eq(what, a, b) { checks++; if (a !== b) fail(what, a, b); }

// One page through a file and back: identical text, kind, name, created, progress, folds, zoom;
// and writing it again gives the same bytes (stable).
function roundTrip(label, doc, file) {
  file = file || M.stemFor(doc) + '.md';
  const md = M.toMarkdown(doc, file), back = M.fromMarkdown(md, file);
  checks++;
  if (!M.samePage(doc, back)) {
    fail(`${label}: page differs after the round trip`, M.pageKey(doc), M.pageKey(back));
    if (doc.text !== back.text) fail(`${label}: text`, doc.text, back.text);
    return { md, ok: false };
  }
  eq(`${label}: writing again is stable`, M.toMarkdown(back, file), md);
  // An editor that adds a final newline, or saves with CRLF, changes nothing.
  checks++; if (!M.samePage(doc, M.fromMarkdown(md.endsWith('\n') ? md : md + '\n', file))) fail(`${label}: final newline`);
  checks++; if (!M.samePage(doc, M.fromMarkdown(md.replace(/\n/g, '\r\n'), file))) fail(`${label}: CRLF`);
  return { md, ok: true };
}
const page = (kind, name, text, extra = {}) => ({ id: 'k3j2h1ab', kind, name, text, progress: {}, folded: {}, zoom: null, created: 1764497523120, ...extra });

const results = [];
function suite(name, docs) {
  let ok = 0;
  docs.forEach((d) => { if (roundTrip(`${name} / ${d.name || '(unnamed)'}`, d, d.file).ok) ok++; });
  results.push(`${name}: ${ok}/${docs.length} pages identical`);
}

// ── Sample pages, placeholders, guide examples
suite('samples', [
  page('plan', 'Today', M.SAMPLE_PLAN), page('project', 'Launch', M.SAMPLE_PROJECT),
  page('plan', 'Plan placeholder', M.COPY.plan.placeholder), page('project', 'Project placeholder', M.COPY.project.placeholder),
  page('plan', 'Zoom', M.COPY.plan.zoomPlaceholder), page('project', 'Empty', ''),
]);
// The outline example from docs/OUTLINE.md and the site demo's pages.
const outlineDoc = readFileSync(new URL('../docs/OUTLINE.md', import.meta.url), 'utf8').match(/```\n(Launch the website[\s\S]*?)```/);
const front = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
const demoTexts = [...front.matchAll(/<textarea\b[^>]*>([\s\S]*?)<\/textarea>/g)].map((m) => m[1]);
if (!demoTexts.length) throw new Error('No example pages found in site/index.html');
suite('docs and site', [
  ...(outlineDoc ? [page('plan', 'Outline example', outlineDoc[1])] : []),
  ...demoTexts.map((t, i) => page(i % 2 ? 'project' : 'plan', `Demo ${i + 1}`, t)),
]);

// ── Edge cases: everything the brief names, and the things that look like Markdown syntax
const EDGE = [
  '# comment at the left edge', '## two hashes', '#nospace', '// slash comment', '  # indented comment', '\t# tab comment',
  '? finish', '  ? left', '?', 'Task (with a note) - 20', '(just a note)', 'https://example.com/a_b?c=1#frag', 'see www.example.com.',
  '- findings - /Users/ashwin/Documents/findings.md', '- [ ] already a checkbox', '- [x] already checked', '* star bullet', '+ plus bullet',
  '[x] bracket done - 2', '[X] upper done', '[ ] bracket open', '[ ]', '✓ Outline - 20', '✓Outline - 20', '✔ heavy check - 1', '✓  two spaces - 3', '✓ ',
  '1. Numbered - 2', '2) paren numbered', '10. ten', '• bullet dot', '1.no space', '-', '- ', '--', '---', '***', '***bold***', '> quote', '>',
  '```', '    four-space indented', '   three-space indent - 2', '\tTab indented - 3', '\t\tTwo tabs', ' \t mixed indent', 'Trailing spaces   ',
  '  ', '\t', ' ', '', 'Emoji 🍅 - 2🍅', 'Ünïcödé — dash – 30', 'colon: 20', 'pipe | 15', 'at @ 5', 'eq = 4', 'Task 20m', 'Task 1.5h', 'Task 2p',
  'break (lunch) - 40', 'a\\b', '<b>html</b>', '| table | row |', '[link](https://x.y)', '![img](a.png)', '  - nested dash - 2', '    - [x] deep done',
  'line with   nbsp', ' starts with nbsp', '%', '&amp;', '- - double', '* - mixed', '+ + plus plus', '+',
];
suite('edge cases', [
  page('plan', 'Edge lines', EDGE.join('\n')),
  page('project', 'Edge lines project', EDGE.join('\n') + '\n'),
  page('plan', 'Blank only', '\n\n'), page('plan', 'One newline', '\n'), page('plan', 'No trailing newline', 'a - 1'),
  page('project', 'Deep', 'Build\n  auth\n    login - 2\n      notes here\n   odd three - 1\n\tTab child - 1\n\nShip - 1'),
]);
// Each edge line on its own as a page, and indented under a parent.
let lineOK = 0;
EDGE.forEach((l) => { checks++; const d = page('plan', 'One', `Parent - 10\n  ${l}\n${l}`); const back = M.fromMarkdown(M.toMarkdown(d, 'One.md'), 'One.md'); if (back.text === d.text) lineOK++; else fail(`line ${show(l)}`, d.text, back.text); });
results.push(`edge lines alone and indented: ${lineOK}/${EDGE.length}`);

// ── Code blocks: written as real fences (at the left edge as they are, under a line as a list item's fence), read back exactly
const CODE = [
  'Notes\n```js\nconst a = 1 - 2\n- not a bullet\n  # not a heading\n\n```\nAfter - 10',
  'Task - 20\n  ```sh\n  npm i\n    deeper\n\n  ```\n  note under task',
  'Two\n~~~\nx\n~~~\n```\n```\n```py\nprint(1)\n````',
  'Unclosed\n```\nTask - 5\n- [ ] box - 2',
  'Odd under\n  ```\nless indented\n  ```',
  '```\n```',
  'Next:\n  ```Read docs/a-b.md - 2 and `go`.```\nSite - 1',
  '```Read the docs\n- one\n\n  # two\nthen stop.```\nAfter - 10',
  'Under\n  ```js\n  - a()```\n  ```Two words\n  x\n  ```\n  ```js\n  b()\n  ```',
];
suite('code blocks', CODE.map((t, i) => page(i % 2 ? 'project' : 'plan', `Code ${i}`, t)));
{
  const body = M.textToBody(CODE[0]), body1 = M.textToBody(CODE[1]);
  eq('a top-level fence is written as is', body.split('\n')[1], '```js');
  eq('code lines aren\'t list items', body.split('\n')[3], '- not a bullet');
  eq('a fence under a line is a list item\'s fence', body1.split('\n')[1], '  - ```sh');
  eq('its lines sit two spaces further in', body1.split('\n')[2], '    npm i');
}

{
  const F = (t) => { const f = M.codeFences(t.split('\n')); return t.split('\n').map((_, i) => (f[i] ? f[i].role[0] + (f[i].one ? '1' : '') : '-')).join(' '); };
  eq('one line', F('a\n```Read this now.```\nb - 1'), '- o1 -');
  eq('marks against the text', F('```Read this\nand - 2\nthat.```\nb - 1'), 'o b c -');
  eq('language, closed on the last line', F('```js\nx()```\nb - 1'), 'o c -');
  eq('unclosed text', F('```Read this\nb - 1'), '- -');
  eq('code inside a sentence is not a block', F('```a``` and ```b```\nc'), '- -');
  eq('a one-line block inside a block is code', F('```\n```a b```\n```\nc'), 'o b c -');
  eq('a language with options', M.codeFences(['```js title="x y"', 'a', '```'])[0].lang, 'js');
  eq('foreign: a one-line block ends on its line', M.foreignToText('```a b```\n- c\n'), '```a b```\nc');
}

// ── Names and front matter that need quoting
suite('names and keys', [
  page('plan', '', 'unnamed'), page('project', '', 'unnamed project'),
  page('plan', 'a/b: c', 'slash and colon'), page('plan', '.hidden', 'leading dot'), page('plan', '  spaced  ', 'spaces'),
  page('plan', 'Today', 'suffixed', { file: 'Today 2.md' }), page('plan', 'Today 2', 'really called that'),
  page('plan', 'x'.repeat(120), 'very long name'), page('plan', '🍅'.repeat(70), 'long emoji name'), page('plan', 'true', 'yaml word'), page('plan', '2026', 'number name'),
  page('plan', 'Quote "me" \'too\'', 'quotes'), page('plan', '# hash', 'hash name'), page('plan', 'Tab\tname', 'tab'),
  page('project', 'Keys', 'Build\n  auth - 2', {
    progress: { 'build › auth': 2, 'competitive research': 1, 'key: with colon': 3, '# hash': 1, '"quoted"': 2, "it's": 1, '- dash': 1, '[x] done': 1, 'true': 1, '2026': 2, 'trailing ': 1, ' leading': 1, 'emoji 🍅': 4, 'back\\slash': 1, 'zero': 0, 'half': 0.5 },
    folded: { build: true, 'key: with colon': true, 'off': false }, zoom: 'build › auth',
  }),
  page('project', 'No created', 'x - 1', { created: undefined }),
  page('plan', 'Took', '✓ Write - 30\n✓ key: odd - 20\nNext - 10', { took: { write: { mins: 34.5, planned: 30 }, 'key: odd': { mins: 12, planned: 20 } } }),
]);

// ── Pages from a real state file (a copy): every page must come back identical
for (const path of process.argv.slice(2)) {
  const s = JSON.parse(readFileSync(path, 'utf8'));
  suite(`state ${path.split('/').slice(-2).join('/')}`, (s.docs || []).map((d) => ({ ...d, progress: d.progress || {}, folded: d.folded || {}, zoom: d.zoom ?? null })));
}

// ── Markdown Tempo didn't write
const foreign = (md, name = 'Notes.md') => M.fromMarkdown(md, name);
const f1 = foreign('# Launch\nSome intro\n## Copy\n- [ ] Hero - 2\n- [x] Pricing - 1\n* About\n## Build - 4\n1. Auth - 2\n\n# Later\nIdeas\n');
eq('foreign: headings become parents', f1.text, 'Launch\n  Some intro\n  Copy\n    Hero - 2\n    ✓ Pricing - 1\n    About\n  Build - 4\n    1. Auth - 2\n\nLater\n  Ideas');
eq('foreign: a project unless it looks like a plan', f1.kind, 'project');
eq('foreign: name from the file', f1.name, 'Notes');
eq('foreign: no id until written', f1.id, null);
eq('foreign: plan by name', foreign('- Email - 20', 'Today.md').kind, 'plan');
eq('foreign: plan by minutes', foreign('- Email - 20\n- Write - 45m\n- Call - 1', 'Stuff.md').kind, 'plan');
const f2 = foreign('---\ntags: [work]\naliases:\n  - x\n---\n# Heading\n```\n# not a heading\n```\n');
eq('foreign: code fences kept', f2.text, 'Heading\n  ```\n  # not a heading\n  ```');
eq('foreign: their front matter kept', f2.meta.join('|'), 'tags: [work]|aliases:|  - x');
eq('foreign front matter is written back unchanged', M.toMarkdown({ ...f2, id: 'abc' }, 'Notes.md').split('\n').slice(0, 8).join('|'), '---|tempo: 1|id: abc|kind: project|tags: [work]|aliases:|  - x|---');
const tx = foreign('Plain text\n  indented\n', 'note.txt');
eq('foreign: plain text unchanged', tx.text, 'Plain text\n  indented');

// ── Sublines (docs/PRODUCT.md "Sublines"): the item's own next line, so other apps show it as part of the list item
suite('sublines', [
  'A - 5\n  //> one\n  //> two - 20 #x\nB\n  //> \n  c - 1\n    //> ```\n    //> - [ ] x', '//> a\nA\n\n  //> b\n```\n  //> c\n```\n  //> d', '✓ A\n    //> deep\n\t//> tab', 'A\n  //>x\n  //>',
].map((t, i) => page('plan', `Sublines ${i + 1}`, t)));
const sub = page('project', 'Sub', 'Launch\n  Copy - 2\n    //> ask Sam');
eq('a subline is written as a continuation line', M.toMarkdown(sub, 'Sub.md').split('---\n').pop().trim(), '- Launch\n  - [ ] Copy - 2\n    //> ask Sam');
eq('one written as a list item (an older version does) reads the same', M.fromMarkdown(M.toMarkdown(sub, 'Sub.md').replace('    //> ', '    - //> '), 'Sub.md').text, sub.text);
// Random pages, with sublines in and out of place. The same every run.
let seed = 28; const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const BITS = ['Copy - 2', '✓ Hero - 1', 'a note', '- item', '- [ ] box', '//> sub', '//> sub - 20', '//> ', '//>', '//>x', '// quiet', '# head', '', '```', '? left', '1. one', '> q'];
suite('random pages with sublines', Array.from({ length: 400 }, (_, i) => page(i % 2 ? 'plan' : 'project', `Random ${i}`, Array.from({ length: 1 + rnd(12) }, () => ' '.repeat(2 * rnd(4)) + BITS[rnd(BITS.length)]).join('\n'))));

// ── Editing the file elsewhere
const base = page('project', 'Edit', 'Build - 2\n  auth - 1', { progress: { build: 1 } });
const bmd = M.toMarkdown(base, 'Edit.md');
eq('checking a box elsewhere checks the line', M.fromMarkdown(bmd.replace('- [ ] Build', '- [x] Build'), 'Edit.md').text, '✓ Build - 2\n  auth - 1');
eq('a hand-added line without a bullet is kept', M.fromMarkdown(bmd + 'New line - 3\n', 'Edit.md').text, 'Build - 2\n  auth - 1\nNew line - 3');
eq('renaming the file renames the page', M.fromMarkdown(bmd, 'Renamed.md').name, 'Renamed');
eq('a broken progress value is ignored', JSON.stringify(M.fromMarkdown(bmd.replace('build: 1', 'build: lots'), 'Edit.md').progress), '{}');
eq('front matter without an end is body', M.fromMarkdown('---\nid: x\nno end', 'X.md').id, null);
eq('a stray front matter key survives', M.toMarkdown(M.fromMarkdown(bmd.replace('kind: project', 'kind: project\nmood: "good"'), 'Edit.md'), 'Edit.md').includes('mood: "good"'), true);
// A project's own due date is one of those lines.
const J = JSON.stringify, due = (...meta) => M.pageDue({ meta });
const dated = M.toMarkdown({ ...base, meta: M.withDue(['mood: good'], '2027-02-01') }, 'Edit.md');
eq('a due date is written in the front matter', dated.includes('\nmood: good\ndue: 2027-02-01\n---\n'), true);
eq('and read back', M.pageDue(M.fromMarkdown(dated, 'Edit.md')), '2027-02-01');
eq('typed by hand, quoted, with a time or a comment', J([due('due: "2027-02-01"'), due('due: 2027-02-01T09:00'), due('due: 2027-02-01 # launch')]), J(['2027-02-01', '2027-02-01', '2027-02-01']));
eq('not a day that exists, or not its own line', J([due('due: 2027-02-30'), due('due: soon'), due('due:'), due('x:', '  due: 2027-02-01'), due()]), J([null, null, null, null, null]));
eq('changing it leaves the rest alone', J(M.withDue(['a: 1', 'due: soon', '# mine', 'b:', '  - 2'], '2027-02-01')), J(['a: 1', 'due: 2027-02-01', '# mine', 'b:', '  - 2']));
eq('so does taking it off', J(M.withDue(['a: 1', 'due:', '  - 2027-01-01', 'b: 2'], null)), J(['a: 1', 'b: 2']));
eq('the empty page', M.toMarkdown(page('plan', 'E', ''), 'E.md').endsWith('---\n\n'), true);

// Example file for the docs.
if (process.env.SHOW) console.log(M.toMarkdown(page('project', 'Tempo Timer', '# Research first\nCompetitive research - 3\n  pricing pages, app store reviews\n✓ One page pitch - 2\nBuild\n  auth - 2\n\n? left', { progress: { 'competitive research': 2, 'build › auth': 1 }, folded: { 'marketing plan': true } }), 'Tempo Timer.md'));

console.log(results.join('\n'));
console.log(fails ? `\n${fails} of ${checks} checks failed` : `\nAll ${checks} checks passed`);
process.exit(fails ? 1 : 0);

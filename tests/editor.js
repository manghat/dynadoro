// Editor key checks: docs/OUTLINE.md "Interactions" and docs/handoff/08-editor.md. Runs against the real app loaded with ?test.
// A page is written with "|" where the caret is (and "^" for the other end of a selection); after the keys, the page
// text and the caret are compared the same way. Indentation is written as two spaces per level, as the page stores it.
(() => {
  const results = [];
  // ?only=keys or ?only=arrivals runs one half: blood-browser has a limit on how much one page may do.
  const only = new URLSearchParams(location.search).get('only');
  const frame = document.getElementById('app');
  frame.addEventListener('load', async () => {
    const W = frame.contentWindow, T = W.TempoTest, D = W.document;
    if (!T) return done([{ name: 'app exposes TempoTest with ?test', ok: false, detail: 'missing' }]);
    // Boot puts the caret at the end of the page 100ms in; let that happen before the first test places its own.
    await new Promise((r) => W.setTimeout(r, 250));
    const S = T.state(); let n = 0;
    const tick = () => new Promise((r) => { let done = false; const go = () => { if (!done) { done = true; W.setTimeout(r, 0); } }; W.requestAnimationFrame(go); W.setTimeout(go, 50); });
    const editor = () => T.editors.find((e) => e.ta.offsetParent !== null);
    // Page text with a "|" caret → { text, line, col } in page terms.
    const parse = (s) => {
      const t = s.replace(/[|^]/g, ''), lines = s.split('\n');
      const find = (ch) => { for (let i = 0; i < lines.length; i++) { const c = lines[i].replace(ch === '|' ? /\^/g : /\|/g, '').indexOf(ch); if (c >= 0) return [i, c]; } return null; };
      return { text: t, caret: find('|'), other: find('^') };
    };
    // The editor's view value and selection → page text with "|" (view tabs become the page's two spaces per level).
    const show = (d, ed) => {
      const m = ed.model(), v = m.value.split('\n'), pos = (p) => { let k = 0, s = 0; while (k < v.length - 1 && s + v[k].length + 1 <= p) { s += v[k].length + 1; k++; } return [k, p - s]; };
      const [k, c] = pos(m.back ? m.start : m.end);
      const tabs = (v[k].match(/^\t*/) || [''])[0].length;
      return { text: d.text, line: ed.view.vis[k] != null ? ed.view.vis[k] : 0, col: c < tabs ? c : c - tabs + (d.text.split('\n')[ed.view.vis[k] || 0].match(/^ */)[0].length), sel: m.start !== m.end };
    };
    async function setup(kind, s, extra = {}) {
      const p = parse(s);
      const d = Object.assign({ id: 'ed' + n++, kind, name: 'Keys ' + n, text: p.text, progress: {}, folded: {}, zoom: null, created: 0, updated: 0, file: null, meta: [] }, extra);
      S.docs.push(d); T.select(d.id); await tick();
      const ed = editor(); ed.refresh(); ed.ta.focus();
      const lineStart = (k) => { const v = ed.model().value.split('\n'); let s0 = 0; for (let i = 0; i < k; i++) s0 += v[i].length + 1; return s0; };
      const at = ([f, col]) => { const k = ed.view.vis.indexOf(f), raw = d.text.split('\n')[f], lead = raw.match(/^ */)[0].length, vt = ed.model().value.split('\n')[k].match(/^\t*/)[0].length; return lineStart(k) + vt + (col - lead); };
      if (p.caret) { const a = at(p.caret); ed.select(p.other ? at(p.other) : a, a); }
      await tick();
      return { d, ed };
    }
    const KEYS = { Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Home: 'Home', End: 'End', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Esc: 'Escape' };
    // "⌘⇧Enter", "⌥⇧Down", "a" (a typed character), "Backspace"…
    async function press(ed, combo) {
      const meta = combo.includes('⌘'), shift = combo.includes('⇧'), alt = combo.includes('⌥'), name = combo.replace(/[⌘⇧⌥]/g, '');
      const key = KEYS[name] || name, code = name === '.' ? 'Period' : name.length === 1 ? 'Key' + name.toUpperCase() : key;
      const ev = new W.KeyboardEvent('keydown', { key, code, metaKey: meta, shiftKey: shift, altKey: alt, bubbles: true, cancelable: true });
      const go = ed.ta.dispatchEvent(ev);
      if (go && !meta) {
        const type = key.length === 1 ? 'insertText' : key === 'Enter' ? 'insertParagraph' : key === 'Backspace' ? 'deleteContentBackward' : key === 'Delete' ? 'deleteContentForward' : null;
        if (type) ed.ta.dispatchEvent(new W.InputEvent('beforeinput', { inputType: type, data: type === 'insertText' ? key : null, bubbles: true, cancelable: true }));
      }
      await tick();
    }
    const typeText = async (ed, s) => { for (const ch of s) await press(ed, ch); };
    async function check(name, kind, before, keys, after, opts = {}) {
      if (only === 'arrivals') return;
      try {
        const { d, ed } = await setup(kind, before, opts.doc);
        for (const k of keys) { if (typeof k === 'function') await k(ed, d); else if (k.startsWith('type:')) await typeText(ed, k.slice(5)); else await press(ed, k); }
        const want = parse(after), got = show(d, ed), fails = [];
        if (got.text !== want.text) fails.push(`text:\n${JSON.stringify(got.text)}\nwant\n${JSON.stringify(want.text)}`);
        if (want.caret && (got.line !== want.caret[0] || got.col !== want.caret[1])) fails.push(`caret at line ${got.line} col ${got.col}, want line ${want.caret[0]} col ${want.caret[1]}`);
        if (opts.also) { const x = opts.also(d, ed, D); if (x) fails.push(x); }
        results.push({ name, ok: !fails.length, detail: fails.join('\n') });
      } catch (e) { results.push({ name, ok: false, detail: String(e && e.stack || e) }); }
    }

    // ─── Typing and Enter ───
    await check('typing inserts at the caret', 'project', 'Launch - 2\n  Wri|te copy', ['type:xy'], 'Launch - 2\n  Wrixy|te copy');
    await check('Enter mid-line splits and keeps the depth', 'project', 'Launch\n  Write| copy - 2', ['Enter'], 'Launch\n  Write\n  |copy - 2');
    await check('Enter at the very start inserts a line above and keeps the caret on the text', 'project', 'Launch\n  |Copy - 2', ['Enter'], 'Launch\n  \n  |Copy - 2');
    await check('Enter at the end of an open parent makes its first child', 'project', 'Launch|\n  Copy - 2', ['Enter'], 'Launch\n  |\n  Copy - 2');
    await check('Enter on an empty indented line steps it out', 'project', 'Launch\n  Copy - 2\n  |', ['Enter'], 'Launch\n  Copy - 2\n|');
    // ─── Backspace and Delete ───
    await check('Backspace at the start of an indented line joins the line above straight away (Dynalist)', 'project', 'A\n  |B', ['Backspace'], 'A|B');
    await check('Backspace at the left edge joins the line above', 'project', 'A\n|B', ['Backspace'], 'A|B');
    await check('Backspace on an empty line removes it and lands at the end of the line above', 'project', 'One - 1\n  two\n  |\nThree - 1', ['Backspace'], 'One - 1\n  two|\nThree - 1');
    await check('Backspace inside the text deletes one character', 'project', 'Wri|te', ['Backspace'], 'Wr|te');
    await check('Delete at the end of a line joins the next (its indentation goes)', 'project', 'A|\n  b', ['Delete'], 'A|b');
    await check('Backspace with a selection across lines deletes it', 'project', 'Al^pha\nBe|ta', ['Backspace'], 'Al|ta');
    // ─── Home / ⌘← ───
    await check('⌘← goes to where the text starts, not before the indentation', 'project', 'A\n    deep no|te', ['⌘Left'], 'A\n    |deep note');
    await check('⌘← on a checked line goes after the ✓, then before it', 'project', '✓ Outli|ne - 2', ['⌘Left'], '✓ |Outline - 2');
    await check('⌘← twice on a checked line goes before the ✓', 'project', '✓ Outli|ne - 2', ['⌘Left', '⌘Left'], '|✓ Outline - 2');
    await check('Home does what ⌘← does', 'project', 'A\n  b|c', ['Home'], 'A\n  |bc');
    await check('⇧⌘← selects to the start of the text', 'project', 'A\n  bc|d', ['⌘⇧Left'], 'A\n  |bcd', { also: (d, ed) => (ed.model().start === ed.model().end ? 'expected a selection' : '') });
    // ─── Tab ───
    await check('Tab after a name types " - "', 'project', 'Research|', ['Tab'], 'Research - |');
    await check('Tab again straight away indents instead', 'project', 'A - 1\nResearch|', ['Tab', 'Tab'], 'A - 1\n  Research|');
    await check('⌥Tab always indents', 'project', 'A - 1\nRese|arch', ['⌥Tab'], 'A - 1\n  Rese|arch');
    await check('⇧Tab outdents the line and its children', 'project', 'A\n  B|\n    c - 1', ['⇧Tab'], 'A\nB|\n  c - 1');
    await check('Tab on a selection indents every line', 'project', 'A - 1\nB^ - 1\nC| - 1', ['⌥Tab'], 'A - 1\n  B - 1\n  C| - 1');
    // ─── Moving, checking, zoom ───
    await check('⌥⇧↓ moves the line with its children and keeps the caret on the same character', 'project', 'A|a - 1\n  x\nB - 1', ['⌥⇧Down'], 'B - 1\nA|a - 1\n  x');
    await check('⌥⇧↑ moves it back', 'project', 'B - 1\nA|a - 1\n  x', ['⌥⇧Up'], 'A|a - 1\n  x\nB - 1');
    await check('⌘⇧↵ checks a line off', 'project', 'Wri|te - 2', ['⌘⇧Enter'], '✓ Wri|te - 2');
    await check('⌘⇧↵ again unchecks it', 'project', '✓ Wri|te - 2', ['⌘⇧Enter'], 'Wri|te - 2');
    await check('⌘. zooms into the line, ⌘[ (Back) returns to the page, caret where it was', 'project', 'Launch|\n  Copy - 2', ['⌘.', async (ed, d) => { if (d.zoom !== 'launch') throw new Error('not zoomed: ' + d.zoom); }, '⌘['], 'Launch|\n  Copy - 2', { also: (d) => (d.zoom ? 'still zoomed' : '') });
    await check('⌘⇧. goes up a level, to the line you were in', 'project', 'Launch|\n  Copy - 2', ['⌘.', '⌘⇧.'], 'Launch|\n  Copy - 2', { also: (d) => (d.zoom ? 'still zoomed' : '') });
    // ─── Sublines (docs/PRODUCT.md, "Sublines"): a line `//> …` right under its item ───
    const paste = (text) => async (ed) => { const dt = new W.DataTransfer(); dt.setData('text/plain', text); ed.ta.dispatchEvent(new W.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); await tick(); };
    const fold = { doc: { folded: { launch: true } } }, zoomed = { doc: { zoom: 'launch' } };
    await check('⇧↵ on an item makes a subline', 'plan', 'Co|py - 20\nNext - 5', ['⇧Enter', 'type:call Sam - 20'], 'Copy - 20\n  //> call Sam - 20|\nNext - 5', { also: (d) => (T.planSnapshot(d).length === 2 ? '' : 'the subline counts') });
    await check('⇧↵ goes to the subline there is', 'plan', 'Co|py - 20\n  //> one\n  //> two\nNext - 5', ['⇧Enter'], 'Copy - 20\n  //> one\n  //> two|\nNext - 5');
    await check('⇧↵ in a subline goes back to its item', 'plan', 'Copy - 20\n  //> o|ne\nNext - 5', ['⇧Enter'], 'Copy - 20|\n  //> one\nNext - 5');
    await check('⇧↵ on a nested item', 'project', 'A\n  B| - 1\n  C - 1', ['⇧Enter', 'type:x'], 'A\n  B - 1\n    //> x|\n  C - 1');
    await check('⇧↵ on a blank line is Enter', 'plan', 'A\n|', ['⇧Enter'], 'A\n\n|');
    await check('⇧↵ in a code block is Enter', 'plan', '```\nab|\n```', ['⇧Enter'], '```\nab\n|\n```');
    await check('⇧↵ on a folded item puts the subline above what is folded', 'project', 'Launch|\n  Copy - 2\nOther - 1', ['⇧Enter', 'type:x'], 'Launch\n  //> x|\n  Copy - 2\nOther - 1', fold);
    await check('⌘Z takes back making a subline in one step', 'plan', 'Copy| - 20', ['⇧Enter', '⌘z'], 'Copy| - 20');
    await check('Enter in a subline opens the next line', 'plan', 'Copy - 20\n  //> one|\nNext', ['Enter', 'type:x'], 'Copy - 20\n  //> one\nx|\nNext');
    await check('Enter in the middle of a subline leaves its words alone', 'plan', 'Copy - 20\n  //> one| two\n  //> three\nNext', ['Enter', 'type:x'], 'Copy - 20\n  //> one two\n  //> three\nx|\nNext');
    await check('Enter in a subline, one undo', 'plan', 'Copy - 20\n  //> on|e\nNext', ['Enter', '⌘z'], 'Copy - 20\n  //> on|e\nNext');
    await check('Enter in a parent\'s subline makes its first child', 'project', 'Launch\n  //> a|\n  Copy - 2', ['Enter', 'type:x'], 'Launch\n  //> a\n  x|\n  Copy - 2');
    await check('Enter in a folded item\'s subline opens a line after it', 'project', 'Launch\n  //> a|\n  Copy - 2\nOther', ['Enter', 'type:x'], 'Launch\n  //> a\n  Copy - 2\nx|\nOther', fold);
    await check('Enter in the zoomed item\'s subline writes inside', 'project', 'Launch\n  //> a|\n  Copy - 2\nAfter', ['Enter', 'type:x'], 'Launch\n  //> a\n  x|\n  Copy - 2\nAfter', zoomed);
    await check('Enter in the zoomed item\'s only subline writes inside', 'project', 'Launch\n  //> a|\nAfter', ['Enter', 'type:x'], 'Launch\n  //> a\n  x|\nAfter', zoomed);
    await check('Enter on an empty last subline opens the next line', 'plan', 'Copy - 20\n  //> one\n  //> |\nNext', ['Enter'], 'Copy - 20\n  //> one\n|\nNext');
    await check('… and ⌘Z takes that back in one step', 'plan', 'Copy - 20\n  //> one\n  //> |\nNext', ['Enter', '⌘z'], 'Copy - 20\n  //> one\n  //> |\nNext');
    await check('… on a parent, its first child', 'project', 'Launch\n  //> |\n  Copy - 2', ['Enter', 'type:x'], 'Launch\n  x|\n  Copy - 2');
    await check('… on a folded parent, a line after it', 'project', 'Launch\n  //> |\n  Copy - 2\nOther', ['Enter', 'type:x'], 'Launch\n  Copy - 2\nx|\nOther', fold);
    await check('Enter at the end of an item goes after its sublines', 'plan', 'Copy - 20|\n  //> one\n  //> two\nNext', ['Enter', 'type:x'], 'Copy - 20\n  //> one\n  //> two\nx|\nNext');
    await check('Enter at the end of a parent: first child, after the subline', 'project', 'Launch|\n  //> one\n  Copy - 2', ['Enter', 'type:x'], 'Launch\n  //> one\n  x|\n  Copy - 2');
    await check('Enter on a folded parent with a subline', 'project', 'Launch|\n  //> one\n  Copy - 2\nOther', ['Enter', 'type:x'], 'Launch\n  //> one\n  Copy - 2\nx|\nOther', fold);
    await check('Backspace in an empty subline removes it', 'plan', 'Copy - 20\n  //> |\nNext', ['Backspace'], 'Copy - 20|\nNext');
    await check('… on a folded item too', 'project', 'Launch\n  //> |\n  Copy - 2', ['Backspace'], 'Launch|\n  Copy - 2', fold);
    await check('Backspace at the start of a subline never joins it to the item', 'plan', 'Copy - 20\n  //> |one', ['Backspace'], 'Copy - 20|\n  //> one');
    await check('Backspace joins two sublines', 'plan', 'Copy - 20\n  //> one\n  //> |two', ['Backspace'], 'Copy - 20\n  //> one|two');
    await check('Backspace at the start of the next item leaves the subline alone', 'plan', 'Copy - 20\n  //> one\n|Next', ['Backspace'], 'Copy - 20\n  //> one|\nNext');
    await check('⌥⌫ at the start of a subline', 'plan', 'Copy - 20\n  //> |one', [async (ed) => { ed.ta.dispatchEvent(new W.InputEvent('beforeinput', { inputType: 'deleteWordBackward', bubbles: true, cancelable: true })); await tick(); }], 'Copy - 20|\n  //> one');
    await check('Delete at the end of an item leaves its subline alone', 'plan', 'Copy - 20|\n  //> one', ['Delete'], 'Copy - 20|\n  //> one');
    await check('Delete at the end of an item removes an empty subline', 'plan', 'Copy - 20|\n  //> \nNext', ['Delete'], 'Copy - 20|\nNext');
    await check('Tab in a subline indents its item', 'plan', 'A\nB - 5\n  //> o|ne', ['Tab'], 'A\n  B - 5\n    //> o|ne');
    await check('⇧Tab too', 'plan', 'A\n  B - 5\n    //> o|ne', ['⇧Tab'], 'A\nB - 5\n  //> o|ne');
    await check('⌥⇧↓ from a subline moves the item', 'plan', 'A - 5\n  //> o|ne\nB - 5\n  //> b', ['⌥⇧Down'], 'B - 5\n  //> b\nA - 5\n  //> o|ne');
    await check('⌘⇧↵ from a subline checks the item', 'plan', 'A - 5\n  //> o|ne', ['⌘⇧Enter'], '✓ A - 5\n  //> o|ne');
    await check('⌘← goes to where the words start', 'plan', 'A - 5\n  //> one|', ['⌘Left'], 'A - 5\n  //> |one');
    await check('Pasting lines into a subline keeps them in it', 'plan', 'A - 5\n  //> x|\nB', [paste('one\n- two - 20\n\nthree')], 'A - 5\n  //> xone\n  //> - two - 20\n  //> three|\nB');
    await check('Pasting an item with its subline', 'plan', 'A - 5\n|', [paste('B - 5\n  //> note')], 'A - 5\nB - 5\n  //> note|');
    await check('⌘. in a subline opens its item, the subline under the heading', 'project', 'Launch\n  //> o|ne\n  Copy - 2', ['⌘.'], 'Launch\n  //> one|\n  Copy - 2', { also: (d, ed) => (d.zoom === 'launch' && ed.view.vis.join() === '1,2' ? '' : `${d.zoom} ${ed.view.vis}`) });
    await check('Tab in the zoomed item\'s subline does nothing', 'project', 'X\nLaunch\n  //> o|ne\n  Copy - 2', ['Tab'], 'X\nLaunch\n  //> o|ne\n  Copy - 2', zoomed);
    await check('Backspace in the zoomed item\'s empty subline removes it', 'project', 'Launch\n  //> |\n  Copy - 2', ['Backspace'], 'Launch\n  Copy - 2', zoomed);
    await check('Enter on the zoomed item\'s empty subline writes the first line inside', 'project', 'Launch\n  //> |', ['Enter', 'type:Copy'], 'Launch\n  Copy|', zoomed);
    await check('⇧↵ in the zoomed heading', 'project', 'Launch\n  Copy| - 2', [async (ed) => { const t = [...D.querySelectorAll('.zc-title')].find((x) => x.offsetParent); t.focus(); t.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true })); await tick(); }, 'type:x'], 'Launch\n  //> x|\n  Copy - 2', zoomed);
    await check('The mark is never drawn, and a subline has no bullet and no answer', 'project', 'A\n  B| - 1\n    //> **one** - 20 #x\n  C - 1', [], 'A\n  B| - 1\n    //> **one** - 20 #x\n  C - 1', { also: (d, ed) => {
      const el = ed.ta.children[2], host = ed.ta.closest('.ledger');
      return el.textContent !== '**one** - 20 #x' ? el.textContent : !el.querySelector('.md-b') || !el.querySelector('.hl-tag') ? 'marks and tags' : host.querySelector('.lg-bul[data-k="2"], .ans-row[data-i="2"]') ? 'has a bullet or an answer' : host.querySelector('.lg-bul[data-k="1"].par') ? 'the item is a parent' : ''; } });
    await check('A `//> ` line in a code block is code', 'plan', '```\n//> x|\n```', [], '```\n//> x|\n```', { also: (d, ed) => (ed.ta.children[1].textContent === '//> x' ? '' : ed.ta.children[1].textContent) });
    await check('Hiding done takes the subline with its item', 'plan', '✓ A - 5\n  //> one\nB| - 5', [async (ed) => { S.settings.hideDone = true; ed.refresh(); await tick(); }], '✓ A - 5\n  //> one\nB| - 5', { also: (d, ed) => { const v = ed.view.vis.join(); S.settings.hideDone = false; ed.refresh(); return v === '2' ? '' : v; } });
    // ─── Undo ───
    await check('⌘Z undoes a run of typing in one step', 'project', 'Wri|te', ['type:abc', '⌘z'], 'Wri|te');
    await check('⌘Z after Tab then ⇧Tab undoes only the ⇧Tab', 'project', 'A - 1\nB| - 1', ['⌥Tab', '⇧Tab', '⌘z'], 'A - 1\n  B| - 1');
    await check('⌘⇧Z redoes', 'project', 'A - 1\nB| - 1', ['⌥Tab', '⌘z', '⌘⇧z'], 'A - 1\n  B| - 1');
    await check('⌘Z undoes Enter', 'project', 'Wri|te', ['Enter', '⌘z'], 'Wri|te');
    // ─── Folded and zoomed ───
    await check('Typing on a folded parent keeps its hidden children', 'project', 'Launch|\n  Copy - 2\nOther - 1', ['type:!'], 'Launch!|\n  Copy - 2\nOther - 1', { doc: { folded: { launch: true } } });
    await check('Backspace joining onto a folded parent keeps its children under it', 'project', 'Launch\n  Copy - 2\n|now', ['Backspace'], 'Launch|now\n  Copy - 2', { doc: { folded: { launch: true } } });
    await check('Editing a zoomed branch keeps the page around it', 'project', 'Before - 1\nLaunch\n  Co|py - 2\nAfter - 1', ['type:x'], 'Before - 1\nLaunch\n  Cox|py - 2\nAfter - 1', { doc: { zoom: 'launch' } });
    // ─── Hide done (⇧⌘H): done lines leave the view like a fold, and editing around them never loses them ───
    S.settings.hideDone = true;
    const shownLines = (n, extra) => (d, ed) => (ed.view.vis.length !== n ? `view shows ${ed.view.vis.length} lines, want ${n}` : extra ? extra(d, ed) : '');
    await check('Hide done leaves checked lines out of the view', 'project', 'A - 1|\n✓ B - 1\n  note\nC - 1', [], 'A - 1|\n✓ B - 1\n  note\nC - 1', { also: shownLines(2, (d, ed) => {
      const bar = ed.ta.closest('.ledger').nextElementSibling; return bar && bar.classList.contains('on') && /1 done/.test(bar.textContent) ? '' : 'no "1 done, hidden" under the page';
    }) });
    await check('Typing on the line above a hidden done line keeps it', 'project', 'A - 1|\n✓ B - 1\nC - 1', ['type:x'], 'A - 1x|\n✓ B - 1\nC - 1', { also: shownLines(2) });
    await check('Enter above a hidden done line puts the new line after it (it rides with the line above, as a fold does)', 'project', 'A - 1|\n✓ B - 1\nC - 1', ['Enter', 'type:n'], 'A - 1\n✓ B - 1\nn|\nC - 1', { also: shownLines(3) });
    await check('Enter on a parent whose steps are all done and hidden makes a step', 'project', 'Launch - 3|\n  ✓ Copy - 1\nOther - 1', ['Enter', 'type:n'], 'Launch - 3\n  ✓ Copy - 1\n  n|\nOther - 1');
    await check('A done first line in a zoom stays put when you type', 'project', 'Launch\n  ✓ a - 1\n  b| - 1\nAfter - 1', ['type:x'], 'Launch\n  ✓ a - 1\n  bx| - 1\nAfter - 1', { doc: { zoom: 'launch' }, also: shownLines(1) });
    await check('A page where everything is done shows everything', 'project', '✓ A - 1|\n✓ B - 1', [], '✓ A - 1|\n✓ B - 1', { also: shownLines(2) });
    await check('A line just checked off stays for a moment, then goes', 'project', 'A - 1\nB| - 1\nC - 1', ['⌘⇧Enter', async (ed) => {
      if (ed.view.vis.length !== 3) throw new Error('hidden straight away');
      await new Promise((r) => W.setTimeout(r, 2100)); await tick();
      if (ed.view.vis.length !== 2) throw new Error('still shown after the moment');
    }], 'A - 1\n✓ B - 1\nC - 1');
    S.settings.hideDone = false;
    // ─── Clipboard ───
    await check('Copy gives the page’s two-space indentation', 'project', '^A\n  b\n    c|', [async (ed) => {
      const dt = new W.DataTransfer(), ev = new W.ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true });
      ed.ta.dispatchEvent(ev); if (dt.getData('text/plain') !== 'A\n  b\n    c') throw new Error('copied ' + JSON.stringify(dt.getData('text/plain')));
    }], 'A\n  b\n    c|');
    await check('Paste keeps pasted indentation as structure', 'project', 'A\n|', [async (ed) => {
      const dt = new W.DataTransfer(); dt.setData('text/plain', '  b\n    c');
      ed.ta.dispatchEvent(new W.ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); await tick();
    }], 'A\n  b\n    c|');
    // ─── Links ───
    await check('A link shows as its label while the caret is elsewhere', 'project', 'Read [[Launch]] first|', [], 'Read [[Launch]] first|', { also: (d, ed) => { const t = ed.ta.children[0].innerText; return t === 'Read Launch first' ? '' : 'shown as ' + JSON.stringify(t); } });
    await check('Its brackets show while the caret is in it', 'project', 'Read [[Lau|nch]] first', [], 'Read [[Lau|nch]] first', { also: (d, ed) => { const t = ed.ta.children[0].innerText; return t === 'Read [[Launch]] first' ? '' : 'shown as ' + JSON.stringify(t); } });
    await check('A web link shows as its label', 'project', 'See [docs](https://example.com) now|', [], 'See [docs](https://example.com) now|', { also: (d, ed) => { const t = ed.ta.children[0].innerText; return t === 'See docs now' ? '' : 'shown as ' + JSON.stringify(t); } });
    // ─── Grab a number (docs/PRODUCT.md): a drag up or down on a line's number ───
    const wait = (ms) => new Promise((r) => W.setTimeout(r, ms));
    const mouse = (type, target, x, y, o) => target.dispatchEvent(new W.MouseEvent(type, { bubbles: true, cancelable: true, view: W, clientX: x, clientY: y, detail: 1, ...o }));
    // Presses the number on a view line, moves by dy in small steps, and (unless hold) lets go once it's still.
    const drag = (line, dy, { dx = 0, hold = false, shift = false } = {}) => async (ed) => {
      const el = ed.ta.children[line].querySelector('.hl-num'); if (!el) throw new Error('no number on line ' + line);
      const b = el.getBoundingClientRect(), x = b.left + 3, y = b.top + b.height / 2, n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 6));
      mouse('mousedown', el, x, y);
      for (let i = 1; i <= n; i++) { mouse('mousemove', W, x + dx * i / n, y + dy * i / n, { shiftKey: shift }); }
      await wait(100);
      if (!hold) { mouse('mouseup', W, x + dx, y + dy); await wait(500); if (D.querySelector('.dialing')) throw new Error('the dial stayed open'); }
    };
    const esc = async () => { D.activeElement.dispatchEvent(new W.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await tick(); mouse('mouseup', W, 0, 0); if (D.querySelector('.dialing')) throw new Error('Esc left the dial open'); };
    await check('Dragging a number up turns it in fives', 'plan', 'Email - 20|\nBuild - 30', [drag(0, -54)], 'Email - 35|\nBuild - 30');
    await check('Dragging it down stops at one minute', 'plan', 'Email - 10|', [drag(0, 400)], 'Email - 1|');
    await check('One ⌘Z puts the whole drag back', 'plan', 'Email - 20\nBuild - 30|', [drag(1, -72), '⌘z'], 'Email - 20\nBuild - 30');
    await check('Esc during a drag puts the number back', 'plan', 'Email - 20|', [drag(0, -72, { hold: true }), esc], 'Email - 20');
    await check('A drag keeps the undo steps from before it', 'plan', 'Email - 20|', ['type:5', '⌘z', drag(0, -36), '⌘z'], 'Email - 20');
    await check('A click on a number only places the caret', 'plan', 'Email - 20|', [drag(0, 0)], 'Email - 20', {});
    await check('A project number turns in whole pomodoros', 'project', 'Copy - 2|', [drag(0, -36)], 'Copy - 4|');
    // ─── Code blocks ───
    const fences = (want) => (d, ed) => {
      const got = [...ed.ta.querySelectorAll('.md-fence')].map((x) => { const c = W.getComputedStyle(x); return c.display !== 'none' && c.color !== 'rgba(0, 0, 0, 0)' ? 1 : 0; }).join('');
      return got === want ? '' : 'fences shown: ' + got + ', want ' + want;
    };
    await check('Code fences hide with the caret outside the block', 'project', 'a|\n```\nx\n```\n```two words\ny\n```', [], 'a|\n```\nx\n```\n```two words\ny\n```', { also: fences('0000') });
    await check('The caret inside a block shows its fences, not the next one\'s', 'project', 'a\n```\nx|\n```\n```two words\ny\n```', [], 'a\n```\nx|\n```\n```two words\ny\n```', { also: fences('1100') });
    // ─── A page as a link ───
    await check('A page survives the trip through a link, without its ticks', 'project', 'x|', [async () => {
      const text = '✓ Café <b>&\n  naïve 🚀 - 2\n```\n✓ code\n```', back = await T.unpackPage(await T.packPage({ kind: 'project', name: 'A “page”', text }));
      const got = JSON.stringify(back); if (!got.includes('Café <b>&') || !got.includes('naïve 🚀 - 2') || got.includes('✓ Café') || !got.includes('✓ code')) throw new Error(got);
    }], 'x|');
    await check('A damaged link is refused', 'project', 'x|', [async () => {
      for (const c of ['', '1', '1!!!', '1AAAA', '0bm90anNvbg', '9abc']) { let r = null; try { r = await T.unpackPage(c); } catch (e) { continue; } if (r && r.text != null) throw new Error('opened ' + c); }
    }], 'x|');
    // ─── Layout ───
    await check('A wrapped line hangs under its own text', 'project', 'Parent\n    a long note that goes on and on and on and on and on and on and on and on and on and on and on and on and on|', [], 'Parent\n    a long note that goes on and on and on and on and on and on and on and on and on and on and on and on and on|', { also: (d, ed) => {
      ed.ta.style.width = '260px'; const el = ed.ta.children[1], r = D.createRange(); r.selectNodeContents(el);
      const rects = [...r.getClientRects()], tops = [...new Set(rects.map((x) => Math.round(x.top)))];
      const rows = tops.map((t) => Math.min(...rects.filter((x) => Math.round(x.top) === t).map((x) => x.left))), lefts = [...new Set(rows.map(Math.round))];
      const out = rows.length < 2 ? 'did not wrap' : lefts.length !== 1 ? 'rows start at ' + lefts.join(', ') : '';
      ed.ta.style.width = ''; return out;
    } });
    // ─── An edit that arrives while something is selected ───
    // In the main window and in the menu bar panel. "[" and "]" are the selection ("[|": made backwards); "|" alone is a caret.
    const read = (s) => { const at = (ch) => s.slice(0, s.indexOf(ch)).replace(/[[\]|]/g, '').length, sel = s.includes('['); return { text: s.replace(/[[\]|]/g, ''), a: at(sel ? '[' : '|'), b: at(sel ? ']' : '|'), back: s.includes('[|') }; };
    const ARRIVE = [
      ['above', 'One - 5\nTwo [words] here', 'New\nOne - 5\nTwo words here', 'New\nOne - 5\nTwo [words] here'],
      ['below', 'One [five]\nTwo', 'One five\nTwo\nThree', 'One [five]\nTwo\nThree'],
      ['inside, on the line', 'Call [Sam tomorrow] - 5', 'Call Sam early tomorrow - 5', 'Call [Sam early tomorrow] - 5'],
      ['inside, a line between', 'O[ne\nTw]o', 'One\nNew\nTwo', 'O[ne\nNew\nTw]o'],
      ['on the same line, before', 'Call [Sam]', '✓ Call Sam', '✓ Call [Sam]'],
      ['right before it', '[Call Sam]\nTwo', '✓ Call Sam\nTwo', '✓ [Call Sam]\nTwo'],
      ['right after it', 'Call [Sam]\nTwo', 'Call Sam - 25\nTwo', 'Call [Sam] - 25\nTwo'],
      ['above, selected backwards', 'One\nTwo [|words] here', 'New\nOne\nTwo words here', 'New\nOne\nTwo [|words] here'],
      ['the whole page selected, a line added at the end', '[One\nTwo]', 'One\nTwo\nTheirs', '[One\nTwo]\nTheirs'],
      ['its line deleted: a caret, and no other words selected', 'One\n[Two words]\nBuy milk', 'One\nBuy milk', 'One\n|Buy milk'],
      ['a plain caret, a line above', 'One\nTw|o', 'New\nOne\nTwo', 'New\nOne\nTw|o', 'device'],
    ];
    async function arrivals(W, where) {
      const T = W.TempoTest, tick = () => new Promise((r) => W.setTimeout(r, 60)); let n = 0;
      const page = (id) => T.state().docs.find((d) => d.id === id);
      const open = async (from) => {
        const id = `arr-${where}-${n++}`;
        T.state().docs.push({ id, kind: 'project', name: id, text: from.text, progress: {}, folded: {}, zoom: null, created: 0, updated: 0, file: null, meta: [] });
        T.select(id); await tick();
        const ed = T.editors.find((e) => e.docId === id); W.focus(); ed.ta.focus(); ed.select(...(from.back ? [from.b, from.a] : [from.a, from.b])); await tick();
        return { id, ed };
      };
      const arrive = (way, id, text) => { if (way === 'device') return T.arrive(id, text); W.Tempo.flush(); /* what this window hasn't saved yet would win */ const s = JSON.parse(JSON.stringify(T.state())); s.docs.find((d) => d.id === id).text = text; W.Tempo.external(s); };
      for (const way of ['device', 'window']) {
        for (const [name, before, to, after, only] of ARRIVE) {
          if (only && only !== way) continue;
          const want = read(after), { id, ed } = await open(read(before)), fails = [];
          arrive(way, id, to); await tick();
          const m = ed.model(), got = JSON.stringify([m.value, m.start, m.end, m.back]), wish = JSON.stringify([want.text, want.a, want.b, want.back]);
          if (got !== wish) fails.push(`got ${got}, want ${wish}`);
          else if (want.a !== want.b) {
            const shown = String(W.getSelection()).replace(/\n+/g, '\n'); if (shown !== want.text.slice(want.a, want.b)) fails.push(`the page shows ${JSON.stringify(shown)} selected`);
            ed.ta.dispatchEvent(new W.InputEvent('beforeinput', { inputType: 'insertText', data: 'X', bubbles: true, cancelable: true })); await tick();
            const typed = want.text.slice(0, want.a) + 'X' + want.text.slice(want.b); if (page(id).text !== typed) fails.push(`typing over it gave ${JSON.stringify(page(id).text)}`);
          }
          results.push({ name: `${where}, from another ${way}: ${name}`, ok: !fails.length, detail: fails.join('\n') });
        }
        const { id, ed } = await open(read('One\nTwo [words]')), look = () => JSON.stringify([ed.ta.textContent, String(W.getSelection())]), was = look();
        ed.ta.dispatchEvent(new W.CompositionEvent('compositionstart', { bubbles: true })); arrive(way, id, 'New\nOne\nTwo words'); await tick();
        results.push({ name: `${where}, from another ${way}: nothing on the page moves while a word is being composed`, ok: look() === was, detail: look() === was ? '' : `${was} became ${look()}` });
        ed.ta.dispatchEvent(new W.CompositionEvent('compositionend', { bubbles: true })); await tick();
      }
    }
    if (only === 'keys') return done(results);
    await arrivals(W, 'Window');
    const pop = document.createElement('iframe'); pop.src = '../web/?view=pop&test'; pop.style.width = '360px';
    const up = new Promise((r) => pop.addEventListener('load', r)); document.body.append(pop); await up; await new Promise((r) => setTimeout(r, 400));
    await arrivals(pop.contentWindow, 'Panel');
    done(results);
  });
  function done(res) {
    window.__results = res;
    const ok = res.filter((r) => r.ok).length;
    document.getElementById('sum').textContent = `${ok} of ${res.length} pass`;
    document.getElementById('out').innerHTML = res.map((r) => `<tr><td class="${r.ok ? 'ok' : 'bad'}">${r.ok ? '✓' : '✗'}</td><td>${r.name}${r.detail ? `<br><code>${r.detail.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</code>` : ''}</td></tr>`).join('');
  }
})();

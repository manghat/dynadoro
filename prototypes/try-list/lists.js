// THE LISTS. Every word a person reads in a list is here; each experience in this prototype reads this file.
// `typed` text goes in backticks, {keys} in braces. phone: the words on a phone (null: not on a phone).
// done: when it ticks. mac / web: where the app would know (docs/handoff/30-try-list.REPORT.md, section 5).
// Words changed on the Lists page are kept in this browser and laid over these (finalLists).
const TRY_LISTS = [
  { id: 'day', title: 'Things to try', where: 'Mac app, web app, phone', status: 'Decided by the owner, 1 Jan 2027',
    when: 'The first launch, when there are no pages from before. Opens by itself.',
    items: [
      { id: 'write', words: 'Write something you’ll do today, like `Reply to Sam - 10`', phone: 'Write a line, like `Reply to Sam`, then tap `- length`', done: 'The page gains a line with a length, once typing has paused', mac: 'onDocText, after the 1.2s pause', web: 'editor/controller.ts, where it dispatches "text"' },
      { id: 'start', words: 'With the caret on it, press {⌘↵} to start', phone: 'Tap Start', done: 'A run starts, from anywhere', mac: 'afterStart', web: 'told(): start, startStep' },
      { id: 'done', words: 'Check it off before its time is up: {⌘D}', phone: 'Swipe a line right to check it off', done: 'Mac and web: a win is counted. Phone: a right swipe checks a line', mac: 'winTally', web: 'told(): done, or check on the running line. Phone: editor/gestures.ts' },
      { id: 'turn', words: 'Press on a number and drag up or down', phone: 'Hold a number, then slide up or down', done: 'A drag changed the number', mac: 'endDial, if it moved', web: 'editor/dial.ts close(), if it moved' },
      { id: 'panel', words: 'Close this window, then press {⌃⌥Space}', phone: null, macOnly: true, done: 'The menu bar panel opens. Mac app only: leave it out on the web', mac: 'Tempo.command popShown', web: '' },
      { id: 'left', words: null, phone: 'Swipe a line left for more', done: 'A left swipe opens the line’s buttons', mac: '', web: 'editor/gestures.ts, where the swipe stays open' },
    ] },
  { id: 'project', title: 'Things to try in a project', where: 'Mac app, web app, phone', status: 'Proposed',
    when: 'A visit to a project, once the first list is finished or put away. Opens by itself for someone new.',
    items: [
      { id: 'split', words: 'Give a step more than 4, like `Build - 5`, then click `split`', phone: 'Indent a line to make it a step of the one above', done: 'A step gets a step under it, by split or by indenting', mac: 'splitTask, indentOp', web: 'told(): split; editor/commands.ts indent' },
      { id: 'dot', words: 'Click a dot to log a pomodoro', phone: 'Tap a line, then a dot, to log a pomodoro', done: 'A dot is logged by hand', mac: 'the .dot click', web: 'told(): logPomodoro' },
      { id: 'plan', words: 'Plan a step for today: {⇧⌘T}', phone: 'Swipe a step left, then Plan for', done: 'A step lands on one of the lists', mac: 'planFor, where it succeeds', web: 'told(): planFor' },
      { id: 'open', words: 'Click the bullet beside a line to open it. {⌘[} comes back', phone: 'Tap the bullet beside a line to open it', done: 'A person opens a line', mac: 'openLine', web: 'told(): zoom, with a key' },
    ] },
  { id: 'gestures', title: 'Things to try on a phone', where: 'Phone only', status: 'Proposed',
    when: 'The first visit on a phone by someone whose account already has pages. Opens by itself.',
    items: [
      { id: 'done', words: null, phone: 'Swipe a line right to check it off', done: 'A right swipe checks a line', mac: '', web: 'editor/gestures.ts' },
      { id: 'left', words: null, phone: 'Swipe a line left for more', done: 'A left swipe opens the line’s buttons', mac: '', web: 'editor/gestures.ts' },
      { id: 'turn', words: null, phone: 'Hold a number, then slide up or down', done: 'A slide changed the number', mac: '', web: 'editor/dial.ts close(), if it moved' },
    ] },
  { id: 'folders', title: 'Things to try with many pages', offer: 'New: folders for your pages.', where: 'Mac app, until the web app has folders', status: 'Proposed',
    when: 'The eighth page opens it. Someone updating gets the one-line offer instead, if they have eight pages or more.',
    items: [
      { id: 'jump', words: 'Jump to a page: {⌘J} and a few letters', phone: null, done: 'A page is opened from the jump box', mac: 'goHit', web: '' },
      { id: 'folder', words: 'Make a folder: {⌥⌘N}', phone: null, done: 'There is a new folder', mac: 'addFolder', web: '' },
      { id: 'into', words: 'Drag a page into it', phone: null, done: 'A page moves into a folder', mac: 'sideOp, from placeNodes', web: '' },
      { id: 'pin', words: 'Drag a page to the top to pin it', phone: null, done: 'A page is pinned by hand', mac: 'setPins', web: '' },
    ] },
  { id: 'dates', title: 'Things to try with dates', offer: 'New: dates.', where: 'Everywhere dates ship', status: 'Proposed. Ships with dates, and waits for how dates are written to be settled',
    when: 'The first `!` typed opens it. Before that, the one-line offer: to someone updating, and to someone new once their project list is finished or put away.',
    items: [
      { id: 'type', words: 'Put the caret on a line, type `!`, then `wed`', phone: null, done: 'A day is kept on a line', mac: 'new', web: 'new' },
      { id: 'by', words: 'Type `!by 20 jan` for a deadline', phone: null, done: 'A deadline is kept', mac: 'new', web: 'new' },
      { id: 'many', words: '{⇧↓} over a few lines, then `!`', phone: null, done: 'One date is kept on several lines', mac: 'new', web: 'new' },
      { id: 'turn', words: 'Press on a date and drag up or down', phone: null, done: 'A drag changed a date', mac: 'new', web: 'new' },
    ] },
  { id: 'ahead', title: 'Things to try in Ahead', where: 'Wherever Ahead ships', status: 'A list of its own is decided; the words wait for the view',
    when: 'The first visit to Ahead.',
    items: [
      { id: 'drag', words: 'Drag a step to another day', phone: null, done: 'A step’s day changes here', mac: 'new', web: 'new' },
      { id: 'flag', words: 'Drag a flag to another day', phone: null, only: 'runway', done: 'A deadline moves. Runway only', mac: 'new', web: 'new' },
      { id: 'lay', words: 'Lay out a whole project', phone: null, done: 'The suggested days are kept', mac: 'new', web: 'new' },
    ] },
];
// Your changes: { 'day.write.words': 'text', 'day.panel.off': true, 'day.title': 'text' }
function tryEdits() { try { return JSON.parse(window.__words !== undefined ? window.__words : localStorage.getItem('try-list.words')) || {}; } catch (e) { return {}; } }
function finalLists() {
  const ed = tryEdits(), over = (k, v) => (ed[k] != null ? ed[k] : v);
  return TRY_LISTS.map((l) => ({ ...l, title: over(`${l.id}.title`, l.title), offer: l.offer && over(`${l.id}.offer`, l.offer),
    items: l.items.map((i) => ({ ...i, off: !!ed[`${l.id}.${i.id}.off`], words: i.words && over(`${l.id}.${i.id}.words`, i.words), phone: i.phone && over(`${l.id}.${i.id}.phone`, i.phone) })) }));
}
const tryHTML = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\{([^}]+)\}/g, '<kbd>$1</kbd>');

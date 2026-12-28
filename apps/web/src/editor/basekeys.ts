// The keys any text field has: moving, selecting, deleting. CodeMirror's `standardKeymap` without the ones commands.ts
// always handles itself (Enter, Home, End, ⌘←, ⌘→, ⌘⌫), and with our own one-character delete. Those left out are what
// bring in its language and syntax tree packages, which a page of plain text has no use for.
import {
  cursorCharLeft, cursorCharRight, cursorDocEnd, cursorDocStart, cursorGroupLeft, cursorGroupRight, cursorLineDown, cursorLineEnd, cursorLineStart, cursorLineUp, cursorPageDown, cursorPageUp,
  deleteGroupBackward, deleteGroupForward, deleteLineBoundaryForward, deleteToLineEnd,
  selectAll, selectCharLeft, selectCharRight, selectDocEnd, selectDocStart, selectGroupLeft, selectGroupRight, selectLineDown, selectLineEnd, selectLineStart, selectLineUp, selectPageDown, selectPageUp, splitLine, transposeChars,
} from "@codemirror/commands";
import { findClusterBreak } from "@codemirror/state";
import type { EditorView, KeyBinding } from "@codemirror/view";

/** Deletes the selection, or the character (a whole emoji, a letter with its accents) before or after the caret. */
export function deleteChar(v: EditorView, forward: boolean): boolean {
  const { state } = v, s = state.selection.main, l = state.doc.lineAt(s.head); let { from, to } = s;
  if (s.empty) {
    let at = l.from + findClusterBreak(l.text, s.head - l.from, forward, forward);
    if (at === s.head) at += forward ? 1 : -1;
    // An emoji's invisible "in colour" mark goes with it.
    else if (!forward && /[\ufe00-\ufe0f]/.test(state.sliceDoc(at, s.head))) at = l.from + findClusterBreak(l.text, at - l.from, false, false);
    from = Math.max(0, Math.min(from, at)); to = Math.min(state.doc.length, Math.max(to, at));
  }
  if (from === to) return false;
  v.dispatch({ changes: { from, to }, selection: { anchor: from }, scrollIntoView: true, userEvent: s.empty ? (forward ? "delete.forward" : "delete.backward") : "delete.selection" });
  return true;
}
const back = (v: EditorView) => deleteChar(v, false), ahead = (v: EditorView) => deleteChar(v, true);

export const baseKeys: KeyBinding[] = [
  { key: "ArrowLeft", run: cursorCharLeft, shift: selectCharLeft, preventDefault: true },
  { key: "ArrowRight", run: cursorCharRight, shift: selectCharRight, preventDefault: true },
  { key: "Mod-ArrowLeft", mac: "Alt-ArrowLeft", run: cursorGroupLeft, shift: selectGroupLeft, preventDefault: true },
  { key: "Mod-ArrowRight", mac: "Alt-ArrowRight", run: cursorGroupRight, shift: selectGroupRight, preventDefault: true },
  { key: "ArrowUp", run: cursorLineUp, shift: selectLineUp, preventDefault: true },
  { key: "ArrowDown", run: cursorLineDown, shift: selectLineDown, preventDefault: true },
  { mac: "Cmd-ArrowUp", run: cursorDocStart, shift: selectDocStart }, { mac: "Cmd-ArrowDown", run: cursorDocEnd, shift: selectDocEnd },
  { mac: "Ctrl-ArrowUp", run: cursorPageUp, shift: selectPageUp }, { mac: "Ctrl-ArrowDown", run: cursorPageDown, shift: selectPageDown },
  { key: "PageUp", run: cursorPageUp, shift: selectPageUp }, { key: "PageDown", run: cursorPageDown, shift: selectPageDown },
  { key: "Mod-Home", run: cursorDocStart, shift: selectDocStart }, { key: "Mod-End", run: cursorDocEnd, shift: selectDocEnd },
  { key: "Mod-a", run: selectAll },
  { key: "Backspace", run: back, shift: back, preventDefault: true }, { key: "Delete", run: ahead, preventDefault: true },
  { key: "Mod-Backspace", mac: "Alt-Backspace", run: deleteGroupBackward, preventDefault: true },
  { key: "Mod-Delete", mac: "Alt-Delete", run: deleteGroupForward, preventDefault: true },
  { mac: "Mod-Delete", run: deleteLineBoundaryForward, preventDefault: true },
  // The ones every Mac text field has.
  { mac: "Ctrl-b", run: cursorCharLeft, shift: selectCharLeft, preventDefault: true }, { mac: "Ctrl-f", run: cursorCharRight, shift: selectCharRight },
  { mac: "Ctrl-p", run: cursorLineUp, shift: selectLineUp }, { mac: "Ctrl-n", run: cursorLineDown, shift: selectLineDown },
  { mac: "Ctrl-a", run: cursorLineStart, shift: selectLineStart }, { mac: "Ctrl-e", run: cursorLineEnd, shift: selectLineEnd },
  { mac: "Ctrl-d", run: ahead }, { mac: "Ctrl-h", run: back }, { mac: "Ctrl-k", run: deleteToLineEnd }, { mac: "Ctrl-Alt-h", run: deleteGroupBackward },
  { mac: "Ctrl-o", run: splitLine }, { mac: "Ctrl-t", run: transposeChars }, { mac: "Ctrl-v", run: cursorPageDown },
];

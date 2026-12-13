'use strict';
// VS Code–style editing for a <textarea>: auto-closing brackets/quotes, type-over,
// smart Enter indentation, pair-aware Backspace, Tab / Shift+Tab block indent.
// All edits go through execCommand('insertText') so native undo/redo (Ctrl+Z / Ctrl+Y) keeps working.

(function () {
  const PAIRS = { '{': '}', '[': ']', '(': ')', '"': '"' };
  const OPENERS = '{[(';
  const CLOSERS = '}])';
  const INDENT = '  ';

  const lineStartOf = (v, pos) => v.lastIndexOf('\n', pos - 1) + 1;
  const lineEndOf = (v, pos) => {
    const i = v.indexOf('\n', pos);
    return i === -1 ? v.length : i;
  };

  function insert(ta, text, selStart, selEnd) {
    document.execCommand('insertText', false, text);
    if (selStart != null) ta.setSelectionRange(selStart, selEnd ?? selStart);
  }
  function replaceRange(ta, from, to, text, selStart, selEnd) {
    ta.setSelectionRange(from, to);
    insert(ta, text, selStart, selEnd);
  }
  // Auto-close only when the next char is "empty-ish" (like VS Code's default).
  const canAutoClose = (next) => next === undefined || /[\s,:\]})]/.test(next);

  function attachCodeEditor(ta, isEnabled = () => true) {
    ta.addEventListener('keydown', (e) => {
      if (!isEnabled() || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;

      const v = ta.value;
      const s = ta.selectionStart;
      const end = ta.selectionEnd;
      const hasSel = s !== end;
      const before = v[s - 1];
      const after = v[s];
      const ls = lineStartOf(v, s);
      const linePrefix = v.slice(ls, s);
      const indent = linePrefix.match(/^[ \t]*/)[0];

      /* ---- Tab / Shift+Tab ---- */
      if (e.key === 'Tab') {
        e.preventDefault();
        const multiLine = hasSel && v.slice(s, end).includes('\n');
        if (!multiLine && !e.shiftKey) {
          insert(ta, INDENT);
          return;
        }
        // Block (un)indent every selected line.
        let blockEnd = end;
        if (hasSel && v[end - 1] === '\n') blockEnd = end - 1; // selection ending at line start
        const from = ls;
        const to = lineEndOf(v, blockEnd);
        const lines = v.slice(from, to).split('\n');
        let firstDelta = 0;
        let total = 0;
        const out = lines.map((line, i) => {
          let d;
          if (e.shiftKey) {
            const m = line.match(/^( {1,2}|\t)/);
            d = m ? -m[0].length : 0;
            line = m ? line.slice(m[0].length) : line;
          } else {
            d = INDENT.length;
            line = INDENT + line;
          }
          if (i === 0) firstDelta = d;
          total += d;
          return line;
        });
        const newStart = Math.max(from, s + firstDelta);
        replaceRange(ta, from, to, out.join('\n'), hasSel ? newStart : newStart, hasSel ? end + total : newStart);
        return;
      }

      /* ---- Enter: keep indentation, expand between brackets ---- */
      if (e.key === 'Enter') {
        e.preventDefault();
        const opens = OPENERS.includes(before);
        if (opens && !hasSel && after === PAIRS[before]) {
          // {|}  ->  {\n  |\n}
          const inner = '\n' + indent + INDENT;
          insert(ta, inner + '\n' + indent, s + inner.length);
        } else if (opens) {
          insert(ta, '\n' + indent + INDENT);
        } else {
          insert(ta, '\n' + indent);
        }
        return;
      }

      /* ---- Backspace: delete pair / delete one indent level ---- */
      if (e.key === 'Backspace' && !hasSel && s > 0) {
        if (before in PAIRS && after === PAIRS[before]) {
          e.preventDefault();
          replaceRange(ta, s - 1, s + 1, '', s - 1);
          return;
        }
        if (linePrefix.length > 0 && /^ +$/.test(linePrefix)) {
          e.preventDefault();
          const n = ((linePrefix.length - 1) % INDENT.length) + 1;
          replaceRange(ta, s - n, s, '', s - n);
          return;
        }
        return;
      }

      if (e.key.length !== 1) return;
      const ch = e.key;

      /* ---- Closing bracket: type-over, or dedent on an empty line ---- */
      if (CLOSERS.includes(ch)) {
        if (!hasSel && after === ch) {
          e.preventDefault();
          ta.setSelectionRange(s + 1, s + 1);
          return;
        }
        if (!hasSel && linePrefix.length > 0 && /^[ \t]+$/.test(linePrefix)) {
          e.preventDefault();
          const dedented = indent.slice(0, Math.max(0, indent.length - INDENT.length));
          replaceRange(ta, ls, s, dedented + ch, ls + dedented.length + 1);
        }
        return;
      }

      /* ---- Quote: type-over / wrap / auto-close ---- */
      if (ch === '"') {
        if (!hasSel && after === '"' && before !== '\\') {
          e.preventDefault();
          ta.setSelectionRange(s + 1, s + 1);
          return;
        }
        if (hasSel) {
          e.preventDefault();
          insert(ta, '"' + v.slice(s, end) + '"', s + 1, end + 1);
          return;
        }
        if (canAutoClose(after) && !/[\w\\"]/.test(before || '')) {
          e.preventDefault();
          insert(ta, '""', s + 1);
        }
        return;
      }

      /* ---- Opening bracket: wrap selection / auto-close ---- */
      if (OPENERS.includes(ch)) {
        if (hasSel) {
          e.preventDefault();
          insert(ta, ch + v.slice(s, end) + PAIRS[ch], s + 1, end + 1);
          return;
        }
        if (canAutoClose(after)) {
          e.preventDefault();
          insert(ta, ch + PAIRS[ch], s + 1);
        }
      }
    });
  }

  window.attachCodeEditor = attachCodeEditor;
})();

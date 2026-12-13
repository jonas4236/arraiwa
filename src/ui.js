'use strict';
// Small UI components with no dependencies:
//  - enhanceSelect(select, opts): replaces a native <select> with a styled dropdown.
//    The <select> stays in the DOM (hidden) as the source of truth, so `select.value = x`
//    and 'change' listeners keep working.
//  - attachVarHighlight(input, opts): colours {{variables}} inside a text input
//    (defined = blue, unknown = red) by drawing a backdrop behind transparent input text.
//    Also turns on attachAutoBrackets(input): auto-closing { } as you type.

(function () {
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const CHEVRON =
    '<svg class="dd-chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>';
  const CHECK =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-7"/></svg>';

  /* ---------------- dropdown ---------------- */
  function enhanceSelect(select, { buttonClass = '', optionClass = () => '' } = {}) {
    select.classList.add('hidden');
    select.tabIndex = -1;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `dd-btn ${buttonClass}`;
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    if (select.id) {
      // keep <label for="..."> working
      btn.id = `${select.id}-btn`;
      document.querySelectorAll(`label[for="${select.id}"]`).forEach((l) => (l.htmlFor = btn.id));
    }
    select.after(btn);

    let menu = null;
    let active = -1;
    let typed = '';
    let typedAt = 0;
    const options = () => [...select.options];

    const paint = () => {
      const o = select.selectedOptions[0];
      btn.innerHTML = `<span class="truncate ${o ? optionClass(o.value) : ''}">${esc(o ? o.textContent : '')}</span>${CHEVRON}`;
    };

    // Repaint whenever code sets select.value directly.
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(select, 'value', {
      configurable: true,
      get() { return desc.get.call(this); },
      set(v) { desc.set.call(this, v); paint(); },
    });

    const setActive = (i) => {
      if (!menu) return;
      const items = menu.children;
      if (!items.length) return;
      active = (i + items.length) % items.length;
      [...items].forEach((el, j) => el.classList.toggle('dd-active', j === active));
      items[active].scrollIntoView({ block: 'nearest' });
    };

    const choose = (value) => {
      if (value !== select.value) {
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      close();
      btn.focus();
    };

    const place = () => {
      const r = btn.getBoundingClientRect();
      menu.style.minWidth = `${r.width}px`;
      menu.style.left = `${r.left}px`;
      const below = window.innerHeight - r.bottom;
      const h = menu.offsetHeight;
      menu.style.top = below < h + 8 && r.top > h + 8 ? `${r.top - h - 4}px` : `${r.bottom + 4}px`;
    };

    const onDocPointer = (e) => { if (!menu.contains(e.target) && !btn.contains(e.target)) close(); };
    const onScroll = (e) => { if (!menu.contains(e.target)) close(); };

    function open() {
      if (menu) return;
      menu = document.createElement('div');
      menu.className = 'dd-menu';
      menu.setAttribute('role', 'listbox');
      menu.innerHTML = options()
        .map((o) => `
          <div role="option" class="dd-item" data-value="${esc(o.value)}" aria-selected="${o.selected}">
            <span class="dd-check">${o.selected ? CHECK : ''}</span>
            <span class="${optionClass(o.value)}">${esc(o.textContent)}</span>
          </div>`)
        .join('');
      document.body.appendChild(menu);
      place();
      setActive(Math.max(0, select.selectedIndex));
      menu.addEventListener('mousemove', (e) => {
        const item = e.target.closest('.dd-item');
        if (item) setActive([...menu.children].indexOf(item));
      });
      menu.addEventListener('click', (e) => {
        const item = e.target.closest('.dd-item');
        if (item) choose(item.dataset.value);
      });
      document.addEventListener('mousedown', onDocPointer, true);
      window.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', close);
      window.addEventListener('blur', close);
      btn.setAttribute('aria-expanded', 'true');
      btn.classList.add('dd-open');
    }

    function close() {
      if (!menu) return;
      menu.remove();
      menu = null;
      document.removeEventListener('mousedown', onDocPointer, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
      btn.setAttribute('aria-expanded', 'false');
      btn.classList.remove('dd-open');
    }

    btn.addEventListener('click', () => (menu ? close() : open()));
    btn.addEventListener('keydown', (e) => {
      const k = e.key;
      if (!menu) {
        if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') {
          e.preventDefault();
          open();
        }
        return;
      }
      if (k === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
      else if (k === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
      else if (k === 'Home') { e.preventDefault(); setActive(0); }
      else if (k === 'End') { e.preventDefault(); setActive(-1); }
      else if (k === 'Enter' || k === ' ') { e.preventDefault(); choose(options()[active].value); }
      else if (k === 'Escape') { e.preventDefault(); close(); }
      else if (k === 'Tab') close();
      else if (k.length === 1 && /\S/.test(k)) {
        // type-ahead: "p" -> POST, "pa" -> PATCH
        const now = Date.now();
        typed = now - typedAt > 700 ? k.toLowerCase() : typed + k.toLowerCase();
        typedAt = now;
        const i = options().findIndex((o) => o.textContent.toLowerCase().startsWith(typed));
        if (i >= 0) setActive(i);
      }
    });

    paint();
    return { open, close, refresh: paint };
  }

  /* ---------------- {{variable}} highlighting ---------------- */
  const VAR_RE = /\{\{\s*([\w.-]+)\s*\}\}/g;
  const registry = new Set();

  function highlightVars(text, vars) {
    let out = '';
    let last = 0;
    for (const m of text.matchAll(VAR_RE)) {
      out += esc(text.slice(last, m.index));
      const known = Object.prototype.hasOwnProperty.call(vars, m[1]);
      out += `<span class="${known ? 'var-known' : 'var-unknown'}">${esc(m[0])}</span>`;
      last = m.index + m[0].length;
    }
    return out + esc(text.slice(last));
  }

  /* ---------------- auto-closing { } for single-line inputs ----------------
     "{"          -> "{|}"          (so "{{" -> "{{|}}", ready to type a variable name)
     "{" on selection -> wraps it:  "baseUrl" -> "{baseUrl}" (press again for "{{baseUrl}}")
     "}" before "}" -> just steps over it
     Backspace in "{|}" -> removes both
     Edits go through execCommand('insertText') so Ctrl+Z / Ctrl+Y still work. */
  const canAutoClose = (next) => next === '' || /[\s}\/?&=#,;:)\]]/.test(next);

  function attachAutoBrackets(input) {
    const insert = (text, caretFrom, caretTo = caretFrom) => {
      document.execCommand('insertText', false, text);
      input.setSelectionRange(caretFrom, caretTo);
    };
    input.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const v = input.value;
      const s = input.selectionStart;
      const end = input.selectionEnd;
      const next = v.charAt(end);
      const prev = v.charAt(s - 1);

      if (e.key === '{') {
        if (s !== end) {
          e.preventDefault();
          const sel = v.slice(s, end);
          insert(`{${sel}}`, s + 1, s + 1 + sel.length); // keep selection so "{" again wraps twice
        } else if (canAutoClose(next)) {
          e.preventDefault();
          insert('{}', s + 1);
        }
      } else if (e.key === '}' && s === end && next === '}') {
        e.preventDefault();
        input.setSelectionRange(s + 1, s + 1);
      } else if (e.key === 'Backspace' && s === end && prev === '{' && next === '}') {
        e.preventDefault();
        input.setSelectionRange(s - 1, s + 1);
        document.execCommand('delete');
      }
    });
  }

  // JSON colouring shared by the response viewer and the body editor.
  // With `vars`, {{variables}} inside the JSON are coloured too (see highlightVars).
  const JSON_RE = /("(?:\\.|[^"\\\n])*")(\s*:)?|\b(true|false|null)\b|((?<![\w.{])-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  function highlightJson(text, vars) {
    const plain = (t) => (vars ? highlightVars(t, vars) : esc(t));
    let out = '';
    let last = 0;
    for (const m of text.matchAll(JSON_RE)) {
      out += plain(text.slice(last, m.index));
      if (m[1]) out += `<span class="${m[2] ? 'json-key' : 'json-string'}">${plain(m[1])}</span>${m[2] || ''}`;
      else if (m[3]) out += `<span class="json-literal">${m[3]}</span>`;
      else out += `<span class="json-number">${m[4]}</span>`;
      last = m.index + m[0].length;
    }
    return out + plain(text.slice(last));
  }

  // Draws `render(text)` behind a transparent input/textarea so the text appears coloured
  // while the real element keeps the caret, selection, undo and IME.
  function attachHighlight(el, { render: toHtml, wrapperClass = '' }) {
    const multiline = el.tagName === 'TEXTAREA';
    const wrap = document.createElement('div');
    wrap.className = `relative ${wrapperClass}`;
    const back = document.createElement('div');
    back.className = `${el.className} var-backdrop${multiline ? ' code-backdrop' : ''}`;
    back.setAttribute('aria-hidden', 'true');
    el.replaceWith(wrap);
    wrap.append(back, el);
    el.classList.add('var-input');
    if (multiline) el.classList.add('code-input');
    const input = el;

    const sync = () => {
      back.scrollLeft = input.scrollLeft;
      back.scrollTop = input.scrollTop;
    };
    const render = () => {
      // trailing space lets the backdrop scroll as far as the caret at the end
      // (and gives a final empty line its height)
      back.innerHTML = `${toHtml(input.value)} `;
      sync();
      requestAnimationFrame(sync);
    };
    input.addEventListener('input', render);
    input.addEventListener('scroll', sync);
    for (const ev of ['keydown', 'keyup', 'mouseup', 'select', 'focus', 'blur']) {
      input.addEventListener(ev, () => requestAnimationFrame(sync));
    }

    const entry = { input, render };
    registry.add(entry);
    render();
    return render;
  }

  function attachVarHighlight(input, { getVars, wrapperClass = '' }) {
    attachAutoBrackets(input);
    return attachHighlight(input, { wrapperClass, render: (text) => highlightVars(text, getVars()) });
  }

  // Body editor: JSON colours when isJson(), otherwise just {{variables}}.
  function attachCodeHighlight(textarea, { getVars, isJson, wrapperClass = '' }) {
    return attachHighlight(textarea, {
      wrapperClass,
      render: (text) => (isJson() ? highlightJson(text, getVars()) : highlightVars(text, getVars())),
    });
  }

  // Re-colour every highlighted input (e.g. after variables change or values are set from code).
  function refreshVarHighlights() {
    for (const e of registry) {
      if (e.input.isConnected) e.render();
      else registry.delete(e); // row was removed
    }
  }

  window.enhanceSelect = enhanceSelect;
  window.attachVarHighlight = attachVarHighlight;
  window.attachCodeHighlight = attachCodeHighlight;
  window.highlightJson = highlightJson;
  window.attachAutoBrackets = attachAutoBrackets;
  window.refreshVarHighlights = refreshVarHighlights;
})();

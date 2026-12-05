(() => {
  'use strict';

  function create() {
    let editor = null, prefix = '', locked = false, composing = false, busy = false, outline = false, generation = 0, tracked = null, checkpoint = null;
    const value = node => node.value ?? node.textContent ?? '';
    const reset = () => { generation++; editor = null; prefix = ''; locked = false; outline = false; composing = false; tracked = null; checkpoint = null; };
    const marker = name => `【当前题目：${name}】　`;

    // Operate only on the prefix through the browser's native editing command.
    // Ambiguous rich layouts are left untouched.
    function replace(node, before, after) {
      if (!node?.isConnected || node.disabled || node.readOnly || value(node).slice(0, before.length) !== before) return false;
      const isText = node instanceof HTMLTextAreaElement;
      let head;
      if (!isText) {
        if (!node.isContentEditable) return false;
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const first = walker.nextNode();
        head = first;
        // The prefix must begin in a visible, editable text run. Other rich
        // content, including line breaks in the body, remains untouched.
        if (!first?.length || !node.innerText.startsWith(first.data) ||
            first.parentElement?.closest('[contenteditable="false"]')) return false;
        if (before && !first.data.startsWith(before)) return false;
      }
      const expected = after + value(node).slice(before.length);
      const focused = document.activeElement;
      const shadowFocus = focused?.shadowRoot?.activeElement;
      const selection = window.getSelection();
      let start, end, direction, anchor, focus;
      if (isText) {
        start = node.selectionStart; end = node.selectionEnd; direction = node.selectionDirection;
      } else if (selection?.rangeCount && node.contains(selection.anchorNode) && node.contains(selection.focusNode)) {
        const offset = (container, at) => {
          const range = document.createRange(); range.selectNodeContents(node); range.setEnd(container, at);
          return range.toString().length;
        };
        anchor = [selection.anchorNode, selection.anchorOffset]; focus = [selection.focusNode, selection.focusOffset];
        start = offset(...anchor); end = offset(...focus);
      }
      const point = (offset, nextAtBoundary = false) => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        let item;
        while ((item = walker.nextNode())) {
          if (offset < item.length) return [item, offset];
          if (offset === item.length) {
            const next = nextAtBoundary && walker.nextNode();
            return next ? [next, 0] : [item, item.length];
          }
          offset -= item.length;
        }
        return [node, node.childNodes.length];
      };
      node.focus({ preventScroll: true });
      if (document.activeElement !== node) return false;
      if (isText) node.setSelectionRange(0, before.length);
      else {
        const range = document.createRange();
        range.setStart(head, 0); range.setEnd(head, before.length);
        selection.removeAllRanges(); selection.addRange(range);
      }
      busy = true;
      const ok = document.execCommand('insertText', false, after);
      busy = false;
      const changed = ok && value(node) === expected;
      if (start !== undefined && end !== undefined) {
        const shift = at => at <= before.length ? after.length : at - before.length + after.length;
        if (isText) node.setSelectionRange(shift(start), shift(end), direction);
        else {
          const restored = (original, fallback) => original[0] !== head && node.contains(original[0]) &&
            original[1] <= (original[0].length ?? original[0].childNodes.length) ? original : point(fallback, original[1] === 0);
          selection.setBaseAndExtent(...restored(anchor, shift(start)), ...restored(focus, shift(end)));
        }
      }
      if (focused && focused !== node && focused.isConnected) (shadowFocus ?? focused).focus({ preventScroll: true });
      return changed;
    }

    function update(node, state, allowNew = false) {
      if (!node || node !== ExamChat.composer()) { reset(); return; }
      if (node !== editor) { reset(); editor = node; }
      const text = value(node);
      if (!text) { prefix = ''; locked = false; outline = false; checkpoint = null; return; }
      if (checkpoint && (text !== checkpoint[0] || (node.innerText ?? text) !== checkpoint[1])) checkpoint = null;
      if (prefix && !text.startsWith(prefix)) { prefix = ''; locked = true; }
      if (outline || locked || composing) return;
      const topic = state?.open && state.includeTopic && state.topics.find(item => item.id === state.active);
      const wanted = topic ? marker(topic.name) : '';
      if (prefix) {
        if (!text.slice(prefix.length).trim() || !wanted) {
          if (replace(node, prefix, '')) {
            prefix = '';
            checkpoint = value(node).trim() ? [value(node), node.innerText ?? value(node)] : null;
          }
        } else if (prefix !== wanted && replace(node, prefix, wanted)) prefix = wanted;
      } else if ((allowNew || checkpoint) && wanted && text.trim()) {
        // A user-provided label is never treated as extension-owned.
        if (/^【当前题目：/.test(text)) { locked = true; return; }
        if (replace(node, '', wanted)) { prefix = wanted; checkpoint = null; }
      }
    }
    function sync(node, state, allowNew = false) {
      update(node, state, allowNew);
      tracked = (prefix || checkpoint) && node === editor ? [value(node), node.innerText ?? value(node)] : null;
    }
    const exact = node => Boolean((prefix || checkpoint) && !composing && node === editor && node?.isConnected && tracked &&
      value(node) === tracked[0] && (node.innerText ?? value(node)) === tracked[1]);
    return {
      reset,
      release(node) { if (node === ExamChat.composer() && exact(node)) sync(node, null); reset(); },
      passive(node, state) { if (node === ExamChat.composer() && exact(node)) sync(node, state, false); },
      markOutline() { reset(); editor = ExamChat.composer(); outline = true; },
      input(event, state) {
        if (!busy && !event.isComposing && event.target === ExamChat.composer()) { checkpoint = null; sync(event.target, state, true); }
      },
      begin(node) {
        if (!node || node !== ExamChat.composer()) return;
        if (node !== editor) { reset(); editor = node; }
        generation++;
        composing = true;
      },
      end(node) { return node === editor && composing ? generation : null; },
      finish(node, token, state) {
        if (token === null || token !== generation || node !== editor || node !== ExamChat.composer()) return;
        composing = false;
        sync(node, state, true);
      },
      sync,
      observe(node) { if (node === editor && !value(node)) { prefix = ''; locked = false; outline = false; tracked = null; checkpoint = null; } }
    };
  }
  globalThis.ExamDraft = { create };
})();

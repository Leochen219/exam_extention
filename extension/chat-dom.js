(() => {
  'use strict';

  const roleSelector = '[data-message-author-role]';
  const composerSelector = '#prompt-textarea, textarea[data-testid="prompt-textarea"]';
  const turnSelector = '[data-testid^="conversation-turn-"], [data-turn="user"], [data-turn="assistant"], [data-turn="tool"]';
  const chatForm = 'form:is([data-chatgpt-composer], [data-thread-find-composer="true"])';
  const threadForm = `${chatForm}[data-composer-placement="thread"]`;
  const chatEditor = '[data-composer-markdown][contenteditable="true"]';
  const threadComposer = `${threadForm} ${chatEditor}`;
  const homeComposer = `${chatForm}[data-composer-placement="home"] ${chatEditor}`;
  const timelineTurn = '[data-turn-key]';
  const timelineUser = '[data-user-message-bubble="true"]';
  const timelineResponse = '[data-chatgpt-assistant-response]';
  const messageRoles = new Set(['user', 'assistant', 'tool', 'system', 'developer']);
  const hiddenAttr = 'data-exam-organizer-hidden';
  const railAttr = 'data-exam-organizer-rail';
  const gemini = globalThis.ExamGemini;
  const siteName = gemini ? 'Gemini' : 'ChatGPT';
  const sendSelector = gemini?.sendSelector ?? 'button[data-testid="send-button"], button#composer-submit-button, button[type="submit"]';

  const key = gemini?.key ?? (() => {
    const id = location.pathname.match(/(?:^|\/)c\/([A-Za-z0-9_-]{1,128})\/?$/)?.[1];
    return id ? ExamModel.keyPrefix + id : null;
  });

  const composer = gemini?.composer ?? (() => {
    for (const selector of [threadComposer, homeComposer]) {
      const visible = [...document.querySelectorAll(selector)].filter(node => node.getClientRects().length);
      if (visible.length) return visible.length === 1 ? visible[0] : null;
    }
    const visible = [...document.querySelectorAll(composerSelector)].filter(node => node.getClientRects().length &&
      (node.isContentEditable || (node.tagName === 'TEXTAREA' && !node.disabled && !node.readOnly)));
    return visible.length === 1 ? visible[0] : null;
  });

  function isSendButton(button) {
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return false;
    if (gemini) return gemini.isSendButton(button);
    if (button.dataset.testid === 'send-button') return true;
    const threadSubmit = button.getAttribute('type') === 'submit' && button.form?.matches(threadForm);
    return (threadSubmit || button.id === 'composer-submit-button') &&
      /^(?:send(?: prompt| message)?|发送(?:消息|提示词)?)$/i.test(button.getAttribute('aria-label')?.trim() ?? '');
  }

  function composerControls(input) {
    if (gemini) return gemini.controls(input);
    const main = input?.closest('main');
    return input?.closest('form') ?? main;
  }

  function hasSendButton(input) {
    const controls = composerControls(input);
    return Boolean(controls && [...controls.querySelectorAll(sendSelector)].some(isSendButton));
  }

  function isComposerSend(target, input) {
    const button = target instanceof Element ? target.closest('button') : null;
    return isSendButton(button) && Boolean(composerControls(input)?.contains(button));
  }

  function text(node) {
    return node?.value ?? node?.innerText ?? node?.textContent ?? '';
  }

  function normalize(value) {
    return value.normalize('NFC').replace(/[\u200B\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  }

  function read() {
    const input = composer();
    if (!input) return null;
    if (gemini) return gemini.read(input);
    return input.matches(threadComposer) ? readTimeline(input) : readLegacy(input);
  }

  function readTimeline(input) {
    const main = input.closest('main');
    if (!main) return null;
    const groups = new Map();
    const turns = [];
    const roots = new Set(main.querySelectorAll(timelineTurn));
    for (const root of roots) {
      const id = root.dataset.turnKey;
      const users = root.querySelectorAll(timelineUser);
      const wrapper = root.parentElement;
      // This wrapper is the native layout row for both the prompt and the streaming answer.
      const element = wrapper?.hasAttribute('data-virtualized-turn') && wrapper.children.length === 1 ? wrapper : root;
      if (!ExamModel.validId(id) || groups.has(id) || users.length !== 1 || element.contains(input)) return null;
      groups.set(id, { id, element, user: users[0] });
      turns.push({ element, owner: id });
    }
    for (const marker of main.querySelectorAll(`${timelineUser}, ${timelineResponse}`)) {
      if (!roots.has(marker.closest(timelineTurn))) return null;
    }
    return groups.size ? { main, input, groups, turns } : null;
  }

  function readLegacy(input) {
    const mains = [...document.querySelectorAll('main')].filter(main => main.querySelector(roleSelector));
    if (mains.length !== 1) return null;
    const main = mains[0];
    if (input.closest('main') && !main.contains(input)) return null;

    const roles = [...main.querySelectorAll(roleSelector)];
    const declared = [...main.querySelectorAll(turnSelector)];
    const units = new Map();
    const outerTurn = node => {
      let wrapper = node.closest(turnSelector);
      while (wrapper?.parentElement?.closest(turnSelector)) wrapper = wrapper.parentElement.closest(turnSelector);
      return main.contains(wrapper) ? wrapper : null;
    };
    for (const node of declared) {
      const element = outerTurn(node);
      if (!element) return null;
      units.set(element, []);
    }
    for (const marker of roles) {
      const element = outerTurn(marker) ?? marker.closest('article') ?? marker;
      if (!main.contains(element) || element.contains(input)) return null;
      if (!units.has(element)) units.set(element, []);
      units.get(element).push(marker);
    }

    const ordered = [...units].sort(([a], [b]) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    const groups = new Map();
    const turns = [];
    let owner = '';
    for (const [element, markers] of ordered) {
      const kinds = markers.map(marker => marker.dataset.messageAuthorRole);
      const declaredRole = element.dataset.turn;
      if (kinds.some(kind => !messageRoles.has(kind)) || (declaredRole && !messageRoles.has(declaredRole))) return null;
      const users = markers.filter(marker => marker.dataset.messageAuthorRole === 'user');
      if (users.length > 1 || (users.length && (kinds.some(kind => kind !== 'user') || (declaredRole && declaredRole !== 'user')))) return null;
      if (declaredRole === 'user' && !users.length) return null;
      if (!markers.length && declaredRole !== 'assistant' && declaredRole !== 'tool') return null;
      if (users.length) {
        const user = users[0];
        const id = user.dataset.messageId ?? user.closest('[data-message-id]')?.dataset.messageId;
        if (!ExamModel.validId(id) || groups.has(id)) return null;
        owner = id;
        groups.set(id, { id, element, user });
      }
      turns.push({ element, owner });
    }
    return groups.size ? { main, input, groups, turns } : null;
  }

  function userText(group) {
    if (gemini) return gemini.userText(group.user, text);
    return text(group.user.querySelector('.whitespace-pre-wrap') ?? group.user);
  }

  function filter(thread, state, previous) {
    const hidden = new Set();
    if (thread && state?.open && state.active) {
      for (const { element, owner } of thread.turns) {
        if (state.assignments[owner] !== state.active) {
          hidden.add(element);
          element.toggleAttribute(hiddenAttr, true);
        }
      }
    }
    for (const element of previous.hidden) {
      if (!hidden.has(element)) element.removeAttribute(hiddenAttr);
    }
    const main = thread && state?.open ? thread.main : null;
    if (previous.main !== main) previous.main?.removeAttribute(railAttr);
    main?.toggleAttribute(railAttr, true);
    return { hidden, main };
  }

  globalThis.ExamChat = { siteName, key, composer, hasSendButton, isComposerSend, text, normalize, read, userText, filter };
})();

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

  // Cache candidate nodes, not their eligibility: CSS and editor state can change
  // without changing the candidate set.
  const candidateSelector = gemini
    ? 'chat-window input-area-v2 rich-textarea [contenteditable][role]'
    : `${composerSelector}, ${chatForm} [data-composer-markdown]`;
  let candidates = null;
  let drainMutations = () => {};
  function invalidateComposers() { candidates = null; }
  function setMutationDrain(drain) { drainMutations = drain; }
  function composer() {
    drainMutations();
    candidates ??= [...document.querySelectorAll(candidateSelector)];
    const eligible = node => node.isConnected && node.getClientRects().length &&
      getComputedStyle(node).visibility === 'visible' && !node.closest('[inert]') &&
      !node.disabled && !node.readOnly && (node.isContentEditable || node.tagName === 'TEXTAREA');
    if (gemini) {
      const visible = candidates.filter(node => node.matches('chat-window input-area-v2 rich-textarea [contenteditable="true"][role="textbox"]') && eligible(node));
      return visible.length === 1 ? visible[0] : null;
    }
    for (const selector of [threadComposer, homeComposer, composerSelector]) {
      const visible = candidates.filter(node => node.matches(selector) && eligible(node));
      if (visible.length) return visible.length === 1 ? visible[0] : null;
    }
    return null;
  }

  function affectsComposer(node) {
    return candidates?.some(candidate => node === candidate || node.contains(candidate)) ?? false;
  }

  function isComposerCandidate(node) {
    return Boolean(node?.matches?.(gemini
      ? 'chat-window input-area-v2 rich-textarea [contenteditable="true"][role="textbox"]'
      : `${composerSelector}, ${threadComposer}, ${homeComposer}`));
  }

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

  function read(input = composer()) {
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
      groups.set(id, { id, element, user: users[0], answered: false });
      turns.push({ element, owner: id });
    }
    for (const marker of main.querySelectorAll(`${timelineUser}, ${timelineResponse}`)) {
      const root = marker.closest(timelineTurn);
      if (!roots.has(root)) return null;
      if (marker.matches(timelineResponse)) groups.get(root.dataset.turnKey).answered = true;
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
        groups.set(id, { id, element, user, answered: false });
      }
      if (owner && (kinds.includes('assistant') || declaredRole === 'assistant')) groups.get(owner).answered = true;
      turns.push({ element, owner });
    }
    return groups.size ? { main, input, groups, turns } : null;
  }

  // Mutation classification is deliberately structural: answer text and UI updates
  // do not change ownership, but removed/reparented subtrees can contain turns.
  const structureSelector = [roleSelector, composerSelector, turnSelector, chatForm, chatEditor,
    timelineTurn, timelineUser, timelineResponse, 'main', 'chat-window', '#chat-history',
    'input-area-v2', 'rich-textarea', '.conversation-container', 'user-query', 'model-response'].join(', ');
  const structureAttributes = new Set(['data-message-author-role', 'data-message-id', 'data-testid', 'data-turn',
    'contenteditable', 'data-turn-key', 'data-user-message-bubble', 'data-chatgpt-assistant-response',
    'data-composer-placement', 'data-chatgpt-composer', 'data-thread-find-composer',
    'data-composer-markdown', 'data-virtualized-turn', 'role']);
  const containsStructure = node => node.nodeType === Node.ELEMENT_NODE &&
    (node.matches(structureSelector) || Boolean(node.querySelector(structureSelector)));

  function mutations(records, thread) {
    let structural = false, composerStructural = false, layout = false, userTextChanged = false;
    const userSelector = '[data-message-author-role="user"], ' + timelineUser + ', user-query';
    const inUser = node => (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest(userSelector);
    const markerTestId = value => value === 'prompt-textarea' || (value ?? '').startsWith('conversation-turn-');
    const composerIn = composerSelector + ', ' + threadComposer + ', ' + homeComposer +
      ', chat-window input-area-v2 rich-textarea [contenteditable="true"][role="textbox"]';
    for (const record of records) {
      const target = record.target;
      if (record.type === 'attributes') {
        const name = record.attributeName;
        const oldOrCurrent = value => record.oldValue === value || target.getAttribute(name) === value;
        const nativeEditorContext = gemini
          ? Boolean(target.closest('chat-window input-area-v2 rich-textarea'))
          : target.matches('#prompt-textarea, textarea[data-testid="prompt-textarea"], [data-composer-markdown]');
        const relevantComposerAttribute = gemini
          ? nativeEditorContext && ((name === 'contenteditable' && target.hasAttribute('role')) ||
              (name === 'role' && target.hasAttribute('contenteditable')))
          : (name === 'id' && oldOrCurrent('prompt-textarea')) ||
            (name === 'data-testid' && target.matches('textarea') && oldOrCurrent('prompt-textarea')) ||
            (name === 'data-composer-markdown' && (target.closest(chatForm) || affectsComposer(target))) ||
            (['data-chatgpt-composer', 'data-thread-find-composer'].includes(name) && target.matches('form') &&
              (record.oldValue !== null || target.hasAttribute(name))) ||
            (name === 'data-composer-placement' && target.matches(chatForm)) ||
            (name === 'contenteditable' && nativeEditorContext);
        if (relevantComposerAttribute) composerStructural = true;
        if (name === 'data-testid') {
          if (markerTestId(record.oldValue) || markerTestId(target.getAttribute(name))) structural = true;
        } else if (name === 'id') {
          if (target.matches('.conversation-container') ||
              /^(?:prompt-textarea|chat-history)$/.test(record.oldValue ?? '') ||
              /^(?:prompt-textarea|chat-history)$/.test(target.id)) structural = true;
        } else if (structureAttributes.has(name)) {
          // These attributes define the recognized structure. Changes to
          // contenteditable and role are relevant only for composer candidates.
          if (name !== 'contenteditable' && name !== 'role') structural = true;
          else if (target === thread?.input || target.matches(composerIn) ||
              (name === 'contenteditable' && target.matches('#prompt-textarea, [data-composer-markdown], rich-textarea *')) ||
              (name === 'role' && (record.oldValue === 'textbox' || target.getAttribute('role') === 'textbox') &&
                target.closest('rich-textarea'))) structural = true;
        } else if (name === 'disabled' || name === 'readonly') {
          if (target.matches(composerSelector)) layout = true;
        } else if (name === 'class' || name === 'style' || name === 'hidden' || name === 'inert') {
          if (name === 'class') {
            const rowWas = /(?:^|\s)conversation-container(?:\s|$)/.test(record.oldValue ?? '');
            const rowIs = target.classList.contains('conversation-container');
            if (rowWas !== rowIs) structural = true;
          }
          if (affectsComposer(target)) layout = true;
          if (gemini && name === 'class' && inUser(target)) {
            const oldClasses = (record.oldValue ?? '').split(/\s+/);
            if (['query-text', 'query-text-line'].some(name =>
              oldClasses.includes(name) !== target.classList.contains(name))) userTextChanged = true;
          }
        }
      } else if (record.type === 'childList') {
        const changedNodes = [...record.addedNodes, ...record.removedNodes];
        const composerStructure = gemini
          ? 'chat-window, input-area-v2, rich-textarea, chat-window input-area-v2 rich-textarea [contenteditable][role]'
          : '#prompt-textarea, textarea[data-testid="prompt-textarea"], form[data-chatgpt-composer], form[data-thread-find-composer="true"], [data-composer-markdown]';
        if (changedNodes.some(node => node.nodeType === Node.ELEMENT_NODE &&
            (node.matches(composerStructure) || node.querySelector(composerStructure) ||
              (candidates && candidates.some(candidate => node === candidate || node.contains(candidate))) ||
              (gemini && target.nodeType === Node.ELEMENT_NODE && target.closest('chat-window input-area-v2 rich-textarea') &&
                (node.matches('[contenteditable][role]') || node.querySelector('[contenteditable][role]')))))) composerStructural = true;
        // A detached Gemini editor no longer matches a selector requiring its
        // rich-textarea ancestor. Plain typing inside it does not change identity.
        if (gemini && target.nodeType === Node.ELEMENT_NODE && target.closest('rich-textarea') &&
            changedNodes.some(node => node.nodeType === Node.ELEMENT_NODE &&
              (node.matches('[contenteditable="true"][role="textbox"]') ||
                node.querySelector('[contenteditable="true"][role="textbox"]')))) layout = true;
        if (changedNodes.some(containsStructure) ||
            (target.nodeType === Node.ELEMENT_NODE && target.hasAttribute('data-virtualized-turn') &&
              (target.querySelector(timelineTurn) || [...record.removedNodes].some(containsStructure)))) structural = true;
        if (inUser(target)) userTextChanged = true;
      } else if (record.type === 'characterData' && inUser(target)) userTextChanged = true;
    }
    return { structural, composerStructural, layout, userTextChanged };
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
          if (!previous.hidden.has(element) || !element.hasAttribute(hiddenAttr)) element.toggleAttribute(hiddenAttr, true);
        }
      }
    }
    for (const element of previous.hidden) {
      if (!hidden.has(element)) element.removeAttribute(hiddenAttr);
    }
    const main = thread && state?.open ? thread.main : null;
    if (previous.main !== main) previous.main?.removeAttribute(railAttr);
    if (main && (previous.main !== main || !main.hasAttribute(railAttr))) main.toggleAttribute(railAttr, true);
    return { hidden, main };
  }

  globalThis.ExamChat = { siteName, key, composer, hasSendButton, isComposerSend, text, normalize, read, userText, filter, mutations, isComposerCandidate, invalidateComposers, setMutationDrain };
})();

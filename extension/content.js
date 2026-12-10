(() => {
  'use strict';

  const outlinePrompt = '请只根据本条消息随附的文件整理目录。试卷 PDF 保留原题号，每道大题写一个简短标题，小问不单独编号。仅当本条消息随附流程图时，才按顺序列出主要步骤和判断分支，编号与试卷题号错开。每项单独一行，格式为「第 N 题 标题」。只输出目录，不添加附件中没有的条目。读不清的地方标为「待确认」。';

  let conversation;
  let recognizedIds = new Set();
  let standaloneOpen = true;
  let lastThread = null;
  let previous = { hidden: new Set(), main: null };
  let intent = null;
  let selection = '';
  let status = '';
  let statusTimer;
  let frame;
  let cachedKey = null, cachedThread = null, cachedComposer = null, structureDirty = true;

  const draft = ExamDraft.create();

  const panel = ExamPanel.create({
    toggle(open) {
      if (conversation?.key) edit({ type: 'open', open });
      else { standaloneOpen = open; paint(); }
    },
    select(topicId) { edit({ type: 'select', topicId }); },
    includeTopic(includeTopic) { edit({ type: 'includeTopic', includeTopic }); },
    fillOutlinePrompt,
    add(names) {
      const topics = names.map(name => ({ id: crypto.randomUUID(), name }));
      selection = '';
      edit({ type: 'add', topics });
    },
    rename(topicId, name) { edit({ type: 'rename', topicId, name }); },
    delete(topicId) { edit({ type: 'delete', topicId }); },
    assign(messageId, topicId) { edit({ type: 'assign', messageId, topicId }); },
    notice
  });

  function queuePaint() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = null; paint(); });
  }

  function notice(message) {
    status = message;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { status = ''; queuePaint(); }, 5500);
    queuePaint();
  }

  function fillOutlinePrompt() {
    const input = ExamChat.composer();
    if (!input || input.disabled || input.readOnly) return notice('请先打开可编辑的聊天输入框。');
    if (ExamChat.normalize(ExamChat.text(input))) return notice('已保留输入框里原有的草稿。');
    draft.markOutline();
    input.focus();
    if (document.activeElement !== input || ExamChat.normalize(ExamChat.text(input))) return notice('请在空白的聊天输入框中填写。');

    document.execCommand('insertText', false, outlinePrompt);
    const filled = ExamChat.normalize(ExamChat.text(input)) === outlinePrompt;
    notice(filled ? '大纲提示已填入，请确认后发送。' : '页面未能填入大纲提示，请使用原生输入框。');
  }

  function switchConversation(key) {
    if (conversation?.key === key) return;
    draft.release(ExamChat.composer());
    const stale = lastThread ? { key: conversation.key, groups: lastThread.groups, ids: new Set(recognizedIds) } : conversation?.stale;
    const current = { key, stale, base: ExamModel.empty(), pending: [], ready: false, failed: false };
    conversation = current;
    recognizedIds = new Set(stale?.key === key ? stale.ids : []);
    ExamChat.invalidateComposers();
    cachedKey = key;
    cachedThread = null;
    cachedComposer = null;
    structureDirty = true;
    lastThread = null;
    intent = null;
    selection = '';
    status = '';
    panel.cancel();
    previous = ExamChat.filter(null, null, previous);
    if (!key) return;

    chrome.storage.local.get(key).then(result => {
      if (conversation !== current) return;
      receive(current, result[key]);
      current.ready = true;
      queuePaint();
    }).catch(() => {
      if (conversation !== current) return;
      current.failed = true;
      queuePaint();
    });
  }

  function receive(current, saved) {
    const state = ExamModel.read(saved);
    if (state.revision >= current.base.revision) current.base = state;
  }

  function viewState(current) {
    return current.pending.reduce(ExamModel.apply, current.base);
  }

  function edit(operation, redraw = true) {
    const current = conversation;
    if (!current?.ready || current.key !== ExamChat.key()) return;
    current.pending.push(operation);
    if (['select', 'open', 'includeTopic', 'rename', 'delete'].includes(operation.type) && recognize(current))
      draft.sync(ExamChat.composer(), viewState(current), true);
    if (redraw) paint();
    chrome.runtime.sendMessage({ type: 'exam-organizer:update', key: current.key, operation }).then(result => {
      if (!result?.state) throw new Error('Local storage update failed');
      receive(current, result.state);
    }).catch(() => {
      if (conversation === current) notice('本地保存失败，请重试。');
    }).finally(() => {
      current.pending = current.pending.filter(item => item !== operation);
      if (conversation === current) queuePaint();
    });
  }

  function recognize(current) {
    if (!current.key) return null;
    // Event handlers may run before MutationObserver's microtask, including a
    // synchronous remount followed by a send or input event.
    processMutations(observer.takeRecords());
    if (cachedKey === current.key && !structureDirty) {
      if (ExamChat.composer() === cachedComposer) return cachedThread;
      structureDirty = true;
    }
    cachedKey = current.key;
    structureDirty = false;
    cachedComposer = ExamChat.composer();
    const thread = ExamChat.read(cachedComposer);
    // Single-page navigation can change the URL while the old thread is still mounted.
    const stale = current.stale;
    const staleRejected = thread && stale && (stale.key === current.key
      ? ![...thread.groups.keys()].some(id => stale.ids.has(id))
      : [...thread.groups].some(([id, group]) => stale.groups.get(id)?.user === group.user) ||
        [...thread.groups.keys()].some(id => stale.ids.has(id)));
    if (!thread || staleRejected) {
      cachedThread = null;
      return null;
    }
    current.stale = null;
    cachedThread = thread;
    for (const id of thread.groups.keys()) recognizedIds.add(id);
    return thread;
  }

  function confirmSend(thread, current) {
    if (!intent || !current.ready) return;
    if (!thread) {
      for (const first of intent.first.values()) first.continuous = false;
      intent.visible = null;
      return;
    }
    if (Date.now() > intent.expires) { failIntent(); return; }
    const anchor = thread.groups.get(intent.anchor);
    for (const [id, first] of intent.first) {
      const group = thread.groups.get(id);
      if (!group || (anchor && !(anchor.element.compareDocumentPosition(group.element) & Node.DOCUMENT_POSITION_FOLLOWING)))
        first.continuous = false;
    }
    for (const group of thread.groups.values()) {
      if (intent.seen.has(group.id)) continue;
      const first = intent.first.get(group.id);
      const followsAnchor = anchor && (anchor.element.compareDocumentPosition(group.element) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (!first) intent.first.set(group.id, { unanswered: Boolean(followsAnchor && !group.answered), user: group.user, continuous: Boolean(followsAnchor) });
      else if (first.user !== group.user) first.continuous = false;
    }
    intent.visible = null;
    // Without the anchor, ordering cannot distinguish an older virtualized row.
    if (!anchor) return;
    const plausible = [...thread.groups.values()].filter(group => !intent.seen.has(group.id) &&
      intent.first.get(group.id)?.unanswered &&
      (anchor.element.compareDocumentPosition(group.element) & Node.DOCUMENT_POSITION_FOLLOWING));
    for (const group of plausible) {
      if (ExamChat.normalize(ExamChat.userText(group))) intent.meaningful.add(group.id);
    }
    if (intent.meaningful.size > 1) { failIntent(); return; }
    const newGroups = plausible.filter(group => intent.first.get(group.id).continuous);
    if (newGroups.length !== 1) return;
    const message = newGroups[0];
    const text = ExamChat.normalize(ExamChat.userText(message));
    if (!text || text !== intent.text) return;
    intent.visible = message.id;
    if (!message.answered) return;
    edit({ type: 'assign', messageId: message.id, topicId: intent.topicId, onlyIfUnassigned: true }, false);
    intent = null;
  }

  function failIntent() {
    intent = null;
    notice('这次提问的归属未确认，可以手动归类。');
  }

  function paint() {
    switchConversation(ExamChat.key());
    const current = conversation;
    let thread = recognize(current);
    if (ExamChat.composer() !== cachedComposer) {
      structureDirty = true;
      thread = recognize(current);
    }
    if (thread) lastThread = thread;
    confirmSend(thread, current);
    const input = ExamChat.composer();
    draft.observe(input);
    const state = current.key ? viewState(current) : { ...ExamModel.empty(), open: standaloneOpen };
    draft.passive(input, current.ready && thread ? state : null);
    const filterState = intent?.visible && state.active === intent.topicId && !state.assignments[intent.visible]
      ? { ...state, assignments: { ...state.assignments, [intent.visible]: intent.topicId } } : state;
    previous = ExamChat.filter(current.ready ? thread : null, filterState, previous);
    let message = status;
    if (!current.key) message ||= `在 ${ExamChat.siteName} 上传试卷后，可一键填入大纲提示。`;
    else if (current.failed) message = '无法读取本地目录，已显示完整对话。';
    else if (!current.ready) message = '正在加载本地目录…';
    else if (!thread) message = '暂时无法识别聊天结构，已显示完整对话。';
    else if (!message && !state.topics.length) message = '选中试卷大纲里的题目后导入，也可以手动添加。';
    else if (!message && state.active && ![...thread.groups.keys()].some(id => state.assignments[id] === state.active)) {
      message = Object.values(state.assignments).includes(state.active)
        ? '此题有已归类的问答。可滚动聊天区查找。'
        : '此题暂无问答。可在原生输入框追问，或归类已有问答。';
    }
    panel.render({ state, ready: current.ready, thread, selection, status: message });
  }

  function rememberSend(input) {
    switchConversation(ExamChat.key());
    if (intent) failIntent();
    if (!conversation.ready) return;
    const state = viewState(conversation);
    if (!state.open || !state.active) return;
    const thread = recognize(conversation);
    const text = ExamChat.normalize(ExamChat.text(input));
    if (!text) return;
    if (!thread) return notice('这次提问的归属未确认，可以手动归类。');
    const anchor = [...thread.groups.keys()].at(-1);
    if (!anchor) return notice('这次提问的归属未确认，可以手动归类。');
    intent = { topicId: state.active, seen: new Set(recognizedIds), first: new Map(), meaningful: new Set(), anchor, text, expires: Date.now() + 120_000 };
  }

  document.addEventListener('input', event => {
    if (conversation?.ready && conversation.key === ExamChat.key() && ExamChat.isComposerCandidate(event.target) && event.target === ExamChat.composer() && recognize(conversation))
      draft.input(event, viewState(conversation));
  }, true);
  document.addEventListener('compositionstart', event => {
    if (conversation?.ready && conversation.key === ExamChat.key() && ExamChat.isComposerCandidate(event.target) && event.target === ExamChat.composer() && recognize(conversation))
      draft.begin(event.target);
  }, true);
  document.addEventListener('compositionend', event => {
    const current = conversation;
    const node = event.target;
    if (!current?.ready || current.key !== ExamChat.key() || node !== ExamChat.composer()) return;
    const token = draft.end(node);
    setTimeout(() => {
      if (conversation !== current || current.key !== ExamChat.key() || node !== ExamChat.composer() || !recognize(current)) return;
      draft.finish(node, token, viewState(current));
    }, 0);
  }, true);

  document.addEventListener('click', event => {
    if (!event.isTrusted || !event.target?.closest?.('button')) return;
    const input = ExamChat.composer();
    if (input && ExamChat.isComposerSend(event.target, input)) rememberSend(input);
  }, true);

  document.addEventListener('keydown', event => {
    if (!event.isTrusted || event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
        event.repeat || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    const input = ExamChat.composer();
    if (input?.contains(event.target) && ExamChat.hasSendButton(input)) rememberSend(input);
  }, true);

  document.addEventListener('selectionchange', () => {
    const selected = window.getSelection();
    if (!selected || selected.isCollapsed || !lastThread || conversation.key !== ExamChat.key()) return;
    const inTurn = node => lastThread.turns.some(turn => turn.element.contains(node));
    const inPanel = node => panel.host.shadowRoot.contains(node) || panel.host.contains(node);
    if (inPanel(selected.anchorNode) || inPanel(selected.focusNode)) return;
    selection = inTurn(selected.anchorNode) && inTurn(selected.focusNode)
      ? selected.toString().slice(0, 30_000).trim() : '';
    queuePaint();
  });

  document.addEventListener('pointerdown', event => {
    if (!selection || event.composedPath().includes(panel.host)) return;
    selection = '';
    queuePaint();
  }, true);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !conversation?.key || !Object.hasOwn(changes, conversation.key)) return;
    receive(conversation, changes[conversation.key].newValue);
    queuePaint();
  });

  function processMutations(records) {
    if (!records.length) return;
    let continuityLost = false;
    if (intent?.first.size) {
      for (const record of records) {
        if (record.type !== 'childList' || !record.removedNodes.length) continue;
        for (const node of record.removedNodes) {
          for (const first of intent.first.values()) {
            if (first.continuous && (node === first.user || node.contains(first.user))) {
              first.continuous = false;
              continuityLost = true;
            }
          }
        }
      }
    }
    const { structural, composerStructural, layout, userTextChanged } = ExamChat.mutations(records, cachedThread);
    if (composerStructural) ExamChat.invalidateComposers();
    const composerChanged = layout && !structureDirty && ExamChat.composer() !== cachedComposer;
    if (structural || composerStructural || composerChanged) structureDirty = true;
    if (structural || composerStructural || composerChanged || userTextChanged || continuityLost) queuePaint();
  }
  const observer = new MutationObserver(processMutations);
  observer.observe(document.body, {
    childList: true, subtree: true, characterData: true, attributes: true, attributeOldValue: true,
    attributeFilter: ['data-message-author-role', 'data-message-id', 'data-testid', 'data-turn', 'id', 'contenteditable',
      'data-turn-key', 'data-user-message-bubble', 'data-chatgpt-assistant-response', 'data-composer-placement',
      'data-chatgpt-composer', 'data-thread-find-composer', 'data-composer-markdown', 'data-virtualized-turn',
      'role', 'class', 'style', 'hidden', 'inert', 'disabled', 'readonly']
  });
  observer.observe(document.documentElement, { attributes: true, attributeOldValue: true, attributeFilter: ['class', 'style', 'hidden', 'inert'] });
  ExamChat.setMutationDrain(() => processMutations(observer.takeRecords()));
  window.addEventListener('popstate', () => { ExamChat.invalidateComposers(); structureDirty = true; queuePaint(); });
  window.addEventListener('pageshow', queuePaint);
  window.addEventListener('resize', () => {
    if (!structureDirty && ExamChat.composer() !== cachedComposer) {
      structureDirty = true;
      queuePaint();
    }
  });
  setInterval(() => {
    if (conversation?.key !== ExamChat.key()) queuePaint();
    if (intent && Date.now() > intent.expires) failIntent();
  }, 350);

  paint();
})();

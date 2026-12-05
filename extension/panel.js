(() => {
  'use strict';

  const styles = `
    :host { all: initial; color-scheme: light dark; }
    *, *::before, *::after { box-sizing: border-box; }
    .shell {
      --paper: #fafbf8; --text: #1d2926; --muted: #4d6058; --rule: #d5dfd8;
      --accent: #135b43; --selected: #e1efe6; --field: #fff;
      color: var(--text); font: 14px/1.5 system-ui, "Microsoft YaHei", sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      .shell { --paper: #1b2421; --text: #e8f1ec; --muted: #b7c9bf; --rule: #43534a;
        --accent: #a7e2c6; --selected: #304b3e; --field: #202e28; }
    }
    @media (prefers-contrast: more) { .shell { --rule: currentColor; } }
    [hidden] { display: none !important; }
    aside, #open { position: fixed; right: 14px; z-index: 2147483000; }
    aside {
      top: 64px; bottom: 18px; width: 296px; padding: 16px;
      background: var(--paper); border: 1px solid var(--rule); border-radius: 16px;
      box-shadow: 0 7px 28px #152b231f; overflow: auto; overscroll-behavior: contain;
    }
    aside[data-compact] { bottom: auto; max-height: 34vh; }
    header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
    h2 { margin: 0; font-size: 17px; font-weight: 700; }
    #open { top: 70px; padding: 7px 13px; background: var(--paper); border-radius: 99px; }
    button, input, textarea, select { font: inherit; color: inherit; }
    button { background: var(--field); border: 1px solid var(--rule); border-radius: 8px; cursor: pointer; padding: 5px 9px; }
    button:hover:not(:disabled) { background: var(--selected); }
    button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    button:disabled { opacity: .52; cursor: default; }
    #close { font-size: 19px; line-height: 1; width: 30px; height: 30px; padding: 0; }
    nav { display: grid; gap: 3px; }
    nav button { display: flex; width: 100%; text-align: start; justify-content: space-between;
      align-items: baseline; gap: 8px; border-color: transparent; background: transparent; padding: 9px 10px; }
    nav button span:first-child { overflow-wrap: anywhere; }
    nav button[aria-pressed="true"] { background: var(--selected); color: var(--accent); font-weight: 700; }
    nav button span + span { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
    .actions { display: flex; flex-wrap: wrap; gap: 6px; padding-top: 12px; margin-top: 12px; border-top: 1px solid var(--rule); }
    label { display: block; font-weight: 600; margin: 7px 0 5px; }
    input, textarea, select { width: 100%; background: var(--field); border: 1px solid var(--rule); border-radius: 7px; padding: 6px 8px; }
    .topic-setting { display: flex; align-items: center; gap: 7px; font-weight: 400; }
    .topic-setting input { width: auto; margin: 0; }
    textarea { resize: vertical; min-height: 90px; }
    form { margin-top: 12px; }
    form .actions { border: 0; padding-top: 0; margin-top: 8px; }
    form button[type="submit"] { color: var(--accent); font-weight: 700; }
    p { color: var(--muted); font-size: 12px; margin: 10px 0 0; }
    @media (max-width: 959px) {
      aside { top: 58px; bottom: auto; max-height: min(40vh, 440px); width: min(296px, calc(100% - 28px)); }
    }
  `;

  function element(tag, attributes = {}, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  }

  const button = (id, label, extra = {}) => element('button', { id, type: 'button', ...extra }, label);
  const label = (control, text) => element('label', { for: control }, text);
  const actionsRow = (...children) => element('div', { class: 'actions' }, ...children);
  const form = (id, saveId, saveLabel, ...fields) => element('form', { id, hidden: '' }, ...fields,
    actionsRow(button(saveId, saveLabel, { type: 'submit' }), element('button', { type: 'button', 'data-cancel': '' }, '取消')));

  function create(actions) {
    const host = document.createElement('div');
    host.id = 'exam-organizer-host';
    const root = host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
    root.adoptedStyleSheets = [sheet];
    root.append(element('div', { class: 'shell' },
      button('open', '主题导航', { hidden: '' }),
      element('aside', { id: 'panel', 'aria-labelledby': 'panel-title' },
        element('header', {}, element('h2', { id: 'panel-title' }, '主题导航'),
          button('close', '×', { 'aria-label': '关闭目录' })),
        element('nav', { id: 'topics', 'aria-label': '题目' }),
        element('label', { class: 'topic-setting' }, element('input', { id: 'include-topic', type: 'checkbox' }), '发送时附带当前题目'),
        actionsRow(button('fill-outline', '填入大纲提示'), button('import', '导入所选大纲'), button('add', '添加题目'),
          button('rename', '重命名'), button('delete', '删除题目'), button('assign', '归类问答')),
        form('outline-form', 'save-outline', '导入', label('outline-text', '每行一个题目，可编辑'),
          element('textarea', { id: 'outline-text', rows: '5', required: '' })),
        form('topic-form', 'save-topic', '保存', label('topic-name', '题目名称'),
          element('input', { id: 'topic-name', maxlength: '160', required: '' })),
        form('delete-form', 'confirm-delete', '确认删除', element('p', { id: 'delete-description' })),
        form('assign-form', 'save-assignment', '保存归类', label('assign-message', '选择开头的提问'),
          element('select', { id: 'assign-message', required: '' }), label('assign-topic', '归到题目'),
          element('select', { id: 'assign-topic' }), element('p', {}, '找不到提问时，先滚动到该条消息。')),
        element('p', { id: 'status', role: 'status' }))));

    const $ = id => root.getElementById(id);
    const nav = $('topics');
    const forms = [...root.querySelectorAll('form')];
    const assignmentForm = $('assign-form');
    const deleteForm = $('delete-form');
    const deleteDescription = $('delete-description');
    const messagePicker = $('assign-message');
    const topicPicker = $('assign-topic');
    let view;
    let listSignature;
    let renameId = '';
    let deleteId = '';

    function describeDeletion(topic) {
      const description = `删除「${topic.name}」？相关问答仍在全部对话中，并会取消归类。`;
      if (deleteDescription.textContent !== description) deleteDescription.textContent = description;
    }

    function showForm(id, control) {
      for (const form of forms) form.hidden = form.id !== id;
      if (control) $(control).focus();
    }

    const cancel = () => showForm('');
    for (const button of root.querySelectorAll('[data-cancel]')) button.onclick = cancel;
    $('include-topic').onchange = event => actions.includeTopic(event.target.checked);
    $('open').onclick = () => actions.toggle(true);
    $('close').onclick = () => { cancel(); actions.toggle(false); };
    $('fill-outline').onclick = () => { cancel(); actions.fillOutlinePrompt(); };
    $('import').onclick = () => {
      const outline = ExamModel.outline(view.selection);
      if (!outline) return;
      $('outline-text').value = outline;
      showForm('outline-form', 'outline-text');
    };
    $('add').onclick = () => {
      renameId = '';
      $('topic-name').value = '';
      showForm('topic-form', 'topic-name');
    };
    $('rename').onclick = () => {
      const topic = view.state.topics.find(item => item.id === view.state.active);
      if (!topic) return;
      renameId = topic.id;
      $('topic-name').value = topic.name;
      showForm('topic-form', 'topic-name');
      $('topic-name').select();
    };
    $('delete').onclick = () => {
      const topic = view.state.topics.find(item => item.id === view.state.active);
      if (!topic) return;
      deleteId = topic.id;
      describeDeletion(topic);
      showForm('delete-form');
      deleteForm.querySelector('[data-cancel]').focus();
    };
    function updateOptions(select, items) {
      const current = select.options;
      if (current.length === items.length && items.every(([value, name], index) =>
        current[index].value === value && current[index].text === name)) return;
      const selected = select.value;
      select.replaceChildren(...items.map(([value, name]) => new Option(name, value)));
      select.value = items.some(([value]) => value === selected) ? selected : '';
    }

    function updateAssignmentPickers() {
      const { thread, state } = view;
      if (!thread) return;
      const options = [...thread.groups.values()].map(({ id, user }, index) => {
        const excerpt = ExamChat.normalize(ExamChat.userText({ user }));
        const description = excerpt.length > 50 ? `${excerpt.slice(0, 50)}…` : excerpt || '附件消息';
        const name = state.topics.find(topic => topic.id === state.assignments[id])?.name;
        return [id, `${index + 1}. ${description}${name ? ` · ${name}` : ''}`];
      });
      updateOptions(messagePicker, [['', '请选择一组问答'], ...options]);
      updateOptions(topicPicker, [['', '取消归类'], ...state.topics.map(topic => [topic.id, topic.name])]);
    }

    $('assign').onclick = () => {
      if (!view.thread) return;
      updateAssignmentPickers();
      messagePicker.value = '';
      topicPicker.value = view.state.active;
      showForm('assign-form', 'assign-message');
    };
    messagePicker.onchange = () => {
      topicPicker.value = view.state.assignments[messagePicker.value] ?? view.state.active;
    };
    $('outline-form').onsubmit = event => {
      event.preventDefault();
      const names = $('outline-text').value.split(/\r?\n/).map(ExamModel.title).filter(Boolean);
      if (!names.length) return actions.notice('请至少填写一个题目。');
      actions.add(names);
      cancel();
    };
    $('topic-form').onsubmit = event => {
      event.preventDefault();
      const name = ExamModel.title($('topic-name').value);
      if (!name) return actions.notice('请填写题目名称。');
      if (view.state.topics.some(topic => topic.id !== renameId && topic.name === name)) return actions.notice('已有同名题目。');
      if (renameId) actions.rename(renameId, name);
      else actions.add([name]);
      cancel();
    };
    deleteForm.onsubmit = event => {
      event.preventDefault();
      if (view.state.topics.some(topic => topic.id === deleteId)) actions.delete(deleteId);
      cancel();
    };
    assignmentForm.onsubmit = event => {
      event.preventDefault();
      const id = messagePicker.value;
      if (!view.thread?.groups.has(id)) return actions.notice('这组问答当前不可见，请重新选择。');
      actions.assign(id, topicPicker.value);
      cancel();
    };

    function render(next) {
      view = next;
      const { state, ready, thread, selection, status } = next;
      $('panel').hidden = !state.open;
      $('panel').toggleAttribute('data-compact', !thread);
      $('open').hidden = state.open;
      $('include-topic').checked = state.includeTopic;
      $('include-topic').disabled = !ready;
      $('import').disabled = !ready || !selection;
      $('add').disabled = !ready;
      $('rename').disabled = !ready || !state.active;
      $('delete').disabled = !ready || !state.active;
      $('assign').disabled = !ready || !thread?.groups.size || !state.topics.length;
      if ($('status').textContent !== status) $('status').textContent = status;
      if (!assignmentForm.hidden) updateAssignmentPickers();
      if (!deleteForm.hidden) {
        const topic = state.topics.find(item => item.id === deleteId);
        if (!topic) cancel();
        else describeDeletion(topic);
      }

      const counts = new Map();
      for (const topic of Object.values(state.assignments)) {
        counts.set(topic, (counts.get(topic) ?? 0) + 1);
      }
      const topics = [{ id: '', name: '全部对话' }, ...state.topics];
      const signature = JSON.stringify([topics, state.active, [...counts]]);
      if (signature === listSignature) return;
      listSignature = signature;

      const focus = root.activeElement?.dataset.topicId;
      nav.replaceChildren(...topics.map(topic => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.topicId = topic.id;
        button.setAttribute('aria-pressed', String(state.active === topic.id));
        const name = document.createElement('span');
        name.textContent = topic.name;
        button.append(name);
        if (topic.id) {
          const count = document.createElement('span');
          count.textContent = String(counts.get(topic.id) ?? 0);
          button.append(count);
        }
        button.onclick = () => { cancel(); actions.select(topic.id); };
        return button;
      }));
      if (focus !== undefined) [...nav.children].find(button => button.dataset.topicId === focus)?.focus({ preventScroll: true });
    }

    document.body.append(host);
    return { host, render, cancel };
  }

  globalThis.ExamPanel = { create };
})();

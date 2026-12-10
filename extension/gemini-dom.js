(() => {
  'use strict';

  if (location.hostname !== 'gemini.google.com') return;

  const editor = 'chat-window input-area-v2 rich-textarea [contenteditable="true"][role="textbox"]';
  const rowSelector = '.conversation-container';
  const submitButton = 'gem-icon-button.send-button.submit button';
  const sendSelector = `${submitButton}, [data-test-id="send-button-container"] button`;
  const sendLabel = /^(?:send(?: message| prompt)?|发送(?:消息|提示词)?|傳送(?:訊息|提示)?)$/i;

  function key() {
    const path = location.pathname.match(/^\/(?:u\/(\d+)\/)?app\/([a-f0-9]{16})\/?$/i);
    return path ? `${ExamModel.keyPrefix}gemini:${path[1] ?? '0'}:${path[2].toLowerCase()}` : null;
  }

  function composer() {
    const visible = [...document.querySelectorAll(editor)].filter(input => input.getClientRects().length);
    return visible.length === 1 ? visible[0] : null;
  }

  function controls(input) {
    return input?.closest('input-area-v2');
  }

  function isSendButton(button) {
    return button.getClientRects().length > 0 && (button.matches(submitButton) ||
      (button.matches(sendSelector) && sendLabel.test(button.getAttribute('aria-label')?.trim() ?? '')));
  }

  function read(input) {
    const history = input.closest('chat-window')?.querySelector('#chat-history');
    const main = input.closest('main');
    if (!history || !main?.contains(history)) return null;

    const groups = new Map();
    const turns = [];
    const rows = new Set(history.querySelectorAll(rowSelector));
    for (const element of rows) {
      const id = element.id;
      const users = element.querySelectorAll('user-query');
      if (!/^[a-f0-9]{16}$/i.test(id) || groups.has(id) || users.length !== 1 || element.contains(input)) return null;
      groups.set(id, { id, element, user: users[0], answered: false });
      turns.push({ element, owner: id });
    }
    for (const message of history.querySelectorAll('user-query, model-response')) {
      const row = message.closest(rowSelector);
      if (!rows.has(row)) return null;
      if (message.matches('model-response')) groups.get(row.id).answered = true;
    }
    return groups.size ? { main, input, groups, turns } : null;
  }

  function userText(user, text) {
    return [...user.querySelectorAll('.query-text .query-text-line')].map(text).join('\n');
  }

  globalThis.ExamGemini = { key, composer, controls, sendSelector, isSendButton, read, userText };
})();

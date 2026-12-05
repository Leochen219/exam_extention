'use strict';

importScripts('model.js');

let writes = Promise.resolve();

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== 'exam-organizer:update' || sender.id !== chrome.runtime.id) return;
  const { key, operation } = message;
  if (typeof key !== 'string' || !key.startsWith(ExamModel.keyPrefix) ||
      !ExamModel.validId(key.slice(ExamModel.keyPrefix.length))) return;

  const task = writes.then(async () => {
    const state = ExamModel.read((await chrome.storage.local.get(key))[key]);
    const next = ExamModel.apply(state, operation);
    if (state === next) return state;
    next.revision = state.revision + 1;
    await chrome.storage.local.set({ [key]: next });
    return next;
  });
  writes = task.catch(() => {});
  task.then(state => reply({ state }), () => reply({ error: true }));
  return true;
});

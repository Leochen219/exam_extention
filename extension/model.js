(() => {
  'use strict';

  const keyPrefix = 'exam-organizer:v1:';
  const validId = value => typeof value === 'string' && /^[A-Za-z0-9_:-]{1,200}$/.test(value);
  const title = value => typeof value === 'string' ? value.trim().slice(0, 160) : '';
  const empty = () => ({ revision: 0, topics: [], assignments: {}, active: '', open: true, includeTopic: true });

  function read(raw) {
    if (!raw || !Array.isArray(raw.topics)) return empty();
    const topics = raw.topics.filter(topic => validId(topic?.id) && title(topic.name));
    const ids = new Set(topics.map(topic => topic.id));
    const assignments = Object.fromEntries(Object.entries(raw.assignments ?? {})
      .filter(([id, topic]) => validId(id) && ids.has(topic)));
    return {
      revision: Number.isSafeInteger(raw.revision) ? raw.revision : 0,
      topics, assignments, active: ids.has(raw.active) ? raw.active : '', open: raw.open !== false, includeTopic: raw.includeTopic !== false
    };
  }

  function apply(state, operation) {
    const hasTopic = id => state.topics.some(topic => topic.id === id);
    switch (operation?.type) {
      case 'add': {
        if (!Array.isArray(operation.topics)) return state;
        const added = [];
        const ids = new Set(state.topics.map(topic => topic.id));
        const names = new Set(state.topics.map(topic => topic.name));
        for (const item of operation.topics) {
          const name = title(item?.name);
          if (!name || !validId(item.id) || ids.has(item.id) || names.has(name)) continue;
          added.push({ id: item.id, name });
          ids.add(item.id);
          names.add(name);
        }
        return added.length ? { ...state, topics: [...state.topics, ...added] } : state;
      }
      case 'rename': {
        const name = title(operation.name);
        if (!name || !hasTopic(operation.topicId) || state.topics.some(topic => topic.name === name)) return state;
        const topics = state.topics.map(topic => topic.id === operation.topicId ? { ...topic, name } : topic);
        return { ...state, topics };
      }
      case 'delete': {
        const { topicId } = operation;
        if (!topicId || !hasTopic(topicId)) return state;
        return {
          ...state,
          topics: state.topics.filter(topic => topic.id !== topicId),
          assignments: Object.fromEntries(Object.entries(state.assignments).filter(([, topic]) => topic !== topicId)),
          active: state.active === topicId ? '' : state.active
        };
      }
      case 'select':
        return (operation.topicId === '' || hasTopic(operation.topicId)) && operation.topicId !== state.active
          ? { ...state, active: operation.topicId } : state;
      case 'open':
        return typeof operation.open === 'boolean' && operation.open !== state.open
          ? { ...state, open: operation.open } : state;
      case 'includeTopic':
        return typeof operation.includeTopic === 'boolean' && operation.includeTopic !== state.includeTopic
          ? { ...state, includeTopic: operation.includeTopic } : state;
      case 'assign': {
        const { messageId, topicId, onlyIfUnassigned } = operation;
        if (!validId(messageId) || (topicId !== '' && !hasTopic(topicId))) return state;
        if (Object.hasOwn(state.assignments, messageId) && onlyIfUnassigned) return state;
        const assignments = { ...state.assignments, [messageId]: topicId };
        if (!topicId) delete assignments[messageId];
        return { ...state, assignments };
      }
      default:
        return state;
    }
  }

  function outline(text) {
    const lines = text.split(/\r?\n/).map(line => line.trim()
      .replace(/^(?:#{1,6}\s+|[-*•]\s+)+/, '')
      .replace(/^\*\*(.*)\*\*$/, '$1').replaceAll('**', '').trim()).filter(Boolean);
    const numbered = lines.filter(line => /^(?:第\s*[\d０-９一二三四五六七八九十百]+\s*[题題]|[Qq]\s*\d+\b|问题\s*[\d０-９]+|[（(][\d０-９]+[）)]|[\d０-９一二三四五六七八九十百]+[、.．:：)）](?![\d０-９]))/.test(line));
    return [...new Set((numbered.length ? numbered : lines).map(title))].join('\n');
  }

  globalThis.ExamModel = { keyPrefix, validId, title, empty, read, apply, outline };
})();

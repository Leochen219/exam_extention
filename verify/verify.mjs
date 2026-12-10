import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const extension = fileURLToPath(new URL('../extension/', import.meta.url));
const fixture = await readFile(new URL('./chat.html', import.meta.url));
const browser = [process.argv[2], process.env.EXAM_BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean).find(existsSync);
assert(browser, '请传入 Edge / Chrome 的可执行文件路径');

const profile = await mkdtemp(join(tmpdir(), 'exam-organizer-'));
const browserLog = [];
// Edge's Windows compatibility relaunch can lose the inherited DevTools pipe.
const edgeStartup = process.platform === 'win32' && /(?:^|[\\/])msedge\.exe$/i.test(browser)
  ? ['--edge-skip-compat-layer-relaunch'] : [];
const child = spawn(browser, [
  ...edgeStartup,
  `--user-data-dir=${profile}`, '--headless=new', '--remote-debugging-pipe',
  '--enable-unsafe-extension-debugging',
  '--no-first-run', '--disable-background-networking', '--host-resolver-rules=MAP chatgpt.com ~NOTFOUND, MAP gemini.google.com ~NOTFOUND',
  '--disable-component-update', '--disable-sync', 'about:blank'
], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'] });
child.stdout.resume();
child.stderr.on('data', bytes => browserLog.push(String(bytes)));
child.stdio[3].on('error', error => browserLog.push(error.message));
const exited = once(child, 'exit');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(check, description, timeout = 7000) {
  const limit = Date.now() + timeout;
  while (Date.now() < limit) {
    const result = await check();
    if (result) return result;
    await sleep(25);
  }
  throw new Error(`超时：${description}`);
}

let closeBrowser;
try {
  let sequence = 0;
  let sessionId;
  const pending = new Map();
  const errors = [];
  const origin = 'https://chatgpt.com';
  const geminiOrigin = 'https://gemini.google.com';
  const path = '/c/exam-fixture-a';
  const requests = [];
  const contexts = new Set();

  function protocol(method, params = {}, session) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`CDP 超时：${method}`)); }, 8000);
      pending.set(id, { resolve, reject, timeout });
      child.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId: session })}\0`);
    });
  }
  const command = (method, params) => protocol(method, params, sessionId);

  async function onMessage(message) {
    const {id, method, result, error, params} = JSON.parse(message);
    if (pending.has(id)) {
      const { resolve, reject, timeout } = pending.get(id);
      clearTimeout(timeout);
      pending.delete(id);
      if (error) reject(new Error(error.message));
      else resolve(result);
    }
    if (method === 'Runtime.executionContextCreated') contexts.add(params.context.id);
    if (method === 'Runtime.executionContextDestroyed') contexts.delete(params.executionContextId);
    if (method === 'Runtime.executionContextsCleared') contexts.clear();
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    if (method === 'Fetch.requestPaused') {
      const url = params.request.url;
      const serve = params.resourceType === 'Document' && (url === `${origin}/` || url.startsWith(`${origin}/c/`) ||
        /^https:\/\/gemini\.google\.com\/(?:u\/\d+\/)?app(?:\/[a-f0-9]{16})?(?:[/?#]|$)/.test(url));
      requests.push([params.request.url, params.resourceType, serve]);
      try {
        await command('Fetch.fulfillRequest', {
          requestId: params.requestId,
          responseCode: serve ? 200 : 404,
          responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
          body: serve ? fixture.toString('base64') : ''
        });
      } catch (failure) { errors.push(failure.message); }
    }
  }

  let remaining = '';
  child.stdio[4].setEncoding('utf8').on('data', bytes => {
    const messages = (remaining + bytes).split('\0');
    remaining = messages.pop();
    for (const message of messages) if (message) void onMessage(message);
  });

  const version = await protocol('Browser.getVersion');
  closeBrowser = () => child.stdio[3].write(`${JSON.stringify({ id: ++sequence, method: 'Browser.close' })}\0`);
  const { id: extensionId } = await protocol('Extensions.loadUnpacked', { path: extension });
  assert(extensionId, '浏览器应加载解压缩的扩展');
  const { targetInfos } = await protocol('Target.getTargets');
  const tab = targetInfos.find(target => target.type === 'page' && target.url === 'about:blank');
  assert(tab, '浏览器应有一个空白页');
  ({ sessionId } = await protocol('Target.attachToTarget', { targetId: tab.targetId, flatten: true }));

  async function page(expression, contextId) {
    const result = await command('Runtime.evaluate', { expression, contextId, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }

  async function watchChatScans() {
    const context = await until(async () => {
      for (const id of contexts) {
        if (await page(`typeof ExamChat === 'object' && typeof ExamChat.read === 'function'`, id)) return id;
      }
    }, '找到扩展的隔离执行环境');
    await page(`(() => {
      const counts = { threads: 0, composers: 0 };
      const read = ExamChat.read;
      ExamChat.read = (...args) => { counts.threads += 1; return read(...args); };
      const querySelectorAll = document.querySelectorAll.bind(document);
      document.querySelectorAll = selector => {
        if (/prompt-textarea|data-composer-markdown|rich-textarea/.test(selector)) counts.composers += 1;
        return querySelectorAll(selector);
      };
      globalThis.fixtureChatScans = () => counts;
    })()`, context);
    return () => page('fixtureChatScans()', context);
  }

  const settleFrames = () => page('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))');

  const panel = `document.querySelector('#exam-organizer-host')?.shadowRoot`;
  const control = id => `${panel}.getElementById(${JSON.stringify(id)})`;
  const click = id => page(`${control(id)}.click()`);
  const get = id => page(`${control(id)}.value`);
  const fill = (id, value) => page(`(${control(id)}).value = ${JSON.stringify(value)}`);
  const visible = () => page(`[...document.querySelectorAll('#thread article')].filter(node => getComputedStyle(node).display !== 'none').map(node => node.querySelector('[data-message-id]').dataset.messageId)`);
  const topic = title => page(`[...${control('topics')}.querySelectorAll('button')].find(button => button.firstElementChild.textContent.trim() === ${JSON.stringify(title)}).click()`);
  const selected = () => page(`${control('topics')}.querySelector('[aria-pressed="true"]')?.firstElementChild.textContent`);

  async function expectVisible(ids) {
    await until(async () => JSON.stringify(await visible()) === JSON.stringify(ids), `显示 ${ids.join(', ')}`);
  }

  async function typeIntoComposer(text, input) {
    await page(`document.querySelector(${JSON.stringify(input)}).focus()`);
    await command('Input.insertText', { text });
  }

  async function sendByClick(text, input = '#prompt-textarea', send = '[data-testid="send-button"]') {
    await typeIntoComposer(text, input);
    const {x, y} = await page(`(() => { const r = document.querySelector(${JSON.stringify(send)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  async function sendByEnter(text, input = '#prompt-textarea') {
    await typeIntoComposer(text, input);
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  }

  const first = '第 1 题 代数';
  const second = '第 2 题 平面几何';
  const all = '全部对话';
  const original = ['original', 'outline'];
  const q1 = ['u-2', 'a-u-2'];
  const q2 = ['u-4', 'a-u-4'];
  const q3 = ['u-6', 'a-u-6'];

  await command('Runtime.enable');
  await command('Fetch.enable', { patterns: [{urlPattern: '*'}] });
  await command('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  const navigation = await command('Page.navigate', { url: origin + path });
  assert(!navigation.errorText, navigation.errorText);
  try {
    await until(async () => {
      if (errors.length) throw new Error(errors.join('\n'));
      return page(`Boolean(${panel}?.getElementById('topics'))`);
    }, '扩展在测试页注入');
  } catch (failure) {
    console.error(JSON.stringify({ requests, page: await page(`({ url: location.href, title: document.title, ready: document.readyState, model: typeof ExamModel, extension: !!document.querySelector('#exam-organizer-host') })`) }));
    throw failure;
  }
  console.log(`PASS ${version.product} 加载解压缩的扩展`);
  await expectVisible(original);

  await page(`(() => { const range = document.createRange(); range.selectNodeContents(document.querySelector('#outline')); getSelection().removeAllRanges(); getSelection().addRange(range); })()`);
  await until(() => page(`!${control('import')}.disabled`), '选择试卷大纲');
  await click('import');
  assert.equal(await get('outline-text'), '第 1 题 代数\n第 2 题 几何\n第 3 题 概率');
  await fill('outline-text', (await get('outline-text')).replace('第 2 题 几何', second));
  await click('save-outline');
  await until(() => page(`${control('topics')}.querySelectorAll('button').length === 4`), '导入编辑后的三道题');
  await click('add');
  await fill('topic-name', '附加题');
  await click('save-topic');
  await topic('附加题');
  await click('rename');
  await fill('topic-name', '选做题');
  await click('save-topic');
  assert.equal(await selected(), '选做题');
  console.log('PASS 导入所选大纲，编辑识别结果，手动添加与改名');

  await topic(first);
  await expectVisible([]);
  assert.equal(await page(`${control('include-topic')}.checked`), true);
  await page(`(() => { const node = document.querySelector('#prompt-textarea'); node.focus(); node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); document.execCommand('insertText', false, '拼'); })()`);
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), '拼');
  await page(`document.querySelector('#prompt-textarea').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))`);
  await until(() => page(`document.querySelector('#prompt-textarea').innerText === ${JSON.stringify(`【当前题目：${first}】　拼`)}`), '输入法完成后附带题目');
  await page(`document.querySelector('#prompt-textarea').focus(); document.execCommand('selectAll'); document.execCommand('delete')`);
  await typeIntoComposer('保留  原文', '#prompt-textarea');
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), `【当前题目：${first}】　保留  原文`);
  await topic(second);
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), `【当前题目：${second}】　保留  原文`);
  await topic(all);
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), '保留  原文');
  await topic(first);
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), `【当前题目：${first}】　保留  原文`);
  await page(`(() => { const node = document.querySelector('#prompt-textarea'); node.focus(); const range = document.createRange(); range.setStart(node.firstChild, 1); range.setEnd(node.firstChild, 5); getSelection().removeAllRanges(); getSelection().addRange(range); document.execCommand('insertText', false, '自定义'); })()`);
  const editedDraft = await page(`document.querySelector('#prompt-textarea').innerText`);
  await topic(second);
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), editedDraft);
  await page(`document.querySelector('#prompt-textarea').focus(); document.execCommand('selectAll'); document.execCommand('delete')`);
  await typeIntoComposer('删除标签后的问题', '#prompt-textarea');
  await page(`(() => { const node = document.querySelector('#prompt-textarea'); node.focus(); const range = document.createRange(); range.setStart(node.firstChild, 0); range.setEnd(node.firstChild, ${JSON.stringify(`【当前题目：${second}】　`)}.length); getSelection().removeAllRanges(); getSelection().addRange(range); document.execCommand('delete'); })()`);
  await topic(first);
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), '删除标签后的问题');
  await page(`document.querySelector('#prompt-textarea').focus(); document.execCommand('selectAll'); document.execCommand('delete')`);
  await typeIntoComposer('第一行\n第二行', '#prompt-textarea');
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), `【当前题目：${first}】　第一行\n第二行`);
  await topic(second);
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), `【当前题目：${second}】　第一行\n第二行`);
  await page(`(() => { const node = document.querySelector('#prompt-textarea'); node.replaceChildren(); for (const text of [${JSON.stringify(`【当前题目：${second}】　第一行`)}, '第二行']) { const p = document.createElement('p'); p.textContent = text; node.append(p); } node.dispatchEvent(new InputEvent('input', { bubbles: true })); node.focus(); getSelection().setBaseAndExtent(node.firstChild.firstChild, node.firstChild.firstChild.length, node.firstChild.firstChild, node.firstChild.firstChild.length); })()`);
  await topic(first);
  assert.equal(await page(`(() => { const s = getSelection(); const node = document.querySelector('#prompt-textarea'); const p = node.firstChild; if (!p.contains(s.anchorNode)) return false; const r = document.createRange(); r.selectNodeContents(p); r.setEnd(s.anchorNode, s.anchorOffset); return r.toString() === p.textContent; })()`), true);
  await page(`(() => { const node = document.querySelector('#prompt-textarea'); node.focus(); const text = node.lastChild.firstChild; getSelection().setBaseAndExtent(text, 0, text, 0); })()`);
  await topic(second);
  assert.equal(await page(`(() => { const s = getSelection(); const node = document.querySelector('#prompt-textarea'); const p = node.lastChild; if (!p.contains(s.anchorNode)) return false; const r = document.createRange(); r.selectNodeContents(p); r.setEnd(s.anchorNode, s.anchorOffset); return r.toString() === '';  })()`), true);
  await page(`document.querySelector('#prompt-textarea').focus(); document.execCommand('selectAll'); document.execCommand('delete')`);
  await topic(first);
  await typeIntoComposer('跨对话草稿', '#prompt-textarea');
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), `【当前题目：${first}】　跨对话草稿`);
  await page(`fixtureNavigate('exam-fixture-b')`);
  await until(() => selected().then(name => name === all), '切换对话清除旧题目标记');
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), '跨对话草稿');
  await page(`fixtureNavigate('exam-fixture-a')`);
  await until(() => selected().then(name => name === first), '返回原对话');
  await page(`document.querySelector('#prompt-textarea').focus(); document.execCommand('selectAll'); document.execCommand('delete')`);
  await typeIntoComposer('保留  原文', '#prompt-textarea');
  await click('include-topic');
  assert.equal(await page(`document.querySelector('#prompt-textarea').innerText`), '保留  原文');
  await page(`document.querySelector('#prompt-textarea').focus(); document.execCommand('selectAll'); document.execCommand('delete')`);
  await sendByClick('模拟失败');
  await expectVisible([]);
  await sendByClick('第一题： 为什么  x = 6？');
  try {
    await until(() => page(`document.querySelector('[data-message-id="a-u-2"] .answer-text')?.textContent === '正在推导…'`), '第一题回答流式输出');
  } catch (failure) {
    console.error({ errors, selected: await selected(), state: await page(`({
      path: location.pathname,
      status: ${control('status')}.textContent,
      draft: document.querySelector('#prompt-textarea').innerText,
      disabled: document.querySelector('[data-testid="send-button"]').disabled,
      turns: Array.from(document.querySelectorAll('#thread [data-message-id]'), node => [node.dataset.messageId, node.innerText])
    })`) });
    throw failure;
  }
  await page(`window.originalFormula = document.querySelector('[data-message-id="a-u-2"] math')`);
  await topic(second);
  await expectVisible([]);
  await until(() => page(`!document.querySelector('[data-testid="send-button"]').disabled`), '第一题生成结束');
  await sendByEnter('第二题怎么证明？');
  await expectVisible(q2);
  await until(() => page(`!document.querySelector('[data-testid="send-button"]').disabled`), '第二题生成结束');
  await topic(first);
  await expectVisible(q1);
  assert.equal(await page(`document.querySelector('[data-message-id="u-2"]').textContent`), '第一题： 为什么  x = 6？');
  assert(await page(`window.originalFormula === document.querySelector('[data-message-id="a-u-2"] math') && window.originalFormula.getBoundingClientRect().width > 0`));
  assert.equal(await page(`document.querySelector('[data-message-id="a-u-2"] code').textContent`), 'solve(x)');
  await until(() => page(`document.querySelector('[data-message-id="a-u-2"] img').naturalWidth === 1`), '图片渲染');
  await sendByEnter('回到第一题再追问');
  await topic(second);
  await until(() => page(`!document.querySelector('[data-testid="send-button"]').disabled`), '第一题再追问生成结束');
  await expectVisible(q2);
  await topic(first);
  await expectVisible([...q1, ...q3]);
  await topic(all);
  await expectVisible([...original, ...q1, ...q2, ...q3]);
  assert.equal(await page('location.pathname'), path);
  console.log('PASS 原生点击/Enter、失败发送、生成期间切题、原文、时间顺序、同一对话、公式/图片/代码节点');

  await click('assign');
  await fill('assign-message', 'u-4');
  await page(`${control('assign-message')}.dispatchEvent(new Event('change'))`);
  const firstId = await page(`[...${control('assign-topic')}.options].find(option => option.textContent === ${JSON.stringify(first)}).value`);
  await fill('assign-topic', firstId);
  await click('save-assignment');
  await topic(first);
  await expectVisible([...q1, ...q2, ...q3]);
  await click('assign');
  await fill('assign-message', 'u-4');
  await page(`${control('assign-message')}.dispatchEvent(new Event('change'))`);
  const secondId = await page(`[...${control('assign-topic')}.options].find(option => option.textContent === ${JSON.stringify(second)}).value`);
  await fill('assign-topic', secondId);
  await click('save-assignment');
  await expectVisible([...q1, ...q3]);
  const beforeReload = await page('performance.timeOrigin');
  await command('Page.reload');
  await until(() => page(`performance.timeOrigin !== ${beforeReload} && ${control('topics')}?.querySelector('[aria-pressed="true"]')?.firstElementChild.textContent === ${JSON.stringify(first)}`), '刷新恢复目录');
  assert.equal(await page(`${control('include-topic')}.checked`), false);
  assert.equal(await selected(), first);
  await expectVisible([...q1, ...q3]);
  await topic(second);
  await expectVisible(q2);
  assert(await page(`document.querySelector('[data-message-id="a-u-4"] math').getBoundingClientRect().width > 0`));
  console.log('PASS 手动归类与纠正，刷新恢复后复核两题和公式');

  await click('close');
  await expectVisible([...original, ...q1, ...q2, ...q3]);
  assert.equal(await page(`document.querySelector('main').hasAttribute('data-exam-organizer-rail')`), false);
  await click('open');
  await expectVisible(q2);
  await page(`document.querySelector('[data-message-id="u-2"]').removeAttribute('data-message-author-role')`);
  await expectVisible([...original, ...q1, ...q2, ...q3]);
  assert.match(await page(`${control('status')}.textContent`), /识别/);
  await page(`document.querySelector('[data-message-id="u-2"]').dataset.messageAuthorRole = 'user'`);
  await expectVisible(q2);
  await page(`(() => { const main = document.querySelector('main'); const layout = document.createElement('article');
    layout.dataset.testid = 'conversation-turn-outer-layout'; main.before(layout); layout.append(main); })()`);
  await until(async () => {
    assert.deepEqual(errors, []);
    return JSON.stringify(await visible()) === JSON.stringify([...original, ...q1, ...q2, ...q3]);
  }, '遇到包住整个聊天区的未知结构时恢复全部原生消息');
  await page(`(() => { const main = document.querySelector('main'); main.parentElement.replaceWith(main); })()`);
  await expectVisible(q2);
  await page(`(() => {
    for (const id of ['u-2', 'a-u-2']) document.querySelector('[data-message-id="' + id + '"]').closest('article').remove();
  })()`);
  await settleFrames();
  await page(`fixtureRebuildOldRoute('exam-fixture-b');
    append({ id: 'unseen-old-route', role: 'user', text: '旧对话里之前未挂载的历史提问' });`);
  await until(() => page(`${control('status')}.textContent.includes('无法识别')`), '重建的旧对话混入未见过的历史提问时仍保持回退');
  await expectVisible([...original, ...q1, ...q2, ...q3, 'unseen-old-route']);
  assert.equal(await page(`${control('assign')}.disabled`), true);
  await page('fixtureLoadRoute()');
  await expectVisible(['original-b', 'outline-b']);
  await until(() => page(`${control('topics')}.querySelectorAll('button').length === 1`), '另一对话的目录独立');
  await page(`fixtureNavigate('exam-fixture-a')`);
  await expectVisible(q2);
  assert.equal(await selected(), second);
  assert.deepEqual(errors, []);
  console.log('PASS 关闭恢复、结构变化回退、修复后重新筛选、切换对话隔离');

  const { data } = await command('Extensions.getStorageItems', { id: extensionId, storageArea: 'local' });
  const storageKey = 'exam-organizer:v1:exam-fixture-a';
  assert.deepEqual(Object.keys(data), [storageKey]);
  assert.deepEqual(Object.keys(data[storageKey]).sort(), ['active', 'assignments', 'includeTopic', 'open', 'revision', 'topics']);
  assert.equal(data[storageKey].includeTopic, false);
  assert.deepEqual(data[storageKey].assignments, { 'u-2': firstId, 'u-4': secondId, 'u-6': firstId });
  assert(!JSON.stringify(data).includes('第一题： 为什么'));
  console.log('PASS 实际扩展存储仅保存目录、已确认的归属和界面状态');

  await command('Page.navigate', { url: origin + path });
  await until(() => page(`location.pathname === ${JSON.stringify(path)} && [...(${control('topics')}?.querySelectorAll('button') ?? [])].some(button => button.firstElementChild.textContent === ${JSON.stringify(first)})`), '返回旧版聊天布局');
  await topic(first);
  await expectVisible([...q1, ...q3]);
  await page(`document.querySelector('#prompt-textarea').replaceWith(Object.assign(document.createElement('textarea'), { id: 'prompt-textarea' }))`);
  await page(`document.querySelector('#prompt-textarea').disabled = true`);
  await until(() => page(`${control('status')}.textContent.includes('无法识别')`), '旧版输入框停用时恢复全部对话');
  await expectVisible([...original, ...q1, ...q2, ...q3]);
  await page(`document.querySelector('#prompt-textarea').disabled = false`);
  await expectVisible([...q1, ...q3]);
  const beforeGeminiStorage = await until(async () => {
    const result = await command('Extensions.getStorageItems', { id: extensionId, storageArea: 'local' });
    return result.data[storageKey]?.active === firstId && result.data[storageKey];
  }, '旧版聊天的选中状态已保存');

  const timelinePath = '/c/exam-fixture-timeline';
  const timelineComposer = '[data-composer-placement="thread"] [data-composer-markdown]';
  const timelineSend = '[data-composer-placement="thread"] button[type="submit"]';
  const outlineSelection = `(() => { const range = document.createRange(); range.selectNodeContents(document.querySelector('#outline')); getSelection().removeAllRanges(); getSelection().addRange(range); })()`;
  const visibleTimeline = () => page(`[...document.querySelectorAll('#thread [data-fixture-id]')].filter(node => node.getClientRects().length).map(node => node.dataset.fixtureId)`);
  const expectTimeline = ids => until(async () => JSON.stringify(await visibleTimeline()) === JSON.stringify(ids), `新结构下显示 ${ids.join(', ')}`);

  await command('Page.navigate', { url: origin + timelinePath });
  await until(() => page(`location.pathname === ${JSON.stringify(timelinePath)} && Boolean(document.querySelector('#outline') && ${control('topics')})`), '新聊天页面加载');
  await page(outlineSelection);
  await until(() => page(`!${control('import')}.disabled`), '从当前 ChatGPT 页面结构导入大纲');
  await click('import');
  await click('save-outline');
  await topic(first);
  await expectTimeline([]);

  await page(`document.querySelector(${JSON.stringify(timelineComposer)}).focus()`);
  await command('Input.insertText', { text: '新结构的第 1 题追问' });
  assert.equal(await page(`document.querySelector(${JSON.stringify(timelineComposer)}).innerText`), `【当前题目：${first}】　新结构的第 1 题追问`);
  const sendPosition = await page(`(() => { const r = document.querySelector(${JSON.stringify(timelineSend)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...sendPosition, button: 'left', clickCount: 1 });
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...sendPosition, button: 'left', clickCount: 1 });
  await until(() => page(`document.querySelector('[data-fixture-id="a-u-2"] .answer-text')?.textContent === '正在推导…'`), '新结构的回答正在生成');
  await topic('第 2 题 几何');
  await expectTimeline([]);
  await until(() => page(`!document.querySelector(${JSON.stringify(timelineSend)}).disabled`), '新结构的第 1 题回答完成');
  await page(`document.querySelector(${JSON.stringify(timelineComposer)}).focus()`);
  await command('Input.insertText', { text: '新结构的第 2 题追问' });
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await expectTimeline(q2);
  await until(() => page(`!document.querySelector(${JSON.stringify(timelineSend)}).disabled`), '新结构的第 2 题回答完成');
  await topic(first);
  await expectTimeline(q1);
  assert.equal(await page(`document.querySelector('[data-fixture-id="u-2"]').textContent`), `【当前题目：${first}】　新结构的第 1 题追问`);
  assert.equal(await page(`document.querySelector('[data-fixture-id="u-4"]').textContent`), '【当前题目：第 2 题 几何】　新结构的第 2 题追问');
  assert(await page(`document.querySelector('[data-fixture-id="a-u-2"] math').getBoundingClientRect().width > 0`));
  const timelineBeforeReload = await page('performance.timeOrigin');
  await command('Page.reload');
  await until(() => page(`performance.timeOrigin !== ${timelineBeforeReload} && ${control('topics')}?.querySelector('[aria-pressed="true"]')?.firstElementChild.textContent === ${JSON.stringify(first)}`), '刷新恢复新聊天页面的目录');
  await expectTimeline(q1);
  assert(await page(`document.querySelector('[data-fixture-id="a-u-2"] math').getBoundingClientRect().width > 0`));
  await topic(all);
  await expectTimeline([...original, ...q1, ...q2]);
  assert.deepEqual(errors, []);
  console.log('PASS 当前 ChatGPT 页面结构的范围识别、原生发送、生成期间切题、公式与刷新恢复');

  await page(`(() => {
    window.parkedTimelineTurn = document.querySelector('[data-turn-key="u-4"]').closest('[data-virtualized-turn]');
    window.parkedTimelineTurn.remove();
  })()`);
  await topic('第 2 题 几何');
  await expectTimeline([]);
  assert.equal(await page(`${control('topics')}.querySelector('[aria-pressed="true"]').lastElementChild.textContent`), '1');
  assert.match(await page(`${control('status')}.textContent`), /滚动/);
  await page(`document.querySelector('#thread').append(window.parkedTimelineTurn)`);
  await expectTimeline(q2);
  assert.equal(await page(`${control('topics')}.querySelector('[aria-pressed="true"]').lastElementChild.textContent`), '1');
  await until(() => page(`!${control('status')}.textContent.includes('滚动')`), '重新挂载后清除滚动提示');
  console.log('PASS 屏幕外问答延迟挂载时目录计数不变，重新挂载后恢复显示');

  await page(`window.parkedTimelineTurn.remove()`);
  await topic('第 2 题 几何');
  await expectTimeline([]);
  await click('assign');
  assert.equal(await page(`[...${control('assign-message')}.options].some(option => option.value === 'u-4')`), false);
  await fill('assign-message', 'u-2');
  await page(`${control('assign-message')}.dispatchEvent(new Event('change'))`);
  const timelineFirstId = await get('assign-topic');
  const timelineSecondId = await page(`[...${control('assign-topic')}.options].find(option => option.textContent === '第 2 题 几何').value`);
  await fill('assign-topic', timelineSecondId);
  await page(`document.querySelector('#thread').append(window.parkedTimelineTurn)`);
  await until(() => page(`[...${control('assign-message')}.options].some(option => option.value === 'u-4')`), '归类表单打开后新挂载的问答进入列表');
  assert.equal(await get('assign-message'), 'u-2');
  assert.equal(await get('assign-topic'), timelineSecondId);
  await fill('assign-message', 'u-4');
  await page(`${control('assign-message')}.dispatchEvent(new Event('change'))`);
  await fill('assign-topic', timelineFirstId);
  await click('save-assignment');
  await topic(first);
  await expectTimeline([...q1, ...q2]);
  console.log('PASS 手动归类列表随原生问答挂载更新，保留已有选择并正确保存新选问答');

  await click('assign');
  await fill('assign-message', 'u-2');
  await page(`${control('assign-message')}.dispatchEvent(new Event('change'))`);
  await fill('assign-topic', timelineSecondId);
  await click('save-assignment');
  await expectTimeline(q2);
  await click('delete');
  assert.match(await page(`${control('delete-description')}.textContent`), /第 1 题.*全部对话.*取消归类/);
  assert.equal(await page(`${panel}.activeElement.textContent`), '取消');
  await page(`${control('delete-form')}.querySelector('[data-cancel]').click()`);
  assert.equal(await selected(), first);
  await expectTimeline(q2);
  await click('delete');
  await click('confirm-delete');
  await until(() => selected().then(name => name === all), '删除所选题目后显示全部对话');
  await expectTimeline([...original, ...q1, ...q2]);
  await topic('第 2 题 几何');
  await expectTimeline(q1);
  await topic('第 3 题 概率');
  await click('delete');
  await click('confirm-delete');
  await until(() => selected().then(name => name === all), '删除空题目');
  const deleteBeforeReload = await page('performance.timeOrigin');
  await command('Page.reload');
  await until(() => page(`performance.timeOrigin !== ${deleteBeforeReload} && ${control('topics')}?.querySelectorAll('button').length === 2`), '刷新后保留删除结果');
  await expectTimeline([...original, ...q1, ...q2]);
  const { data: deleteData } = await command('Extensions.getStorageItems', { id: extensionId, storageArea: 'local' });
  const timelineSaved = deleteData['exam-organizer:v1:exam-fixture-timeline'];
  assert.deepEqual(timelineSaved.assignments, { 'u-2': timelineSecondId });
  assert.equal(timelineSaved.active, '');
  assert.deepEqual(timelineSaved.topics.map(topic => topic.name), ['第 2 题 几何']);
  console.log('PASS 取消、删除有归类和空题目、保留其他归类及刷新恢复');

  const chatScans = await watchChatScans();
  await page(`(() => {
    for (let index = 0; index < 160; index += 1) {
      append({ id: 'long-u-' + index, role: 'user', text: '示例提问 ' + index });
      append({ id: 'long-a-' + index, role: 'assistant', text: '示例回答 ' + index });
    }
    document.body.append(Object.assign(document.createElement('aside'), { id: 'fixture-unrelated' }));
  })()`);
  await topic('第 2 题 几何');
  await expectTimeline(q1);
  await settleFrames();
  const beforeStream = await chatScans();
  await page(`new Promise(resolve => {
    const reply = document.querySelector('[data-fixture-id="a-u-2"] .answer-text');
    const unrelated = document.querySelector('#fixture-unrelated');
    const form = document.querySelector(${JSON.stringify(timelineComposer)}).closest('form');
    const replyArea = document.createElement('textarea');
    const replyForm = document.createElement('form');
    const fragment = document.createElement('span');
    reply.replaceChildren(replyArea, replyForm, fragment);
    let step = 0;
    function stream() {
      const widget = document.createElement('div');
      widget.setAttribute('contenteditable', String(step % 2 === 0));
      widget.setAttribute('role', 'textbox');
      widget.textContent = '生成片段 ' + step;
      fragment.replaceChildren(widget);
      replyArea.id = 'fixture-reply-area-' + step;
      replyArea.setAttribute('role', step % 2 === 0 ? 'textbox' : 'group');
      replyForm.setAttribute('contenteditable', String(step % 2 === 0));
      unrelated.replaceChildren(document.createElement('div'));
      form.classList.toggle('fixture-streaming');
      form.closest('main').style.setProperty('--fixture-stream-step', String(step));
      if (++step < 12) requestAnimationFrame(stream);
      else resolve();
    }
    requestAnimationFrame(stream);
  })`);
  await settleFrames();
  assert.deepEqual(await chatScans(), beforeStream, '流式回答和页面局部更新无需重扫长对话或全页查找输入框');

  const beforeTyping = await chatScans();
  const longQuestion = '延迟显示用户提问';
  await typeIntoComposer(longQuestion, timelineComposer);
  await settleFrames();
  assert.deepEqual(await chatScans(), beforeTyping, '正常输入和题目标记无需重扫长对话或全页查找输入框');
  assert.equal(await page(`document.querySelector(${JSON.stringify(timelineComposer)}).innerText`), `【当前题目：第 2 题 几何】　${longQuestion}`);
  await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await expectTimeline([...q1, ...q3]);
  assert((await chatScans()).threads > beforeTyping.threads, '新挂载的问答需要重新识别');
  await page(`document.querySelector('[data-turn-key="long-u-0"]').setAttribute('data-turn-key', '!')`);
  await until(() => page(`${control('status')}.textContent.includes('无法识别')`), '长对话结构失效时恢复全部对话');
  assert.equal((await visibleTimeline()).length, 328);
  await page(`document.querySelector('[data-turn-key="!"]').setAttribute('data-turn-key', 'long-u-0')`);
  await expectTimeline([...q1, ...q3]);
  await page(`(() => {
    const turn = document.querySelector('[data-turn-key="long-u-0"]');
    const sibling = document.createElement('div');
    sibling.id = 'fixture-wrapper-sibling';
    turn.parentElement.append(sibling);
  })()`);
  await until(() => page(`(() => {
    const turn = document.querySelector('[data-turn-key="long-u-0"]');
    return turn.hasAttribute('data-exam-organizer-hidden') && !turn.parentElement.hasAttribute('data-exam-organizer-hidden');
  })()`), '长对话虚拟容器新增节点后保留筛选');
  await page(`document.querySelector('#fixture-wrapper-sibling').remove()`);
  await until(() => page(`document.querySelector('[data-turn-key="long-u-0"]').parentElement.hasAttribute('data-exam-organizer-hidden')`), '虚拟容器恢复后重新应用筛选');
  await page(`document.querySelector(${JSON.stringify(timelineComposer)}).closest('form').hidden = true`);
  await until(() => page(`${control('status')}.textContent.includes('无法识别')`), '长对话输入框暂时隐藏时恢复全部对话');
  await page(`document.querySelector(${JSON.stringify(timelineComposer)}).closest('form').hidden = false`);
  await expectTimeline([...q1, ...q3]);
  await page(`(() => {
    const style = document.createElement('style');
    style.textContent = 'html.fixture-root-hide-editor form[data-composer-placement="thread"] { display: none; }';
    document.head.append(style);
    document.documentElement.classList.add('fixture-root-hide-editor');
  })()`);
  await until(() => page(`${control('status')}.textContent.includes('无法识别')`), '根节点样式隐藏输入框时恢复全部对话');
  assert.equal((await visibleTimeline()).length, 328);
  await page(`document.documentElement.classList.remove('fixture-root-hide-editor')`);
  await expectTimeline([...q1, ...q3]);
  await page(`document.querySelector(${JSON.stringify(timelineComposer)}).closest('form').style.visibility = 'hidden'`);
  await until(() => page(`${control('status')}.textContent.includes('无法识别')`), '保留布局但隐藏的输入框应触发完整聊天');
  assert.equal((await visibleTimeline()).length, 328);
  await page(`document.querySelector(${JSON.stringify(timelineComposer)}).closest('form').style.visibility = ''`);
  await expectTimeline([...q1, ...q3]);
  await page(`document.querySelector(${JSON.stringify(timelineComposer)}).closest('form').inert = true`);
  await until(() => page(`${control('status')}.textContent.includes('无法识别')`), '不可交互的输入框应触发完整聊天');
  await page(`document.querySelector(${JSON.stringify(timelineComposer)}).closest('form').inert = false`);
  await expectTimeline([...q1, ...q3]);
  await until(() => page(`!document.querySelector(${JSON.stringify(timelineSend)}).disabled`), '长对话的上一条回答完成后才发送相同问句');

  const repeatedQuestion = '滚动后相同的问句';
  await page(`(() => {
    const oldQuestion = document.querySelector('[data-fixture-id="long-u-1"]');
    oldQuestion.textContent = ${JSON.stringify(`【当前题目：第 2 题 几何】　${repeatedQuestion}`)};
    window.fixtureOldQuestion = oldQuestion.closest('[data-virtualized-turn]');
    window.fixtureUnseenQuestion = window.fixtureOldQuestion.cloneNode(true);
    window.fixtureUnseenQuestion.removeAttribute('data-exam-organizer-hidden');
    const unseen = window.fixtureUnseenQuestion.querySelector('[data-turn-key]');
    unseen.dataset.turnKey = 'unseen-history';
    for (const marker of unseen.querySelectorAll('[data-fixture-id]')) marker.dataset.fixtureId += '-unseen';
    window.fixtureOldQuestion.remove();
  })()`);
  await settleFrames();
  await sendByEnter(repeatedQuestion, timelineComposer);
  await page(`document.querySelector('#thread').append(window.fixtureOldQuestion, window.fixtureUnseenQuestion)`);
  await expectTimeline([...q1, ...q3, 'u-8', 'a-u-8']);
  const assignedRepeated = await until(async () => {
    const result = await command('Extensions.getStorageItems', { id: extensionId, storageArea: 'local' });
    const assignments = result.data['exam-organizer:v1:exam-fixture-timeline'].assignments;
    return assignments['u-8'] === timelineSecondId && assignments;
  }, '新发送的相同问句保存归属');
  assert.equal(assignedRepeated['long-u-1'], undefined);
  assert.equal(assignedRepeated['unseen-history'], undefined);
  console.log('PASS 长对话中重挂载相同提问只归类新发送的消息');

  await until(() => page(`!document.querySelector(${JSON.stringify(timelineSend)}).disabled`), '相同问句的回复完成');
  const ambiguousQuestion = '歧义 滚动后相同的问句';
  await sendByEnter(ambiguousQuestion, timelineComposer);
  await page(`(() => {
    const text = ${JSON.stringify(`【当前题目：第 2 题 几何】　${ambiguousQuestion}`)};
    append({ id: 'ambiguous-one', role: 'user', text });
    append({ id: 'ambiguous-two', role: 'user', text });
  })()`);
  await until(() => page(`${control('status')}.textContent.includes('归属未确认')`), '出现两个可疑问句时停止自动归类');
  await page(`(() => {
    document.querySelector('[data-turn-key="ambiguous-two"]').parentElement.remove();
    const reply = document.createElement('article');
    reply.setAttribute('data-chatgpt-assistant-response', '');
    reply.textContent = '旧条目的回复';
    document.querySelector('[data-turn-key="ambiguous-one"]').append(reply);
  })()`);
  await until(() => page(`!!document.querySelector('[data-fixture-id="a-u-10"]')`), '真实的后一条回复出现');
  const afterAmbiguity = (await command('Extensions.getStorageItems', { id: extensionId, storageArea: 'local' })).data;
  const ambiguousAssignments = afterAmbiguity['exam-organizer:v1:exam-fixture-timeline'].assignments;
  assert.equal(ambiguousAssignments['ambiguous-one'], undefined);
  assert.equal(ambiguousAssignments['u-10'], undefined);
  console.log('PASS 候选消息出现歧义后即使移走一条也不会误归类');

  const interruptions = [
    ['interrupted-turn', 'u-12', '单条旧问句消失后重挂'],
    ['interrupted-viewport', 'u-14', '整个聊天记录消失后重挂'],
    ['interrupted-batch', 'u-16', '同一次 DOM 更新卸载重挂']
  ];
  for (const [historicalId, sentId, description] of interruptions) {
    await until(() => page(`!document.querySelector(${JSON.stringify(timelineSend)}).disabled`), '上一条回复完成');
    const interruptedQuestion = `${description} 验证卸载重挂旧问句`;
    await sendByEnter(interruptedQuestion, timelineComposer);
    await page(`append({ id: ${JSON.stringify(historicalId)}, role: 'user', text: ${JSON.stringify(`【当前题目：第 2 题 几何】　${interruptedQuestion}`)} })`);
    await until(async () => (await visibleTimeline()).includes(historicalId), '已经识别到尚未显示回复的候选问句');
    const detach = `(() => {
      const row = document.querySelector('[data-turn-key="${historicalId}"]').parentElement;
      window.fixtureParkedTurns = ${historicalId === 'interrupted-viewport'} ? [...document.querySelector('#thread').children] : [row];
      window.fixtureParkedTurns.forEach(node => node.remove());
    })()`;
    const reattach = `(() => {
      const reply = document.createElement('article');
      reply.setAttribute('data-chatgpt-assistant-response', '');
      reply.textContent = '重挂载后出现的旧回复';
      window.fixtureParkedTurns.at(-1).firstElementChild.append(reply);
      document.querySelector('#thread').append(...window.fixtureParkedTurns);
      window.fixtureRevealSubmitted();
    })()`;
    if (historicalId === 'interrupted-batch') await page(`${detach}; ${reattach}`);
    else {
      await page(detach);
      if (historicalId === 'interrupted-viewport') {
        await until(() => page(`${control('status')}.textContent.includes('无法识别')`), '聊天记录暂时无法识别');
      } else await settleFrames();
      await page(reattach);
    }
    await until(() => page(`!!document.querySelector('[data-fixture-id="a-${sentId}"]')`), '晚于旧条目的真实发送已出现');
    await settleFrames();
    const { data: afterInterruption } = await command('Extensions.getStorageItems', { id: extensionId, storageArea: 'local' });
    assert.equal(afterInterruption['exam-organizer:v1:exam-fixture-timeline'].assignments[historicalId], undefined, description);
  }
  console.log('PASS 行或整个记录卸载、同一次 DOM 更新复用旧节点时不会误归类');
  console.log('PASS 长对话中，流式更新和输入无需重扫，延迟挂载与结构恢复正常');

  const geminiId = '0123456789abcdef';
  const geminiPath = `/u/1/app/${geminiId}`;
  const geminiURL = geminiOrigin + geminiPath;
  const geminiInput = 'input-area-v2 rich-textarea [contenteditable="true"]';
  const geminiSend = 'input-area-v2 gem-icon-button.submit button';
  const geminiSecond = '第 2 题 几何';
  const geminiVisible = () => page(`[...document.querySelectorAll('#chat-history [data-fixture-id]')].filter(node => node.getClientRects().length).map(node => node.dataset.fixtureId)`);
  const expectGemini = ids => until(async () => JSON.stringify(await geminiVisible()) === JSON.stringify(ids), `Gemini 显示 ${ids.join(', ')}`);
  const geminiFinished = () => until(() => page(`!document.querySelector(${JSON.stringify(geminiSend)}).disabled`), 'Gemini 回答生成结束');
  await command('Page.navigate', { url: geminiURL });
  await until(() => page(`location.pathname === ${JSON.stringify(geminiPath)} && Boolean(document.querySelector('#outline') && ${control('topics')})`), 'Gemini 聊天页面和扩展加载');
  await page(outlineSelection);
  await until(() => page(`!${control('import')}.disabled`), 'Gemini 识别选中的原生大纲');
  await click('import');
  await click('save-outline');
  await topic(first);
  await expectGemini([]);
  const geminiOriginalText = 'Gemini 第 1 题： 为什么  x = 6？延迟识别 Gemini 用户提问';
  assert.equal(await page(`${control('include-topic')}.checked`), true);
  await sendByClick(geminiOriginalText, geminiInput, geminiSend);
  await expectGemini(q1.slice(0, 1));
  await until(() => page(`document.querySelector('[data-fixture-id="a-u-2"] .answer-text')?.textContent === '正在推导…'`), 'Gemini 第 1 题回答正在生成');
  await topic(geminiSecond);
  await expectGemini([]);
  await geminiFinished();
  await sendByEnter('Gemini 第 2 题追问', geminiInput);
  await expectGemini(q2);
  await geminiFinished();
  await topic(first);
  await expectGemini(q1);
  assert.equal(await page(`document.querySelector('[data-fixture-id="u-2"]').textContent`), `【当前题目：${first}】　${geminiOriginalText}`);
  await sendByEnter('Gemini 回到第 1 题再追问', geminiInput);
  await expectGemini([...q1, ...q3]);
  await geminiFinished();
  await topic(all);
  await expectGemini([...original, ...q1, ...q2, ...q3]);
  await topic(first);
  const geminiBeforeReload = await page('performance.timeOrigin');
  await command('Page.reload');
  await until(() => page(`performance.timeOrigin !== ${geminiBeforeReload} && ${control('topics')}?.querySelector('[aria-pressed="true"]')?.firstElementChild.textContent === ${JSON.stringify(first)}`), 'Gemini 刷新恢复目录');
  await expectGemini([...q1, ...q3]);
  assert.equal(await page(`${control('include-topic')}.checked`), true);
  await click('include-topic');
  assert(await page(`document.querySelector('[data-fixture-id="a-u-6"] math').getBoundingClientRect().width > 0`));
  await topic(geminiSecond);
  await expectGemini(q2);
  await click('close');
  await expectGemini([...original, ...q1, ...q2, ...q3]);
  await click('open');
  await expectGemini(q2);
  await page(`document.querySelector('#chat-history .conversation-container').id = ''`);
  await expectGemini([...original, ...q1, ...q2, ...q3]);
  assert.match(await page(`${control('status')}.textContent`), /识别/);
  await page(`document.querySelector('#chat-history .conversation-container').id = '0000000000000000'`);
  await expectGemini(q2);
  const geminiScans = await watchChatScans();
  await settleFrames();
  const beforeRowStyle = await geminiScans();
  await page(`new Promise(resolve => {
    const row = document.querySelector('[data-fixture-id="u-4"]').closest('.conversation-container');
    let step = 0;
    function changeStyle() {
      row.style.setProperty('--fixture-row-step', String(step));
      if (++step < 8) requestAnimationFrame(changeStyle);
      else resolve();
    }
    requestAnimationFrame(changeStyle);
  })`);
  await settleFrames();
  assert.deepEqual(await geminiScans(), beforeRowStyle, 'Gemini 行的样式变化无需重扫对话或全页查找输入框');
  await page(`(() => {
    window.fixtureGeminiEditor = document.querySelector(${JSON.stringify(geminiInput)});
    window.fixtureGeminiEditorParent = window.fixtureGeminiEditor.parentElement;
    window.fixtureGeminiEditor.remove();
  })()`);
  await expectGemini([...original, ...q1, ...q2, ...q3]);
  await page('window.fixtureGeminiEditorParent.append(window.fixtureGeminiEditor)');
  await expectGemini(q2);
  const { data: geminiData } = await command('Extensions.getStorageItems', { id: extensionId, storageArea: 'local' });
  assert.deepEqual(geminiData[storageKey], beforeGeminiStorage);
  const gemSaved = geminiData[`exam-organizer:v1:gemini:1:${geminiId}`];
  assert.equal(Object.keys(gemSaved.assignments).length, 3);
  assert(!JSON.stringify(gemSaved).includes('为什么'));
  await command('Page.navigate', { url: `${geminiOrigin}/u/2/app/${geminiId}` });
  await until(() => page(`location.pathname.startsWith('/u/2/') && ${control('status')}?.textContent.includes('选中试卷大纲')`), 'Gemini 不同账号的同名会话目录独立');
  assert.equal(await page(`${control('topics')}.querySelectorAll('button').length`), 1);
  assert.deepEqual(errors, []);
  console.log('PASS Gemini 导入、原生发送、流式切题、同一对话、公式与刷新、关闭回退、站点和账号数据隔离');

  for (const [site, url, input] of [
    ['ChatGPT', `${origin}/`, '[data-composer-placement="home"] [data-composer-markdown]'],
    ['Gemini', `${geminiOrigin}/u/1/app`, geminiInput]
  ]) {
    await command('Page.navigate', { url });
    const editor = `([...document.querySelectorAll(${JSON.stringify(input)})].find(node => node.getClientRects().length))`;
    await until(() => page(`location.href === ${JSON.stringify(url)} && !!${control('fill-outline')}`), `${site} 首页显示填入大纲提示按钮`);
    assert.equal(await page(`${editor}.innerText.trim()`), '');
    await click('fill-outline');
    const prompt = await page(`${editor}.innerText`);
    assert.match(prompt, /只根据本条消息随附的文件/);
    assert.match(prompt, /仅当本条消息随附流程图时/);
    assert.match(prompt, /原题号/);
    assert.match(prompt, /第 N 题 标题/);
    assert.equal(await page('window.fixtureDraft'), prompt);
    assert.equal(await page(`document.querySelector('[data-fixture-attachment]').textContent`), 'sample-math-exam.pdf');
    assert.equal(await page(`document.querySelectorAll('[data-fixture-id]').length`), 0);

    const draft = '保留我自己写好的草稿';
    await page(`${editor}.textContent = ${JSON.stringify(draft)}`);
    await click('fill-outline');
    assert.equal(await page(`${editor}.innerText`), draft);
    console.log(`PASS ${site} 上传附件后可一键填入提示，保留自写草稿和附件，发送仍由原生按钮控制`);
  }
} catch (error) {
  if (browserLog.length) console.error(browserLog.join('').slice(-2800));
  throw error;
} finally {
  closeBrowser?.();
  await Promise.race([exited, sleep(1000)]);
  if (child.exitCode === null) child.kill();
  const relativeProfile = relative(tmpdir(), profile);
  if (/^exam-organizer-[a-z0-9]+$/i.test(relativeProfile) && !isAbsolute(relativeProfile)) {
    await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }).catch(() => {});
  }
}

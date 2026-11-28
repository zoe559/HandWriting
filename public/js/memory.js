/* 草稿纸 / 默写中心：草稿识别 → 词句库 → 记忆文章。 */
import { api } from './api.js';

function shortId(row) {
  return row.shortId || String(row.id || '').slice(-11);
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function copyText(text) {
  if (!navigator.clipboard) return Promise.reject(new Error('浏览器不支持剪贴板'));
  return navigator.clipboard.writeText(text);
}

function recognitionArray(feedback) {
  const json = feedback && feedback.json;
  if (!json) return null;
  const array =
    (Array.isArray(json.items) && json.items) ||
    (Array.isArray(json.recognized) && json.recognized) ||
    (Array.isArray(json.words) && json.words) ||
    (json.recognition && Array.isArray(json.recognition.items) && json.recognition.items);
  return Array.isArray(array) ? array : null;
}

function normalizeKind(value) {
  return value === 'phrase' || value === 'sentence' ? value : 'word';
}

export function createMemoryCenter(ctx) {
  const { state, h, toast, openModal, closeModal, loadPaper, newDraft, refreshPapers, setWide } = ctx;
  let active = false;
  let tab = 'drafts';

  const store = {
    drafts: null,
    draftsLoading: false,
    draftsError: '',
    selected: null,
    feedback: new Map(),
    feedbackLoading: new Set(),
    recognitionId: null,
    recognitionItems: [],
    items: null,
    itemsLoading: false,
    itemsError: '',
    selectedItems: new Set(),
    articlesLoading: false,
  };

  function close() {
    active = false;
    setWide(false);
    closeModal();
  }

  function open(initialTab = 'drafts') {
    tab = initialTab === 'items' || initialTab === 'articles' ? initialTab : 'drafts';
    active = true;
    openModal(h('div', { class: 'center-empty' }, '加载中…'));
    setWide(true);
    render();
    loadDrafts(true);
    loadItems(true);
    if (tab === 'articles') loadArticles();
  }

  function setTab(next) {
    if (!active) return;
    tab = next;
    render();
    if (tab === 'items') loadItems();
    if (tab === 'articles') loadArticles();
  }

  function canRender() {
    if (!active) return false;
    if (ctx.isOpen && !ctx.isOpen()) {
      active = false;
      return false;
    }
    return true;
  }

  function render() {
    if (!canRender()) return;
    const tabs = [
      ['drafts', '草稿纸'],
      ['items', '词句库'],
      ['articles', '记忆文章'],
    ];
    const body = h('div', { class: 'center-body' });
    if (tab === 'drafts') renderDrafts(body);
    else if (tab === 'items') renderItems(body);
    else renderArticles(body);

    const content = h(
      'div',
      { class: 'center memory-center' },
      h(
        'div',
        { class: 'center-head' },
        h(
          'div',
          {},
          h('h2', {}, '草稿纸 / 默写'),
          h('p', { class: 'muted' }, '默写词句 → AI 识别 → 直接生成短文 → 找词标记'),
        ),
        h(
          'div',
          { class: 'center-tabs' },
          ...tabs.map(([value, label]) =>
            h(
              'button',
              {
                class: `center-tab${tab === value ? ' active' : ''}`,
                type: 'button',
                onclick: () => setTab(value),
              },
              label,
            ),
          ),
        ),
      ),
      body,
    );
    openModal(content);
    setWide(true);
  }

  /* ---------------- 草稿纸 ---------------- */

  async function loadDrafts(force = false) {
    if (store.draftsLoading) return;
    if (store.drafts && !force) return;
    store.draftsLoading = true;
    store.draftsError = '';
    render();
    try {
      const data = await api.submissions();
      const rows = (Array.isArray(data.submissions) ? data.submissions : []).filter(
        (row) => row.paperId === 'draft',
      );
      store.drafts = rows;
      if (!store.selected && rows.length) store.selected = rows[0].id;
      if (store.selected && !rows.some((row) => row.id === store.selected)) {
        store.selected = rows[0] ? rows[0].id : null;
      }
      if (store.selected) ensureFeedback(store.selected);
    } catch (err) {
      store.draftsError = err.message;
      store.drafts = [];
    } finally {
      store.draftsLoading = false;
      render();
    }
  }

  async function ensureFeedback(id) {
    if (!id || store.feedback.has(id) || store.feedbackLoading.has(id)) return;
    store.feedbackLoading.add(id);
    render();
    try {
      const data = await api.feedback(id);
      store.feedback.set(id, data);
    } catch (err) {
      store.feedback.set(id, { error: err.message });
    } finally {
      store.feedbackLoading.delete(id);
      if (store.selected === id) initializeRecognition(id);
      render();
    }
  }

  function initializeRecognition(id) {
    const feedback = store.feedback.get(id);
    const items = recognitionArray(feedback);
    if (!items) {
      store.recognitionId = id;
      store.recognitionItems = [];
      return;
    }
    if (store.recognitionId === id && store.recognitionItems.length) return;
    store.recognitionId = id;
    store.recognitionItems = items.map((item) => ({
      text: String(item.corrected || item.text || item.word || '').trim(),
      kind: normalizeKind(item.kind),
      confidence: Number(item.confidence),
      note: item.note || '',
      selected: true,
    }));
  }

  function selectDraft(id) {
    store.selected = id;
    store.recognitionId = null;
    store.recognitionItems = [];
    render();
    ensureFeedback(id);
  }

  function refreshFeedback() {
    const id = store.selected;
    if (!id) return;
    store.feedback.delete(id);
    store.recognitionId = null;
    store.recognitionItems = [];
    ensureFeedback(id);
  }

  function draftStatus(row) {
    if (store.feedbackLoading.has(row.id)) return '读取中';
    const feedback = store.feedback.get(row.id);
    if (feedback && recognitionArray(feedback)) return '已识别';
    return '待识别';
  }

  function renderDrafts(body) {
    if (!store.drafts && !store.draftsLoading) loadDrafts();
    const toolbar = h(
      'div',
      { class: 'center-toolbar' },
      h('span', { class: 'muted' }, `${(store.drafts || []).length} 份草稿`),
      h(
        'div',
        { class: 'filter-row' },
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            onclick: () => {
              newDraft().catch((err) => toast(`打不开草稿纸：${err.message}`));
            },
          },
          '新建草稿纸',
        ),
        h('button', { class: 'btn', type: 'button', onclick: () => loadDrafts(true) }, '刷新'),
        h('button', { class: 'btn', type: 'button', onclick: () => setTab('items') }, '去词句库'),
      ),
    );

    if (store.draftsError) {
      body.append(toolbar, h('div', { class: 'center-empty error-text' }, store.draftsError));
      return;
    }

    const list = h('div', { class: 'memory-draft-list' });
    if (!store.drafts || !store.drafts.length) {
      list.appendChild(
        h(
          'div',
          { class: 'center-empty' },
          '还没有草稿。点「新建草稿纸」，用手绘板写下单词、短语或句子，提交后回来识别。',
        ),
      );
    } else {
      for (const row of store.drafts) {
        const selected = store.selected === row.id;
        const card = h(
          'button',
          {
            class: `memory-draft-card${selected ? ' active' : ''}`,
            type: 'button',
            onclick: () => selectDraft(row.id),
          },
          h(
            'div',
            { class: 'memory-draft-title' },
            h('strong', {}, shortId(row)),
            h('span', { class: `badge${draftStatus(row) === '已识别' ? ' badge-ok' : ''}` }, draftStatus(row)),
          ),
          h('p', { class: 'muted' }, `${formatDate(row.createdAt)} · ${row.pageCount || 0} 页`),
          h('p', { class: 'muted small' }, row.note || '草稿纸'),
        );
        list.appendChild(card);
      }
    }

    const detail = h('div', { class: 'memory-detail' });
    if (!store.selected) {
      detail.appendChild(h('div', { class: 'center-empty' }, '选择左侧一份草稿，或新建草稿纸。'));
    } else {
      renderDraftDetail(detail);
    }

    body.appendChild(toolbar);
    body.appendChild(h('div', { class: 'memory-layout' }, list, detail));
  }

  function renderDraftDetail(detail) {
    const row = (store.drafts || []).find((item) => item.id === store.selected);
    if (!row) {
      detail.appendChild(h('div', { class: 'center-empty' }, '草稿不存在。'));
      return;
    }
    const instruction = `识别草稿 ${shortId(row)}`;
    const feedback = store.feedback.get(row.id);
    const loading = store.feedbackLoading.has(row.id);

    if (loading) {
      detail.appendChild(h('div', { class: 'center-empty' }, '正在读取识别结果…'));
      return;
    }

    const items = recognitionArray(feedback);
    if (items && store.recognitionId !== row.id) initializeRecognition(row.id);
    if (!items) {
      const copy = h('button', { class: 'btn primary', type: 'button' }, '复制识别指令');
      copy.addEventListener('click', () => copyText(instruction).then(() => toast('已复制，发到 AI 对话即可。')).catch((err) => toast(err.message)));
      const refresh = h('button', { class: 'btn', type: 'button' }, '刷新识别结果');
      refresh.addEventListener('click', refreshFeedback);
      detail.append(
        h('div', { class: 'memory-panel-head' }, h('h3', {}, `草稿 ${shortId(row)}`), h('span', { class: 'badge' }, '待识别')),
        h(
          'p',
          { class: 'muted' },
          '提交后，把下面这条指令发给本地 AI。AI 会读页面图片，返回识别结果；识别完成后回到这里刷新确认。',
        ),
        h('div', { class: 'memory-code' }, h('code', { text: instruction }), copy),
        h('p', { class: 'muted small' }, feedback && feedback.error ? `识别文件：${feedback.error}` : '还没有识别结果。'),
        h('div', { class: 'modal-actions' }, refresh),
      );
      return;
    }

    if (!store.recognitionItems.length) {
      detail.append(
        h('div', { class: 'memory-panel-head' }, h('h3', {}, `草稿 ${shortId(row)}`), h('span', { class: 'badge' }, '识别为空')),
        h('p', { class: 'muted' }, 'AI 没有识别出词句。可以重新识别，或到词句库手动添加。'),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => setTab('items') }, '去词句库')),
      );
      return;
    }

    const selectedCount = h('span', { class: 'muted' }, '');
    const updateCount = () => {
      const count = store.recognitionItems.filter((item) => item.selected && item.text.trim()).length;
      selectedCount.textContent = `已选 ${count} / ${store.recognitionItems.length}`;
    };

    const rows = h('div', { class: 'memory-recognition-list' });
    store.recognitionItems.forEach((item) => {
      const check = h('input', { type: 'checkbox' });
      check.checked = item.selected;
      check.addEventListener('change', () => {
        item.selected = check.checked;
        updateCount();
      });
      const text = h('input', { class: 'memory-edit-text', type: 'text' });
      text.value = item.text;
      text.addEventListener('input', () => {
        item.text = text.value;
        updateCount();
      });
      const kind = h('select', { class: 'memory-kind' });
      for (const [value, label] of [
        ['word', '单词'],
        ['phrase', '短语'],
        ['sentence', '句子'],
      ]) {
        const option = h('option', { value }, label);
        if (item.kind === value) option.selected = true;
        kind.appendChild(option);
      }
      kind.addEventListener('change', () => {
        item.kind = kind.value;
      });
      const info = h(
        'span',
        { class: 'memory-confidence' },
        Number.isFinite(item.confidence) ? `${Math.round(item.confidence * 100)}%` : '',
      );
      rows.appendChild(
        h(
          'div',
          { class: `memory-recognition-row${item.selected ? '' : ' unselected'}` },
          check,
          text,
          kind,
          info,
          h('span', { class: 'muted small' }, item.note || ''),
        ),
      );
    });

    const selectAll = h(
      'button',
      {
        class: 'btn small',
        type: 'button',
        onclick: () => {
          store.recognitionItems.forEach((item) => {
            item.selected = true;
          });
          render();
        },
      },
      '全选',
    );
    const selectNone = h(
      'button',
      {
        class: 'btn small',
        type: 'button',
        onclick: () => {
          store.recognitionItems.forEach((item) => {
            item.selected = false;
          });
          render();
        },
      },
      '清空选择',
    );

    const confirm = h('button', { class: 'btn', type: 'button' }, '只保存到词句库');
    confirm.addEventListener('click', async () => {
      const chosen = store.recognitionItems
        .filter((item) => item.selected && item.text.trim())
        .map((item) => ({
          text: item.text.trim(),
          kind: item.kind,
          sourceSubmissionId: row.id,
          note: item.note,
        }));
      if (!chosen.length) {
        toast('先勾选至少一个词句。');
        return;
      }
      confirm.disabled = true;
      confirm.textContent = '保存中…';
      try {
        const result = await api.addMemoryItems(chosen);
        toast(`已加入 ${result.added} 个；跳过重复 ${result.skipped} 个。`);
        await loadItems(true);
        render();
      } catch (err) {
        toast(`保存失败：${err.message}`);
      } finally {
        confirm.disabled = false;
        confirm.textContent = '只保存到词句库';
      }
    });

    const direct = h('button', { class: 'btn primary', type: 'button' }, '直接用这些词生成短文');
    direct.addEventListener('click', async () => {
      const chosen = store.recognitionItems
        .filter((item) => item.selected && item.text.trim())
        .map((item) => ({
          text: item.text.trim(),
          kind: item.kind,
          sourceSubmissionId: row.id,
          note: item.note,
        }));
      if (!chosen.length) {
        toast('先勾选至少一个词句。');
        return;
      }
      const prompt = draftGenerationPrompt(row);
      if (!prompt) {
        toast('至少保留一个单词/短语；两个长句可以先取消勾选。');
        return;
      }
      direct.disabled = true;
      direct.textContent = '准备生成请求…';
      let added = 0;
      try {
        const result = await api.addMemoryItems(chosen);
        added = result.added;
        if (added) store.items = null;
      } catch {
        /* 词句库保存失败不阻塞生成请求 */
      }
      try {
        await copyText(prompt);
        toast(
          `已复制生成请求${added ? `（新存 ${added} 个词句）` : ''}；发到 AI 对话即可，不用去词句库挑词。`,
        );
      } catch (err) {
        toast(`复制失败：${err.message}`);
      } finally {
        direct.disabled = false;
        direct.textContent = '直接用这些词生成短文';
      }
    });

    detail.append(
      h(
        'div',
        { class: 'memory-panel-head' },
        h('h3', {}, `识别结果 · ${shortId(row)}`),
        h('span', { class: 'badge badge-ok' }, '已识别'),
      ),
      h(
        'p',
        { class: 'muted' },
        '先核对拼写；不确认的词可以取消勾选。核对完直接点「直接用这些词生成短文」，不需要再去词句库挑词。',
      ),
      h('div', { class: 'memory-recognition-tools' }, selectAll, selectNone, selectedCount),
      h('div', { class: 'modal-actions' }, confirm, direct),
      rows,
    );
    updateCount();
  }

  /* ---------------- 词句库 ---------------- */

  async function loadItems(force = false) {
    if (store.itemsLoading) return;
    if (store.items && !force) return;
    store.itemsLoading = true;
    store.itemsError = '';
    render();
    try {
      const data = await api.memoryItems();
      store.items = Array.isArray(data.items) ? data.items : [];
      const ids = new Set(store.items.map((item) => item.id));
      for (const id of store.selectedItems) {
        if (!ids.has(id)) store.selectedItems.delete(id);
      }
    } catch (err) {
      store.itemsError = err.message;
      store.items = [];
    } finally {
      store.itemsLoading = false;
      render();
    }
  }

  function selectedWords() {
    return (store.items || []).filter((item) => store.selectedItems.has(item.id));
  }

  function draftGenerationPrompt(row) {
    const chosen = store.recognitionItems.filter((item) => item.selected && item.text.trim());
    const words = chosen.filter((item) => item.kind !== 'sentence');
    if (!words.length) return '';
    const list = chosen
      .map((item) => `- ${item.text.trim()}（${item.kind}）`)
      .join('\n');
    return `请直接用下面这份草稿里识别出的词句，写一篇 CET-6 风格的记忆短文。

来源草稿：${shortId(row)}

目标词句：
${list}

要求：
1. 优先覆盖所有单词/短语；句子里如果是完整长句，可以改写成文章素材，不要放进 targets；
2. 每个单词/短语在正文中自然出现一次；
3. 正文不要高亮、加粗或编号目标词；
4. 作为 kind="memory" 的 paper 导入练习台，使用 memoryArticle；targets 只列单词/短语（不要把整句放进去）；
5. 不需要 keys，不需要题库题号；
6. 生成后告诉我 paper id 和标题。`;
  }

  function generationPrompt() {
    const words = selectedWords();
    if (!words.length) return '';
    const list = words.map((item) => `- ${item.text}（${item.kind}）`).join('\n');
    return `请用下面的词/短语写一篇 CET-6 风格的记忆短文。

要求：
1. 200–300 词，自然语境；
2. 每个目标词/短语在文章中出现一次；
3. 文章正文不要高亮、加粗或标注目标词；
4. 给文章一个标题，并把文章作为 kind="memory" 的 paper 导入练习台；
5. paper 使用 memoryArticle block：{ type:"memoryArticle", title, note, text, targets:[{word,kind}] }；
6. 不需要 keys，不需要题库题号。
7. 生成后告诉我 paper id 和标题。

目标词/短语：
${list}`;
  }

  async function addManualItem(textInput, kindSelect) {
    const text = textInput.value.trim();
    if (!text) {
      toast('先输入一个词或短语。');
      return;
    }
    try {
      const result = await api.addMemoryItems([{ text, kind: kindSelect.value }]);
      if (result.added) toast('已加入词句库。');
      else toast('词句库里已经有这个内容。');
      textInput.value = '';
      await loadItems(true);
      render();
    } catch (err) {
      toast(`添加失败：${err.message}`);
    }
  }

  function renderItems(body) {
    if (!store.items && !store.itemsLoading) loadItems();
    const textInput = h('input', {
      class: 'memory-add-input',
      type: 'text',
      placeholder: '手动添加一个词 / 短语 / 句子',
    });
    const kindSelect = h('select', { class: 'memory-kind' });
    for (const [value, label] of [
      ['word', '单词'],
      ['phrase', '短语'],
      ['sentence', '句子'],
    ]) {
      kindSelect.appendChild(h('option', { value }, label));
    }
    const add = h('button', { class: 'btn primary', type: 'button' }, '添加');
    add.addEventListener('click', () => addManualItem(textInput, kindSelect));

    const toolbar = h(
      'div',
      { class: 'center-toolbar' },
      h('span', { class: 'muted' }, `${(store.items || []).length} 个词句`),
      h(
        'div',
        { class: 'filter-row' },
        h('button', { class: 'btn', type: 'button', onclick: () => loadItems(true) }, '刷新'),
        h('button', { class: 'btn', type: 'button', onclick: () => setTab('drafts') }, '去草稿纸'),
      ),
    );

    if (store.itemsError) {
      body.append(toolbar, h('div', { class: 'center-empty error-text' }, store.itemsError));
      return;
    }

    const list = h('div', { class: 'memory-item-list' });
    if (!store.items || !store.items.length) {
      list.appendChild(h('div', { class: 'center-empty' }, '词句库还是空的。先识别草稿，或在下面手动添加。'));
    } else {
      for (const item of store.items) {
        const check = h('input', { type: 'checkbox' });
        check.checked = store.selectedItems.has(item.id);
        check.addEventListener('change', () => {
          if (check.checked) store.selectedItems.add(item.id);
          else store.selectedItems.delete(item.id);
          updateGenerate();
        });
        const remove = h('button', { class: 'btn small danger', type: 'button' }, '删除');
        remove.addEventListener('click', async () => {
          if (!confirm(`从词句库删除「${item.text}」？`)) return;
          try {
            await api.deleteMemoryItem(item.id);
            store.selectedItems.delete(item.id);
            await loadItems(true);
            render();
          } catch (err) {
            toast(`删除失败：${err.message}`);
          }
        });
        list.appendChild(
          h(
            'div',
            { class: 'memory-item-row' },
            check,
            h('span', { class: 'memory-item-text' }, item.text),
            h('span', { class: 'badge' }, item.kind === 'phrase' ? '短语' : item.kind === 'sentence' ? '句子' : '单词'),
            h('span', { class: 'muted small' }, item.sourceSubmissionId ? `来自 ${String(item.sourceSubmissionId).slice(-11)}` : '手动添加'),
            remove,
          ),
        );
      }
    }

    const countLabel = h('span', { class: 'muted' }, '');
    const generate = h('button', { class: 'btn primary', type: 'button' }, '复制生成文章请求');
    const updateGenerate = () => {
      const count = selectedWords().length;
      countLabel.textContent = `已选 ${count} 个`;
      generate.disabled = count === 0;
    };
    generate.addEventListener('click', () => {
      const prompt = generationPrompt();
      if (!prompt) {
        toast('先勾选词句。');
        return;
      }
      copyText(prompt)
        .then(() => toast('已复制生成请求；发到 AI 对话，生成后回来刷新「记忆文章」。'))
        .catch((err) => toast(err.message));
    });
    updateGenerate();

    const actions = h(
      'div',
      { class: 'memory-generate-bar' },
      h('div', { class: 'memory-add-row' }, textInput, kindSelect, add),
      h('div', { class: 'memory-generate-row' }, countLabel, generate),
    );

    body.append(
      toolbar,
      h(
        'div',
        { class: 'memory-panel-head' },
        h('h3', {}, '我的词句库'),
        h('p', { class: 'muted' }, '词句库是可选记录；主流程可以直接在草稿纸识别结果里生成短文。也可以在这里手动补充或勾选后再生成。'),
      ),
      list,
      actions,
    );
  }

  /* ---------------- 记忆文章 ---------------- */

  async function loadArticles() {
    if (store.articlesLoading) return;
    store.articlesLoading = true;
    render();
    try {
      await refreshPapers();
    } catch (err) {
      toast(`刷新文章失败：${err.message}`);
    } finally {
      store.articlesLoading = false;
      render();
    }
  }

  function renderArticles(body) {
    const articles = (state.papers || []).filter((paper) => paper.kind === 'memory');
    const toolbar = h(
      'div',
      { class: 'center-toolbar' },
      h('span', { class: 'muted' }, `${articles.length} 篇记忆文章`),
      h(
        'div',
        { class: 'filter-row' },
        h('button', { class: 'btn', type: 'button', onclick: loadArticles, disabled: store.articlesLoading }, store.articlesLoading ? '刷新中…' : '刷新'),
        h('button', { class: 'btn', type: 'button', onclick: () => setTab('items') }, '去词句库'),
      ),
    );
    if (!articles.length) {
      body.append(
        toolbar,
        h(
          'div',
          { class: 'center-empty' },
          '还没有记忆文章。去「词句库」勾选词句，复制生成请求，让 AI 用 memoryArticle 生成一篇。',
        ),
      );
      return;
    }
    const list = h('div', { class: 'paper-list' });
    for (const paper of articles) {
      list.appendChild(
        h(
          'div',
          { class: 'paper-row' },
          h(
            'div',
            { class: 'paper-row-main' },
            h('div', {}, h('strong', {}, paper.title), h('span', { class: 'badge' }, '记忆文章')),
            h('p', { class: 'muted' }, paper.subtitle || ''),
            h('p', { class: 'paper-meta' }, `${paper.itemCount} 个目标词 · ${paper.durationMinutes || 0} 分钟`),
          ),
          h(
            'div',
            { class: 'paper-row-actions' },
            h(
              'button',
              {
                class: 'btn primary',
                type: 'button',
                onclick: () => {
                  loadPaper(paper.id).catch((err) => toast(`打开失败：${err.message}`));
                },
              },
              '打开',
            ),
          ),
        ),
      );
    }
    body.append(
      toolbar,
      list,
      h(
        'p',
        { class: 'muted library-hint' },
        '文章正文不预先标注目标词。打开后用笔圈出/下划线标出目标词，提交后发「批改 <shortId>」。',
      ),
    );
  }

  return { open, close };
}

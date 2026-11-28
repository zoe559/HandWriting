/* 写作练习：题目 → 手写几句 → AI 审阅 → 升级版 → 默写。 */
import { api } from './api.js';
import { renderMarkdown } from './center.js';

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

export function createWritingCenter(ctx) {
  const { state, h, toast, openModal, closeModal, startWriting, setWide } = ctx;
  let active = false;
  let tab = 'new';

  const store = {
    topics: null,
    topicsLoading: false,
    topicsError: '',
    selectedTopic: '',
    prompt: '',
    records: null,
    recordsLoading: false,
    recordsError: '',
    selected: null,
    feedback: new Map(),
    feedbackLoading: new Set(),
  };

  function open(initialTab = 'new') {
    tab = initialTab === 'records' ? 'records' : 'new';
    active = true;
    openModal(h('div', { class: 'center-empty' }, '加载中…'));
    setWide(true);
    render();
    loadTopics();
    loadRecords(true);
  }

  function close() {
    active = false;
    setWide(false);
    closeModal();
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
      ['new', '新练习'],
      ['records', '写作记录'],
    ];
    const body = h('div', { class: 'center-body' });
    if (tab === 'new') renderNew(body);
    else renderRecords(body);
    openModal(
      h(
        'div',
        { class: 'center writing-center' },
        h(
          'div',
          { class: 'center-head' },
          h(
            'div',
            {},
            h('h2', {}, '写作练习'),
            h('p', { class: 'muted' }, '题目 → 手写 5–8 句 → AI 审阅 → 升级版 → 默写'),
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
                  onclick: () => {
                    tab = value;
                    render();
                    if (tab === 'records') loadRecords();
                  },
                },
                label,
              ),
            ),
          ),
        ),
        body,
      ),
    );
    setWide(true);
  }

  async function loadTopics() {
    if (store.topicsLoading || store.topics) return;
    store.topicsLoading = true;
    store.topicsError = '';
    render();
    try {
      const data = await api.writingTopics();
      store.topics = Array.isArray(data.topics) ? data.topics : [];
      if (store.topics.length) {
        if (!store.selectedTopic) store.selectedTopic = store.topics[0].id;
        if (!store.prompt) store.prompt = store.topics[0].prompt || '';
      }
    } catch (err) {
      store.topicsError = err.message;
      store.topics = [];
    } finally {
      store.topicsLoading = false;
      render();
    }
  }

  async function loadRecords(force = false) {
    if (store.recordsLoading) return;
    if (store.records && !force) return;
    store.recordsLoading = true;
    store.recordsError = '';
    render();
    try {
      const data = await api.submissions();
      const rows = (Array.isArray(data.submissions) ? data.submissions : []).filter(
        (row) => row.paperId === 'writing',
      );
      store.records = rows;
      if (!store.selected && rows.length) store.selected = rows[0].id;
      if (store.selected && !rows.some((row) => row.id === store.selected)) {
        store.selected = rows[0] ? rows[0].id : null;
      }
      if (store.selected) ensureFeedback(store.selected);
    } catch (err) {
      store.recordsError = err.message;
      store.records = [];
    } finally {
      store.recordsLoading = false;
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
      render();
    }
  }

  function renderNew(body) {
    if (!store.topics && !store.topicsLoading) loadTopics();
    const topics = store.topics || [];
    const selected = topics.find((topic) => topic.id === store.selectedTopic) || topics[0];
    if (selected && !store.prompt) store.prompt = selected.prompt || '';

    const topicSelect = h('select', { class: 'writing-topic-select' });
    for (const topic of topics) {
      const option = h('option', { value: topic.id }, topic.title);
      if (selected && topic.id === selected.id) option.selected = true;
      topicSelect.appendChild(option);
    }
    topicSelect.addEventListener('change', () => {
      const topic = topics.find((item) => item.id === topicSelect.value);
      store.selectedTopic = topicSelect.value;
      store.prompt = topic ? topic.prompt || '' : '';
      promptInput.value = store.prompt;
    });

    const promptInput = h('textarea', {
      class: 'writing-prompt-input',
      rows: '5',
      placeholder: '题目会显示在这里；也可以直接改成你自己的题目。',
    });
    promptInput.value = store.prompt;
    promptInput.addEventListener('input', () => {
      store.prompt = promptInput.value;
    });

    const start = h('button', { class: 'btn primary', type: 'button' }, '开始写');
    start.addEventListener('click', () => {
      const text = promptInput.value.trim();
      if (!text) {
        toast('先选一个题目，或写一个自定义题目。');
        return;
      }
      const topic = topics.find((item) => item.id === store.selectedTopic);
      startWriting(text, {
        mode: 'review',
        topic: topic ? topic.title : '自定义题目',
      }).catch((err) => toast(`打不开写作纸：${err.message}`));
    });

    body.append(
      h(
        'div',
        { class: 'writing-form' },
        h('h3', {}, '选一个题目'),
        h('p', { class: 'muted' }, '先写 5–8 个连贯句子。AI 会保留你的意思，先改语法/拼写，再给一版高分升级版。'),
        h('div', { class: 'writing-topic-row' }, h('span', {}, '题目'), topicSelect),
        promptInput,
        h('div', { class: 'writing-form-actions' }, start),
        h(
          'p',
          { class: 'writing-tip' },
          '升级版出来后，打开「写作记录」→ 点「默写升级版」。原文会隐藏，你再默写一遍。',
        ),
      ),
    );
    if (store.topicsError) {
      body.appendChild(h('div', { class: 'center-empty error-text' }, store.topicsError));
    }
  }

  function recordStatus(row) {
    if (store.feedbackLoading.has(row.id)) return '读取中';
    const feedback = store.feedback.get(row.id);
    if (feedback && (feedback.json || feedback.markdown)) {
      return feedback.json && feedback.json.kind === 'writing-dictation' ? '已对比' : '已审阅';
    }
    if (row.status === 'graded') {
      return row.writingMode === 'dictation' ? '已对比' : '已审阅';
    }
    return '待审阅';
  }

  function renderRecords(body) {
    if (!store.records && !store.recordsLoading) loadRecords();
    const rows = store.records || [];
    const list = h('div', { class: 'writing-record-list' });
    if (!rows.length) {
      list.appendChild(h('div', { class: 'center-empty' }, '还没有写作记录。先到「新练习」写几句。'));
    } else {
      for (const row of rows) {
        list.appendChild(
          h(
            'button',
            {
              class: `writing-record${store.selected === row.id ? ' active' : ''}`,
              type: 'button',
              onclick: () => {
                store.selected = row.id;
                render();
                ensureFeedback(row.id);
              },
            },
            h(
              'div',
              { class: 'writing-record-title' },
              h('strong', {}, shortId(row)),
              h('span', { class: `badge${recordStatus(row) === '已审阅' || recordStatus(row) === '已对比' ? ' badge-ok' : ''}` }, recordStatus(row)),
            ),
            h('p', { class: 'muted' }, `${formatDate(row.createdAt)} · ${row.writingMode === 'dictation' ? '默写' : '作文'}`),
            h('p', { class: 'muted small' }, (row.writingPrompt || '').slice(0, 70)),
          ),
        );
      }
    }

    const detail = h('div', { class: 'writing-detail' });
    if (!store.selected) {
      detail.appendChild(h('div', { class: 'center-empty' }, '选择左侧一条记录。'));
    } else {
      renderRecordDetail(detail);
    }
    body.append(
      h(
        'div',
        { class: 'center-toolbar' },
        h('span', { class: 'muted' }, `${rows.length} 条记录`),
        h(
          'div',
          { class: 'filter-row' },
          h('button', { class: 'btn', type: 'button', onclick: () => loadRecords(true) }, '刷新'),
          h('button', { class: 'btn', type: 'button', onclick: () => { tab = 'new'; render(); } }, '新练习'),
        ),
      ),
      h('div', { class: 'writing-layout' }, list, detail),
    );
  }

  function renderRecordDetail(detail) {
    const row = (store.records || []).find((item) => item.id === store.selected);
    if (!row) {
      detail.appendChild(h('div', { class: 'center-empty' }, '记录不存在。'));
      return;
    }
    const instruction = `批改 ${shortId(row)}`;
    if (store.feedbackLoading.has(row.id)) {
      detail.appendChild(h('div', { class: 'center-empty' }, '正在读取报告…'));
      return;
    }
    const feedback = store.feedback.get(row.id);
    if (!feedback || !feedback.markdown) {
      const copy = h('button', { class: 'btn primary', type: 'button' }, '复制批改指令');
      copy.addEventListener('click', () =>
        copyText(instruction)
          .then(() => toast('已复制，发到 AI 对话即可。'))
          .catch((err) => toast(err.message)),
      );
      const refresh = h('button', { class: 'btn', type: 'button' }, '刷新报告');
      refresh.addEventListener('click', () => {
        store.feedback.delete(row.id);
        ensureFeedback(row.id);
      });
      detail.append(
        h('div', { class: 'writing-panel-head' }, h('h3', {}, `写作 ${shortId(row)}`), h('span', { class: 'badge' }, '待审阅')),
        h('p', { class: 'muted' }, '提交后把下面这条指令发到 AI 对话；AI 写回报告后点刷新。'),
        h('div', { class: 'memory-code' }, h('code', { text: instruction }), copy),
        h('div', { class: 'modal-actions' }, refresh),
      );
      return;
    }

    const report = renderMarkdown(feedback.markdown);
    const actions = h('div', { class: 'writing-actions' });
    const json = feedback.json || {};
    if (json.kind === 'writing-review' && json.upgraded) {
      const dictation = h('button', { class: 'btn primary', type: 'button' }, '默写升级版');
      dictation.addEventListener('click', () => {
        startWriting(json.prompt || row.writingPrompt || '', {
          mode: 'dictation',
          source: row.id,
          topic: json.topic || row.writingTopic || '',
        }).catch((err) => toast(`打不开默写纸：${err.message}`));
      });
      actions.appendChild(dictation);
      actions.appendChild(
        h('span', { class: 'muted small' }, '原文会隐藏，凭记忆默写；提交后 AI 对比。'),
      );
    }
    detail.append(
      h(
        'div',
        { class: 'writing-panel-head' },
        h('h3', {}, `${row.writingMode === 'dictation' ? '默写' : '作文'} · ${shortId(row)}`),
        h('span', { class: 'badge badge-ok' }, recordStatus(row)),
      ),
      report,
      actions,
    );
  }

  return { open, close };
}

'use strict';

const crypto = require('crypto');

function uid(prefix) {
  return (prefix || 'x_') + crypto.randomBytes(9).toString('hex');
}

function createDefaultWorkspace() {
  const now = new Date().toISOString();
  return {
    version: 2,
    classes: [],
    tasks: [],
    questions: [
      {
        id: 'q_seed_kindness',
        year: 2026,
        stage: '初中',
        grade: '九年级',
        type: '命题作文',
        theme: '成长励志',
        title: 'A Small Act of Kindness',
        prompt: 'Write a short story about a small act of kindness and explain how it changed someone’s day.',
        points: ['What happened', 'Who was helped', 'How you felt'],
        source: '点墨示例',
        createdAt: now
      },
      {
        id: 'q_seed_lesson',
        year: 2025,
        stage: '初中',
        grade: '九年级',
        type: '材料作文',
        theme: '情感道德',
        title: 'A Lesson I Will Never Forget',
        prompt: 'Describe an experience that taught you an important lesson.',
        points: ['The experience', 'What you learned', 'How it affects you now'],
        source: '点墨示例',
        createdAt: now
      },
      {
        id: 'q_seed_future',
        year: 2025,
        stage: '初中',
        grade: '八年级',
        type: '想象作文',
        theme: '想象',
        title: 'My Life Twenty Years from Now',
        prompt: 'Imagine your life twenty years from now and describe your work, family and city.',
        points: ['Future job', 'Future family', 'Changes in life'],
        source: '点墨示例',
        createdAt: now
      },
      {
        id: 'q_seed_hometown',
        year: 2024,
        stage: '初中',
        grade: '八年级',
        type: '半命题作文',
        theme: '写景',
        title: 'The Beauty of My Hometown',
        prompt: 'Introduce a place in your hometown and explain why it is special.',
        points: ['The place', 'What it looks like', 'Why it is special'],
        source: '点墨示例',
        createdAt: now
      }
    ],
    models: [
      {
        id: 'm_seed_kindness',
        title: 'The Umbrella',
        grade: '九年级',
        tags: ['成长', '善意', '叙事'],
        author: '点墨示例',
        content: 'It was raining heavily after school. I saw a younger student standing at the gate without an umbrella. I walked over and shared mine with him. On the way, he told me that he had missed his bus. When we reached his street, he smiled and thanked me again. I arrived home later than usual, but I felt warm. Kindness does not always need to be great. Sometimes sharing an umbrella is enough to brighten a rainy afternoon.',
        createdAt: now
      },
      {
        id: 'm_seed_teacher',
        title: 'The Words That Changed Me',
        grade: '九年级',
        tags: ['老师', '成长', '情感'],
        author: '点墨示例',
        content: 'For a long time, I was afraid of speaking in class. One day, my English teacher asked me to read a short passage. My voice shook, but she listened patiently and said, “Your pronunciation is clear. Take your time.” Those simple words gave me confidence. After that, I began to raise my hand more often. I learned that encouragement can help a person discover courage they did not know they had.',
        createdAt: now
      }
    ],
    materials: [
      {
        id: 'mat_seed_kindness',
        title: '善意与成长',
        tags: ['善意', '成长', '叙事'],
        content: 'help an elderly neighbour; share an umbrella; encourage a classmate; return a lost item; volunteer in the community',
        createdAt: now
      },
      {
        id: 'mat_seed_school',
        title: '校园生活',
        tags: ['校园', '友谊', '活动'],
        content: 'sports meeting; English speech contest; school trip; group project; class meeting; reading week',
        createdAt: now
      },
      {
        id: 'mat_seed_environment',
        title: '环保行动',
        tags: ['环保', '社会责任', '建议'],
        content: 'save electricity; recycle paper; use public transport; reduce plastic waste; plant trees; protect water',
        createdAt: now
      }
    ],
    organizations: [],
    exams: [],
    ideas: [],
    growthReports: [],
    newspapers: [],
    settings: {
      autoSave: true,
      highlightFocus: ['好评', '差评', '错别字/语法'],
      dimensions: ['中心', '内容', '审题', '思想', '情感', '文体', '结构', '表达'],
      polishTypes: ['标准润色'],
      scoreScale: '25分制',
      smartCrop: true,
      smartScan: true,
      export: {
        font: 'SimHei',
        showScore: true,
        showTier: true,
        commentStyle: '加油鼓励风格',
        analysis: ['总评', '维度评价', '深度思考提问'],
        upgrade: ['升格文章', '升格前后对比'],
        polish: ['标准润色']
      },
      secondDraft: {
        showComparison: true,
        showImage: true,
        showGrid: true
      }
    }
  };
}

function normalizeWorkspace(value) {
  const base = createDefaultWorkspace();
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const out = Object.assign({}, base, source);
  ['classes', 'tasks', 'questions', 'models', 'materials', 'organizations', 'exams', 'ideas', 'growthReports', 'newspapers']
    .forEach((key) => { if (!Array.isArray(out[key])) out[key] = []; });
  out.settings = Object.assign({}, base.settings, source.settings || {});
  out.settings.export = Object.assign({}, base.settings.export, (source.settings && source.settings.export) || {});
  out.settings.secondDraft = Object.assign({}, base.settings.secondDraft, (source.settings && source.settings.secondDraft) || {});
  out.version = 2;
  return out;
}

module.exports = {
  uid,
  createDefaultWorkspace,
  normalizeWorkspace
};

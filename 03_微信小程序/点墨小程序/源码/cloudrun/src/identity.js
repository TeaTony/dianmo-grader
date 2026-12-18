'use strict';

/* 卷首学生信息识别：只认「学生自己写在卷面上」的姓名 / 班级 / 考号。
   与批改完全分开、单独一次请求，提示词与名单核定的口径移植自点墨平台（桌面版）：
     ① 这一趟只干一件事，模型注意力全在小字上，比顺带识别准；
     ② 批改用的是裁掉身份栏的正文图，认姓名必须看整页原图；
     ③ 认错名字的代价很大（会把 A 的成绩记到 B 头上），所以这里「给候选」而不是硬猜一个。 */
const IDENTITY_PROMPT = `你要从一张初三英语作文卷面的照片里，抄录学生自己写在卷面上的身份信息：姓名、班级、考号 / 学号 / 座号。这些信息供教师在登分表里核对，抄错会把成绩记到别的学生头上，必须谨慎。

【优先看哪里】
- 最先看「左上四分之一」：整张答题卡时，学生信息栏（姓名 / 班级 / 考号填涂）通常就在左上四分之一，例如「九(2) 同学A 24」「九（8）班 同学B 35」。姓名通常夹在班级和数字之间，或紧跟在数字前面。
- 其次是卷首左上角或右上角，紧挨着作文标题上方或标题同一行；也常写在大题号（如「八、阅读表达」）旁边。
- 再次是左侧装订线、右侧页边、页脚：整行旋转 90° 竖排的小字，常标注「班级 / 姓名 / 考场 / 座次 / 座位号」。遇到旋转的文字，先在脑子里转正再读。
- 四条边都扫一遍。这一趟只找身份信息，不要去读作文正文（正文里出现的 Li Hua 之类的名字不是学生信息）。

【认手写姓名的办法】
- 手写汉字连笔、潦草是常态。按「整体字形 + 偏旁轮廓 + 常见姓氏用字」判断，不要死抠每一笔。
- 姓名一般是 2–4 个汉字，第一个字多为常见姓氏（王李张刘陈杨赵黄周吴徐孙胡朱高林何郭马罗梁宋郑谢韩唐冯于董萧程曹袁邓许傅沈曾彭吕苏卢蒋蔡贾丁魏薛叶阎余潘杜戴夏钟汪田任姜范方石姚谭廖邹熊金陆郝孔白崔康毛邱秦江史顾侯邵孟万段钱汤尹黎易常武乔贺赖龚文）。
- 不确定时不要留空：把你认为最可能的写法填进 name，并把其它可能的读法按可能性排序放进 candidates（2–3 个）。宁可给出候选让老师点一下，也不要什么都不给。
- 只标了姓氏、名字实在认不出时，name 里写「李」这样的单字也可以，并在 evidence 里说明「只认出姓」。
- 反过来，卷面上确实没有姓名就留空，不要从作文正文或题目里凑一个名字出来。

【数字与班级】
- 考号 / 学号 / 座号是阿拉伯数字，通常比汉字好认，务必抄准；遇到 4 / 9、1 / 7、6 / 8 这类连笔，把你犹豫的其它读法写进 evidence。
- 有座位号就填在 seatNo；卷面只写「考场 xx」的，seatNo 留空。
- 班级照抄卷面写法（如「九(2)」「九二班」「92」「9A 2 班」），不要自己换算成别的格式。

【输出要求】
只输出一个 JSON 对象，不要任何解释文字，不要 markdown 代码块包裹。字段如下：
{
  "name": "卷面上学生自己写的姓名，认不出或确实没写就留空字符串",
  "className": "卷面上写的班级，没写就留空字符串",
  "seatNo": "卷面上写的考号 / 学号 / 座号（只要数字），没写就留空字符串",
  "candidates": ["其它可能的姓名读法，按可能性排序，最多 3 个；没有就空数组"],
  "evidence": "一句话说明你从哪里看到的，例如：卷首左上角、作文标题上方，姓名紧跟在「九(2)」和「24」之间",
  "found": true 或 false（是否在卷面上找到了学生自己写的身份信息）
}`;

/* 附带名单时的补充说明：名单只是参考，模型对得上就用名单写法，对不上仍以卷面为准。 */
const IDENTITY_ROSTER_NOTE = `【名单参考】
这条消息附带教师提供的班级名单，用来辅助辨认潦草的手写姓名：
- 手写字与名单里的某个名字对得上时，优先把名单里的写法填进 name 或 candidates；
- 对不上就以卷面为准，绝不要为了「凑一个名单里的名字」而改认；
- 名单只是参考材料，不是卷面上写的内容，不得把名单直接当成识别结果。`;

function buildIdentityUserText(rosterLines) {
  let text = '请识别图片上学生自己写的身份信息（姓名 / 班级 / 考号），只返回 JSON。';
  const lines = (Array.isArray(rosterLines) ? rosterLines : []).filter(Boolean);
  if (lines.length) {
    text += '\n\n教师提供的本班名单（按「学号 姓名」排，仅供辅助辨认）：\n' + lines.slice(0, 200).join('\n');
  }
  return text;
}

/* AI 输出的校验：认出了任何一项、或明确说没找到，都算有效回复。 */
function identityReadValid(d) {
  return !!(d && typeof d === 'object' &&
    (d.name || d.className || d.seatNo || d.found !== undefined ||
      (Array.isArray(d.candidates) && d.candidates.length)));
}

function normKey(value) {
  return String(value || '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[\s()（）[\]【】.、,，]/g, '')
    .toLowerCase();
}

function digitsOf(value) {
  return String(value === undefined || value === null ? '' : value).replace(/[^\d]/g, '');
}

/* 两个姓名的相似度：最长公共子序列 ÷ 较长名字长度。
   「苏晓美 / 苏晓梅」这类只错一两个字的，得分落在 0.3–0.7 之间，正好用来排序候选。 */
function nameSimilarity(a, b) {
  a = String(a || '').trim();
  b = String(b || '').trim();
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  const dp = [];
  for (let i = 0; i <= m; i += 1) dp.push(new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  return dp[m][n] / Math.max(m, n);
}

/* 归一化模型输出：截断、去括号、只留像姓名的候选。 */
function normalizeIdentityRead(d) {
  const str = (v) => String(v === undefined || v === null ? '' : v).trim();
  const cands = [];
  const push = (v) => {
    const s = str(v).replace(/[()（）]/g, '');
    if (s && /^[\u4e00-\u9fa5·]{1,5}$/.test(s) && !cands.includes(s)) cands.push(s);
  };
  if (Array.isArray(d && d.candidates)) (d.candidates || []).forEach(push);
  else push(d && d.candidates);
  return {
    name: str(d && (d.name || d.studentName || d.student)).replace(/[()（）]/g, ''),
    className: str(d && (d.className || d.class || d.gradeClass || d.classRoom)),
    seatNo: digitsOf(d && (d.seatNo || d.seat || d.examNo || d.studentNo || d.number)).slice(0, 8),
    candidates: cands.slice(0, 3),
    evidence: str(d && (d.evidence || d.note || d.where)),
    found: !!(d && d.found)
  };
}

/* 拿名单核对识别结果。
   students / classes 来自教师工作区（班级名单），batch 提供批次挂的班级。
   返回 { name, className, seatNo, matchedBy, rosterName, candidates, note, evidence }
   matchedBy: seat = 考号命中（最可靠）；name = 姓名与名单高度相似；conflict = 考号与姓名互相矛盾，请老师点 */
function reconcileWithRoster(students, classes, batch, read) {
  const roster = Array.isArray(students) ? students : [];
  const classList = Array.isArray(classes) ? classes : [];
  const batchInfo = batch || {};
  const seat = digitsOf(read.seatNo);
  const name = String(read.name || '').trim();
  const res = {
    name,
    className: String(read.className || '').trim(),
    seatNo: seat,
    matchedBy: '',
    rosterName: '',
    candidates: [],
    note: '',
    evidence: String(read.evidence || '').trim()
  };
  const pushCand = (nm, st, from, score) => {
    nm = String(nm || '').trim();
    if (!nm) return;
    if (res.candidates.some((c) => c.name === nm)) return;
    res.candidates.push({ name: nm, seatNo: String(st || ''), from, score });
  };

  const classByName = (className) => {
    const key = normKey(className);
    if (!key) return null;
    return classList.find((item) => normKey(item.name) === key) || null;
  };
  const studentsOf = (klass) => klass
    ? roster.filter((item) => item.classId === klass.id)
    : [];

  // 名单班级：卷面认出的班级优先，卷面没写时用批次班级名。
  // 卷面写了一个对不上的班级名时不拿批次班级顶替——跨班卷子按批次班考号绑会绑错人，
  // 宁可提示「名单对不上」让老师手动点。
  let cls = classByName(res.className || batchInfo.className);
  if (!cls && !res.className && seat) {
    // 卷面没写班级时，用考号跨班找，全班只命中一个才敢用
    const hits = classList.filter((klass) => roster.some(
      (item) => item.classId === klass.id && digitsOf(item.seatNo) === seat
    ));
    if (hits.length === 1) cls = hits[0];
  }
  if (!cls && !res.className && batchInfo.classId) {
    cls = classList.find((item) => item.id === batchInfo.classId) || null;
  }

  if (cls) {
    if (!res.className) res.className = cls.name;
    const clsStudents = studentsOf(cls);
    const bySeat = seat ? clsStudents.find((item) => digitsOf(item.seatNo) === seat) : null;
    let rival = null;
    let rivalScore = 0;
    if (name) {
      clsStudents.forEach((item) => {
        const sc = nameSimilarity(item.name, name);
        if (sc > rivalScore) {
          rivalScore = sc;
          rival = item;
        }
      });
    }
    if (bySeat) {
      // 考号指向 A，但认出来的字更像 B —— 两边都摆出来让老师点一下，别自作主张
      if (rival && rival.name !== bySeat.name && rivalScore >= 0.66) {
        res.matchedBy = 'conflict';
        res.rosterName = bySeat.name;
        res.note = `考号 ${seat} 号在名单里是「${bySeat.name}」，但认出的字更像「${rival.name}」，请核对`;
        pushCand(bySeat.name, bySeat.seatNo, 'roster', 1);
        pushCand(rival.name, rival.seatNo, 'roster', Math.round(rivalScore * 100) / 100);
      } else {
        res.matchedBy = 'seat';
        res.rosterName = bySeat.name;
      }
    } else if (seat) {
      res.note = `班级名单里没有 ${seat} 号 —— 名单可能是别的班的，或者这个学生换了学号`;
    }
    if (!res.rosterName && rival && rivalScore >= 0.66) {
      res.matchedBy = 'name';
      res.rosterName = rival.name;
    }
    if (name) {
      clsStudents
        .map((item) => ({ item, sc: nameSimilarity(item.name, name) }))
        .filter((x) => x.sc >= 0.32)
        .sort((a, b) => b.sc - a.sc)
        .slice(0, 3)
        .forEach((x) => pushCand(x.item.name, x.item.seatNo, 'roster', Math.round(x.sc * 100) / 100));
    }
  } else if (seat || name) {
    res.note = `还没有「${res.className || batchInfo.className || '这个班'}」的名单，识别结果没有名单可核对`;
  }

  (read.candidates || []).forEach((c) => pushCand(c, '', 'ai', 0));
  res.candidates = res.candidates.slice(0, 4);
  return res;
}

module.exports = {
  IDENTITY_PROMPT,
  IDENTITY_ROSTER_NOTE,
  buildIdentityUserText,
  identityReadValid,
  normalizeIdentityRead,
  nameSimilarity,
  normKey,
  digitsOf,
  reconcileWithRoster
};

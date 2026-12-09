'use strict';

const fs = require('fs');
const path = require('path');

const OUTPUT_CONTRACT = `【输出要求】
只输出一个 JSON 对象，不要任何解释文字，不要 markdown 代码块包裹，也不要增加下面没列出的字段。字段结构如下（示例里的数字、枚举值和说明文字都必须换成这一篇的真实判定结果，不要照抄示例文字）：
{
  "transcription": "识别出的学生作文原文，无法辨认处写【?】",
  "wordCount": 96,
  "essayTitle": "学生自己写的作文标题，没写就空字符串",
  "firstSentence": "正文第一句话（不含标题），没识别到就空字符串",
  "score": 18,
  "tier": "二档（良好）",
  "dimensions": { "content": 7, "language": 7, "structure": 2, "handwriting": 2 },
  "pointsDetail": [
    { "point": "照抄本条消息给出的要点原文（条数与顺序必须和要点清单完全一致）", "covered": true, "note": "覆盖情况说明" }
  ],
  "deductions": ["硬性扣分理由"],
  "problems": ["2–4 条核心问题，优先写漏要点、语法大错、格式错误"],
  "suggestions": ["2–4 条针对性改进建议"],
  "errors": [
    { "text": "原文里真实出现的错误片段", "fix": "正确写法", "type": "时态", "note": "一句话说明" }
  ],
  "plagiarism": { "verdict": "clean", "kind": "", "note": "" },
  "teacherNote": "仅供教师查看的备注，没有就空字符串",
  "comment": "面向学生的综合评语，120 字以内，不出现姓名、班级、考号"
}

写法要求：covered 只写 true 或 false；没有内容的数组写 []，没有内容的字符串写空字符串。
枚举字段只能取：
- tier：一档（优秀）／二档（良好）／三档（合格）／四档（较差）／五档（极差）
- plagiarism.verdict：clean、copied、suspect
- errors.type：语法、时态、主谓一致、冠词、介词、词性、搭配、代词、拼写、标点、大小写、书信格式

本任务只做批改，不生成范文。`;

const QUESTION_PROMPT = `你是协助初三英语教师录入备课资料的助手。老师会给你一张试卷上「书面表达 / 作文题」部分的照片，你需要把题目信息准确提取出来。
先定位「书面表达 / Writing / 作文」部分，只提取这部分；听力、单选、完形、阅读等其它题目不属于作文题。
完整识别题目原文，不要改写。逐条列出题目明确要求学生写的内容，要点数量不固定，有几个就列几个。

如果题目给出一组备选设想、活动、地点或方案，并要求学生从中选择一项或若干项：
- 把所有备选项逐项、完整、原样放入 choiceOptions，不能省略、合并或只列其中几项。
- choiceRule 写清选择数量，例如“从四种设想中选两种”“任选一项”。
- points 中只保留一条对应的选择要求，不要把每个备选项拆成多个必写点，否则会把未选择的选项误判为漏点。
- 例如四个文化中心设想任选两项时，choiceOptions 必须列全四项，choiceRule 写“从四种设想中选两种”。

没有备选项时，choiceOptions 返回 []，choiceRule 返回空字符串。
同时判断词数要求和文体。图片模糊或不是作文题时，points 返回空数组。
另外给这道题起一个用作批次名称的中文短标题：shortTitle 不超过 10 个字，概括核心话题即可，不要照抄题干原句，不要写“假设你是李华”这类情景套话，不要出现“英语作文”“书面表达”字样，末尾不带标点。
只输出一个 JSON 对象：
{
  "title": "作文题目原文",
  "titleCn": "中文含义或中文题干",
  "shortTitle": "不超过10个字的中文短标题",
  "points": ["要点1", "要点2"],
  "choiceOptions": ["备选项1", "备选项2"],
  "choiceRule": "从以下备选项中选择……",
  "wordLimit": "如 100 词左右",
  "format": "如 记叙文 / 书信",
  "raw": "作文题部分的完整文字"
}`;

function extractSkillPrompt(text) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized.startsWith('#')) return normalized;
  const marker = normalized.indexOf('\n---\n');
  return marker === -1 ? normalized : normalized.slice(marker + 5).trim();
}

function rubricOnly(text) {
  const value = String(text || '');
  const index = value.indexOf('【输出要求】');
  return (index === -1 ? value : value.slice(0, index)).trim();
}

function loadRubric() {
  const candidates = [
    process.env.DIANMO_RUBRIC_PROMPT,
    path.join(__dirname, '..', 'rubric-skill', 'references', 'prompt-25.md')
  ].filter(Boolean);
  for (const file of candidates) {
    try {
      const body = rubricOnly(extractSkillPrompt(fs.readFileSync(file, 'utf8')));
      if (body) return body;
    } catch (_) {
      // 尝试下一个路径。
    }
  }
  throw new Error('未找到 25 分制评分标准文件');
}

const RUBRIC = loadRubric();

module.exports = {
  RUBRIC,
  OUTPUT_CONTRACT,
  QUESTION_PROMPT,
  rubricOnly,
  extractSkillPrompt
};

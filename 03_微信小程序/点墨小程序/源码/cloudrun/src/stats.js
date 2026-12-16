'use strict';

const { effectiveResult } = require('./result');

/* 统计全部现算不落库，与平台版一致。eff 口径：教师复核 > AI 初评。 */
function scoreOf(essay) {
  const result = effectiveResult(essay);
  if (!result || typeof result.score !== 'number') return null;
  return result.score;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

/* 档次分桶阈值与平台版 / tierName 一致：21/16/11/6。 */
function tierIndex(score) {
  if (score >= 21) return 0;
  if (score >= 16) return 1;
  if (score >= 11) return 2;
  if (score >= 6) return 3;
  return 4;
}

function emptyTierDist() {
  return [0, 0, 0, 0, 0];
}

function average(scores) {
  if (!scores.length) return null;
  return round1(scores.reduce((sum, value) => sum + value, 0) / scores.length);
}

function dimensionAverages(results) {
  const keys = ['content', 'language', 'structure', 'handwriting'];
  const summary = {};
  keys.forEach((key) => {
    const values = results
      .map((result) => result && result.dimensions ? Number(result.dimensions[key]) : NaN)
      .filter((value) => Number.isFinite(value));
    summary[key] = values.length ? round1(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
  });
  return summary;
}

function scoreStats(scores) {
  if (!scores.length) {
    return {
      count: 0, avg: null, max: null, min: null, delta: null, tierDist: emptyTierDist()
    };
  }
  const stats = {
    count: scores.length,
    avg: average(scores),
    max: Math.max(...scores),
    min: Math.min(...scores),
    delta: scores.length >= 2 ? round1(scores[scores.length - 1] - scores[scores.length - 2]) : null,
    tierDist: emptyTierDist()
  };
  scores.forEach((score) => {
    stats.tierDist[tierIndex(score)] += 1;
  });
  return stats;
}

/* ---------- 班级总览 ---------- */

function classOverview(workspace) {
  const studentsByClass = new Map();
  workspace.classes.forEach((klass) => {
    studentsByClass.set(klass.id, []);
  });
  workspace.students.forEach((student) => {
    if (studentsByClass.has(student.classId)) studentsByClass.get(student.classId).push(student);
  });

  // 先按学生归集已批改作文，班级聚合与学生小结共用
  const essaysByStudent = new Map();
  let unboundEssays = 0;
  let unboundGraded = 0;
  workspace.batches.forEach((batch) => {
    (batch.essays || []).forEach((essay) => {
      if (!essay.studentId || !workspace.students.some((student) => student.id === essay.studentId)) {
        unboundEssays += 1;
        return;
      }
      const score = scoreOf(essay);
      if (!essaysByStudent.has(essay.studentId)) essaysByStudent.set(essay.studentId, []);
      const list = essaysByStudent.get(essay.studentId);
      if (score !== null) list.push({ essay, score, result: effectiveResult(essay) });
    });
  });
  workspace.students.forEach((student) => {
    if (!essaysByStudent.has(student.id)) essaysByStudent.set(student.id, []);
  });

  const classes = workspace.classes.map((klass) => {
    const students = studentsByClass.get(klass.id) || [];
    const summaries = [];
    const classScores = [];
    students.forEach((student) => {
      const entries = essaysByStudent.get(student.id) || [];
      const scores = entries.map((entry) => entry.score);
      if (scores.length) classScores.push(...scores);
      summaries.push({
        id: student.id,
        name: student.name,
        seatNo: student.seatNo || '',
        essayCount: scores.length,
        avg: average(scores)
      });
    });
    const stats = scoreStats(classScores);
    let pending = 0;
    essaysByStudent.forEach((entries, studentId) => {
      const student = workspace.students.find((item) => item.id === studentId);
      if (!student || student.classId !== klass.id) return;
      // 绑定了但还没出分的作文也算进班级的「待批改」
      workspace.batches.forEach((batch) => {
        (batch.essays || []).forEach((essay) => {
          if (essay.studentId === studentId && scoreOf(essay) === null) pending += 1;
        });
      });
    });
    return {
      id: klass.id,
      name: klass.name,
      studentCount: students.length,
      essayCount: classScores.length,
      pending,
      avg: stats.avg,
      max: stats.max,
      min: stats.min,
      tierDist: stats.tierDist,
      students: summaries
    };
  });

  workspace.students.forEach((student) => {
    if (studentsByClass.has(student.classId)) return;
    unboundEssays += essaysByStudent.get(student.id).length;
  });

  return { classes, unboundEssays };
}

/* ---------- 学生个人档案 ---------- */

function studentProfile(workspace, studentId) {
  const student = workspace.students.find((item) => item.id === studentId);
  if (!student) {
    throw Object.assign(new Error('学生不存在，可能已被删除'), { status: 404 });
  }
  const klass = workspace.classes.find((item) => item.id === student.classId);
  const records = [];
  let pending = 0;
  workspace.batches.forEach((batch) => {
    (batch.essays || []).forEach((essay) => {
      if (essay.studentId !== student.id) return;
      const result = effectiveResult(essay);
      if (!result || typeof result.score !== 'number') {
        pending += 1;
        return;
      }
      records.push({
        batchId: batch.id,
        essayId: essay.id,
        batchTitle: batch.shortTitle || batch.title || '未命名作文题',
        no: essay.no,
        date: essay.createdAt || batch.createdAt,
        score: result.score,
        tier: result.tier || '',
        dimensions: result.dimensions || {},
        wordCount: result.wordCount || 0
      });
    });
  });
  records.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const stats = scoreStats(records.map((record) => record.score));
  stats.dimensions = dimensionAverages(
    records.map((record) => ({ dimensions: record.dimensions }))
  );
  stats.pending = pending;

  // 同班对照：只算其他学生，样本不足时不误导
  const otherScores = [];
  workspace.students.forEach((other) => {
    if (other.id === student.id || other.classId !== student.classId) return;
    workspace.batches.forEach((batch) => {
      (batch.essays || []).forEach((essay) => {
        if (essay.studentId === other.id) {
          const score = scoreOf(essay);
          if (score !== null) otherScores.push(score);
        }
      });
    });
  });
  const classAvg = average(otherScores);

  return {
    student: {
      id: student.id,
      name: student.name,
      seatNo: student.seatNo || '',
      classId: student.classId || '',
      className: klass ? klass.name : ''
    },
    stats,
    classAvg,
    classSample: otherScores.length,
    records
  };
}

/* ---------- 成绩归档表：一个班的学生 × 各次作文 的成绩矩阵 ---------- */

/* 学生在矩阵里的顺序与按名单绑定一致：学号小的排前面。 */
function archiveMatrix(workspace, classId) {
  const klass = workspace.classes.find((item) => item.id === classId);
  if (!klass) {
    throw Object.assign(new Error('班级不存在，可能已被删除'), { status: 404 });
  }
  const students = workspace.students
    .filter((student) => student.classId === classId)
    .sort((a, b) => {
      const na = parseInt(String(a.seatNo || ''), 10);
      const nb = parseInt(String(b.seatNo || ''), 10);
      if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
      if (Number.isFinite(na)) return -1;
      if (Number.isFinite(nb)) return 1;
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN');
    });
  // 这个班有作文的批次按时间正排列列；完全没挂作文的批次不进表
  const batches = workspace.batches
    .filter((batch) => (batch.essays || []).some((essay) => {
      const student = workspace.students.find((s) => s.id === essay.studentId);
      return student && student.classId === classId;
    }))
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));

  const header = ['姓名', '学号'].concat(
    batches.map((batch) => `${batch.shortTitle || batch.title || '未命名'}(${String(batch.createdAt || '').slice(0, 10)})`)
  );
  const rows = [header];
  students.forEach((student) => {
    const line = [student.name || '', student.seatNo || ''];
    batches.forEach((batch) => {
      const essay = (batch.essays || []).find((item) => item.studentId === student.id);
      const result = essay ? effectiveResult(essay) : null;
      line.push(result && typeof result.score === 'number' ? String(result.score) : '');
    });
    rows.push(line);
  });
  const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  return {
    filename: `${safeName(klass.name)}_成绩归档表.csv`,
    csv
  };
}

function csvCell(value) {
  const text = String(value === undefined || value === null ? '' : value);
  if (/^[=+\-@\t\r]/.test(text.trimStart())) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function safeName(value) {
  return String(value || '班级').replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
}

module.exports = {
  classOverview,
  studentProfile,
  scoreStats,
  tierIndex,
  archiveMatrix
};

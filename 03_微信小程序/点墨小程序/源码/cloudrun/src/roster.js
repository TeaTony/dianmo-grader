'use strict';

const { uid, cleanText } = require('./util');
const { readRosterRows } = require('./xlsx');

// 姓名口径与平台版一致：2—4 个汉字（·用于少数民族姓名），排除表头词。
const NAME_PATTERN = /^[\u4e00-\u9fa5·]{2,4}$/;
const NOT_A_NAME = new Set([
  '姓名', '名字', '学号', '考号', '序号', '座位号', '座号', '班级', '学生', '名单', '备注',
  'name', 'no', 'id', 'seat'
]);

const MAX_CLASSES = 50;
const MAX_STUDENTS = 2000;
const IMPORT_LIMIT = 5 * 1024 * 1024;

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function findClass(workspace, classId) {
  return workspace.classes.find((item) => item.id === classId);
}

function findStudent(workspace, studentId) {
  return workspace.students.find((item) => item.id === studentId);
}

function seatSortKey(seatNo) {
  const text = String(seatNo || '').trim();
  if (/^\d{1,4}$/.test(text)) return { number: Number(text), text };
  return { number: Number.MAX_SAFE_INTEGER, text };
}

/* 名单页顺序：学号数字小的在前，没有学号的按姓名排到最后一段。 */
function sortStudents(students) {
  return students.slice().sort((a, b) => {
    const left = seatSortKey(a.seatNo);
    const right = seatSortKey(b.seatNo);
    if (left.number !== right.number) return left.number - right.number;
    if (left.text !== right.text) return left.text < right.text ? -1 : 1;
    return String(a.name).localeCompare(String(b.name), 'zh-Hans-CN');
  });
}

function publicStudent(student) {
  return {
    id: student.id,
    classId: student.classId || '',
    name: student.name,
    seatNo: student.seatNo || '',
    createdAt: student.createdAt
  };
}

function listRoster(workspace) {
  const classes = workspace.classes.map((item) => ({
    id: item.id,
    name: item.name,
    studentCount: workspace.students.filter((student) => student.classId === item.id).length
  }));
  const students = sortStudents(workspace.students).map(publicStudent);
  return { classes, students };
}

function createClass(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const name = cleanText(body.name, 40);
    if (!name) fail('请填写班级名称');
    if (workspace.classes.some((item) => item.name === name)) fail('已有同名班级', 409);
    if (workspace.classes.length >= MAX_CLASSES) fail('班级数量已达上限（50 个）');
    const klass = {
      id: uid('c_'),
      name,
      createdAt: new Date().toISOString()
    };
    workspace.classes.push(klass);
    return { class: klass };
  });
}

/* 改名后同步批次里的班级快照，避免批改页还显示旧班名。 */
function updateClass(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const klass = findClass(workspace, body.id);
    if (!klass) fail('班级不存在', 404);
    const name = cleanText(body.name, 40);
    if (!name) fail('请填写班级名称');
    if (workspace.classes.some((item) => item.id !== klass.id && item.name === name)) {
      fail('已有同名班级', 409);
    }
    klass.name = name;
    workspace.batches.forEach((batch) => {
      if (batch.classId === klass.id) batch.className = name;
    });
    return { class: klass };
  });
}

/* 平台版口径：班里还有学生时禁止删班，防止误删整份名单。 */
function deleteClass(store, ownerKey, classId) {
  return store.mutate(ownerKey, (workspace) => {
    const index = workspace.classes.findIndex((item) => item.id === classId);
    if (index === -1) fail('班级不存在', 404);
    const remaining = workspace.students.filter((student) => student.classId === classId);
    if (remaining.length) {
      fail(`班里还有 ${remaining.length} 名学生，先删除学生后再删班级`, 409);
    }
    workspace.classes.splice(index, 1);
    workspace.batches.forEach((batch) => {
      if (batch.classId === classId) batch.classId = '';
    });
    return { deleted: true };
  });
}

function createStudent(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const klass = findClass(workspace, cleanText(body.classId, 80));
    if (!klass) fail('请先选择班级');
    const name = cleanText(body.name, 20);
    if (!NAME_PATTERN.test(name)) fail('请填写 2—4 字的姓名');
    if (workspace.students.some((item) => item.classId === klass.id && item.name === name)) {
      fail('该班已有同名学生，如需补学号请用「改」直接更新', 409);
    }
    if (workspace.students.length >= MAX_STUDENTS) fail('学生数量已达上限');
    const student = {
      id: uid('s_'),
      classId: klass.id,
      name,
      seatNo: cleanText(body.seatNo, 32),
      createdAt: new Date().toISOString()
    };
    workspace.students.push(student);
    return { student: publicStudent(student) };
  });
}

function updateStudent(store, ownerKey, body) {
  return store.mutate(ownerKey, (workspace) => {
    const student = findStudent(workspace, body.id);
    if (!student) fail('学生不存在', 404);
    if (body.classId !== undefined) {
      const klass = findClass(workspace, cleanText(body.classId, 80));
      if (!klass) fail('目标班级不存在', 404);
      student.classId = klass.id;
    }
    if (body.name !== undefined) {
      const name = cleanText(body.name, 20);
      if (!NAME_PATTERN.test(name)) fail('请填写 2—4 字的姓名');
      const duplicate = workspace.students.some((item) =>
        item.id !== student.id && item.classId === student.classId && item.name === name
      );
      if (duplicate) fail('目标班级已有同名学生', 409);
      student.name = name;
    }
    if (body.seatNo !== undefined) student.seatNo = cleanText(body.seatNo, 32);
    return { student: publicStudent(student) };
  });
}

/* 删除学生只解除作文绑定，作文与批改记录保留（与平台版「连作文一起删」不同：
   小程序没有自动建档机制，不存在档案复活问题，解除绑定就够了）。 */
function deleteStudent(store, ownerKey, studentId) {
  return store.mutate(ownerKey, (workspace) => {
    const index = workspace.students.findIndex((item) => item.id === studentId);
    if (index === -1) fail('学生不存在', 404);
    let unbound = 0;
    workspace.batches.forEach((batch) => {
      (batch.essays || []).forEach((essay) => {
        if (essay.studentId === studentId) {
          essay.studentId = '';
          unbound += 1;
        }
      });
    });
    workspace.students.splice(index, 1);
    return { deleted: true, unbound };
  });
}

/* ---------- 花名册导入 ---------- */

function looksLikeHeader(row) {
  return row.some((cell) => NOT_A_NAME.has(String(cell || '').toLowerCase()));
}

/* 一行里找姓名和学号：姓名取第一个匹配 2—4 字汉字的单元格，
   学号在姓名附近（先右后左）取纯数字，避免把成绩列当学号。
   传入前单元格已按空白拆开（见 importStudents）。 */
function nameSeatOfRow(row) {
  const cells = row.map((cell) => String(cell || '').trim()).filter(Boolean);
  const nameIndex = cells.findIndex((cell) => NAME_PATTERN.test(cell) && !NOT_A_NAME.has(cell));
  if (nameIndex === -1) return null;
  const name = cells[nameIndex];
  let seat = '';
  for (let distance = 1; distance <= 2; distance += 1) {
    const right = cells[nameIndex + distance];
    if (right && /^\d{1,4}$/.test(right)) {
      seat = right;
      break;
    }
    const left = cells[nameIndex - distance];
    if (left && /^\d{1,4}$/.test(left)) {
      seat = left;
      break;
    }
  }
  return { name, seat };
}

function importStudents(store, ownerKey, body) {
  const classId = cleanText(body.classId, 80);
  const dataBase64 = String(body.dataBase64 || '');
  // 粘贴导入：小程序端把名单文字直接传上来，省掉聊天里选文件一步
  const pasteText = body.text === undefined ? '' : String(body.text);
  return store.mutate(ownerKey, async (workspace) => {
    const klass = findClass(workspace, classId);
    if (!klass) fail('请先选择导入到哪个班级');
    let buffer;
    if (pasteText.trim()) {
      buffer = Buffer.from(pasteText, 'utf8');
    } else {
      try {
        buffer = Buffer.from(dataBase64, 'base64');
      } catch (_) {
        fail('名单文件内容无法解析');
      }
    }
    if (!buffer || !buffer.length) fail('名单文件是空的');
    if (buffer.length > IMPORT_LIMIT) fail('名单文件超过 5MB，请删减后再导入');
    let rows;
    try {
      rows = readRosterRows(buffer, body.filename);
    } catch (error) {
      // 文件格式问题属于客户端错误，统一按 400 返回
      fail(error && error.message || '名单文件无法解析', 400);
    }
    let added = 0;
    let merged = 0;
    let skipped = 0;
    const now = new Date().toISOString();
    for (const rawRow of rows) {
      // 单元格按空白拆开再识别：Excel 复制的「姓名\t学号」是一个合并单元格，
      // 手打的「1 王小雨」也只有空格，拆开才能同时兼容两类输入。
      const row = rawRow.flatMap((cell) => String(cell || '').split(/\s+/)).filter(Boolean);
      if (!row.length || looksLikeHeader(row)) continue;
      const found = nameSeatOfRow(row);
      if (!found) {
        skipped += 1;
        continue;
      }
      const existing = workspace.students.find(
        (item) => item.classId === klass.id && item.name === found.name
      );
      if (existing) {
        // 平台版口径：已存在只补空学号，不重复建档
        if (!existing.seatNo && found.seat) existing.seatNo = found.seat;
        merged += 1;
        continue;
      }
      if (workspace.students.length >= MAX_STUDENTS) {
        fail('学生数量已达上限，只导入了部分名单', 409);
      }
      workspace.students.push({
        id: uid('s_'),
        classId: klass.id,
        name: found.name,
        seatNo: found.seat || '',
        createdAt: now
      });
      added += 1;
    }
    // 学号重复只是提醒，不拦导入（可能确实是手工编号重了）
    const seen = new Map();
    let duplicateSeatNo = 0;
    workspace.students
      .filter((item) => item.classId === klass.id && item.seatNo)
      .forEach((item) => {
        if (seen.has(item.seatNo)) duplicateSeatNo += 1;
        else seen.set(item.seatNo, item.id);
      });
    return { added, merged, skipped, duplicateSeatNo, classId: klass.id };
  });
}

module.exports = {
  NAME_PATTERN,
  MAX_CLASSES,
  MAX_STUDENTS,
  listRoster,
  createClass,
  updateClass,
  deleteClass,
  createStudent,
  updateStudent,
  deleteStudent,
  importStudents,
  sortStudents
};

'use strict';

/* 一次性导入（2026-12-10 平台数据迁移）：
   冷启动时若容器里有 import-payload.json，把打包好的班级/名单/批次合并写入
   目标教师工作区，成功后删除数据文件；没有该文件时是空操作。
   合并规则（幂等，重复冷启动不会产生重复数据）：
   - 班级按 id 复用，其次按同名复用，都没有才新增；
   - 学生按「班级 + 姓名」复用，id 被占用时换新 id；
   - 批次按 id 跳过已有，作文 studentId / 批次 classId 重映射到合并后的 id。 */

const fs = require('fs');
const path = require('path');
const { sha256, uid } = require('./util');

const PAYLOAD_FILE = path.join(__dirname, '..', 'import-payload-20261210.json');

// 导入状态快照，供 /api/health 诊断暴露（2026-12-10 一次性迁移用）
const state = { ran: false, payloadFound: false, summary: null, error: '' };

function importState() {
  return state;
}

async function importOnce(store) {
  let raw;
  try {
    raw = fs.readFileSync(PAYLOAD_FILE, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      state.payloadFound = false;
      return null;
    }
    state.error = 'read: ' + (error && error.message || error);
    throw error;
  }
  state.payloadFound = true;
  state.ran = true;
  const payload = JSON.parse(raw);
  const incoming = payload.workspace;
  const ownerKey = sha256(payload.targetOpenid);
  // 误目标清理：早期导入包写错过 openid，这里按 plain openid 删掉孤儿工作区（仅 MySQL 存储支持）
  const staleOpenids = Array.isArray(payload.cleanupOpenids) ? payload.cleanupOpenids : [];
  if (staleOpenids.length && store.pool) {
    const staleKeys = staleOpenids.map((openid) => sha256(String(openid)));
    try {
      const [ret] = await store.pool.query('DELETE FROM dianmo_workspaces WHERE owner_key IN (?)', [staleKeys]);
      console.log('[dianmo-import] cleanup rows=' + (ret.affectedRows || 0));
    } catch (error) {
      console.error('[dianmo-import] cleanup failed: ' + (error && error.message || error));
    }
  }
  console.log('[dianmo-import] start classes=' + incoming.classes.length +
    ' students=' + incoming.students.length + ' batches=' + incoming.batches.length);
  let summary;
  try {
    summary = await store.mutate(ownerKey, (workspace) => {
    const classIdMap = new Map();
    let addedClasses = 0;
    for (const klass of incoming.classes) {
      const hit = workspace.classes.find((item) => item.id === klass.id) ||
        workspace.classes.find((item) => item.name === klass.name);
      if (hit) {
        classIdMap.set(klass.id, hit.id);
        continue;
      }
      workspace.classes.push({
        id: klass.id,
        name: klass.name,
        createdAt: klass.createdAt || new Date().toISOString()
      });
      classIdMap.set(klass.id, klass.id);
      addedClasses += 1;
    }
    const studentIdMap = new Map();
    let addedStudents = 0;
    for (const student of incoming.students) {
      const classId = classIdMap.get(student.classId) || '';
      const hit = workspace.students.find((item) => item.classId === classId && item.name === student.name) ||
        (classId ? null : workspace.students.find((item) => item.name === student.name));
      if (hit) {
        studentIdMap.set(student.id, hit.id);
        continue;
      }
      const idTaken = workspace.students.some((item) => item.id === student.id);
      const newId = idTaken ? uid('s_') : student.id;
      workspace.students.push({
        id: newId,
        classId: classId,
        name: student.name,
        seatNo: student.seatNo || '',
        createdAt: student.createdAt || new Date().toISOString()
      });
      studentIdMap.set(student.id, newId);
      addedStudents += 1;
    }
    let addedBatches = 0;
    let skippedBatches = 0;
    let importedEssays = 0;
    for (const batch of incoming.batches) {
      if (workspace.batches.some((item) => item.id === batch.id)) {
        skippedBatches += 1;
        continue;
      }
      const classId = classIdMap.get(batch.classId) || '';
      const klass = classId ? workspace.classes.find((item) => item.id === classId) : null;
      workspace.batches.unshift(Object.assign({}, batch, {
        classId: classId,
        className: klass ? klass.name : String(batch.className || ''),
        essays: (batch.essays || []).map((essay) => Object.assign({}, essay, {
          studentId: studentIdMap.get(essay.studentId) || ''
        }))
      }));
      addedBatches += 1;
      importedEssays += (batch.essays || []).length;
    }
    return { addedClasses: addedClasses, addedStudents: addedStudents, addedBatches: addedBatches, skippedBatches: skippedBatches, importedEssays: importedEssays };
    });
  } catch (error) {
    state.error = 'mutate: ' + (error && error.message || error);
    throw error;
  }
  fs.unlinkSync(PAYLOAD_FILE);
  state.summary = summary.result;
  console.log('[dianmo-import] done ' + JSON.stringify(summary.result));
  return summary.result;
}

module.exports = { importOnce, importState };

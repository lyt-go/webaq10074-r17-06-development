import { findAcceptedReview } from './maintenance-store.js';

const TASK_PREFIX = 'release-verify-desk:maintenance-followup:';
const RECEIPT_PREFIX = 'release-verify-desk:maintenance-followup-receipt:';
const ASSIGNMENT_PREFIX = 'release-verify-desk:maintenance-assignment:';
const CLAIM_PREFIX = 'release-verify-desk:maintenance-claim:';
const SWITCH_CLAIM_PREFIX = 'release-verify-desk:maintenance-switch-claim:';
const TASK_TYPE = 'maintenance-followup';
const RECEIPT_TYPE = 'maintenance-followup-receipt';
const CLAIM_TYPE = 'maintenance-followup-claim';
const SWITCH_ORDER_TYPE = 'maintenance-device-switch';
const SWITCH_CLAIM_TYPE = 'maintenance-switch-claim';
const ID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\da-z.-]+)?$/i;
const BUILD = /^[a-f\d]{64}$/;

function coordinate(value) {
  if (!Number.isSafeInteger(value?.line) || value.line < 1
      || !Number.isSafeInteger(value.column) || value.column < 0) {
    throw new Error('请填写有效的生成行列。');
  }
  return { line: value.line, column: value.column };
}

function date(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isSeat(value) {
  return typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= 80;
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('无法读取这份内部交班材料。');
  }
}

function workFields(value) {
  if (!ID.test(value?.id) || !ID.test(value?.originalReviewId)
      || !VERSION.test(value.version) || !BUILD.test(value.buildId)
      || typeof value.script !== 'string' || !value.script.endsWith('.js')
      || !date(value.startedAt) || (value.assignee !== undefined && !isSeat(value.assignee))) {
    throw new Error('内部交班材料缺少本次办理或原构建信息。');
  }
  const fields = { id: value.id, originalReviewId: value.originalReviewId, version: value.version,
    buildId: value.buildId, script: value.script, generated: coordinate(value.generated), startedAt: value.startedAt };
  if (value.assignee !== undefined) fields.assignee = value.assignee;
  return fields;
}

function sameWork(first, second) {
  return JSON.stringify(workFields(first)) === JSON.stringify(workFields(second));
}

export function readFollowup(text) {
  const value = parse(text);
  if (value?.type !== TASK_TYPE || value.formatVersion !== 1) throw new Error('请选择内部维护交班单。');
  return { type: TASK_TYPE, formatVersion: 1, ...workFields(value) };
}

export function readFollowupReceipt(text) {
  const value = parse(text);
  if (value?.type !== RECEIPT_TYPE || value.formatVersion !== 1
      || typeof value.position?.source !== 'string' || !value.position.source.trim()
      || !date(value.completedAt)
      || (value.assignee !== undefined && (typeof value.claimId !== 'string' || !ID.test(value.claimId)))
      || (value.switchId !== undefined && !ID.test(value.switchId))) {
    throw new Error('请选择内部维护交班办理回执。');
  }
  const receipt = { type: RECEIPT_TYPE, formatVersion: 1, ...workFields(value),
    position: { source: value.position.source, ...coordinate(value.position) }, completedAt: value.completedAt };
  if (value.assignee !== undefined) receipt.claimId = value.claimId;
  if (value.switchId !== undefined) receipt.switchId = value.switchId;
  return receipt;
}

export function readFollowupClaim(text) {
  const value = parse(text);
  if (value?.type !== CLAIM_TYPE || value.formatVersion !== 1 || !isSeat(value.assignee)
      || typeof value.claimId !== 'string' || !ID.test(value.claimId) || !date(value.claimedAt)) {
    throw new Error('请选择内部维护接管确认。');
  }
  return { type: CLAIM_TYPE, formatVersion: 1, ...workFields(value), claimId: value.claimId, claimedAt: value.claimedAt };
}

export function readSwitchOrder(text) {
  const value = parse(text);
  if (value?.type !== SWITCH_ORDER_TYPE || value.formatVersion !== 1
      || typeof value.switchId !== 'string' || !ID.test(value.switchId)
      || typeof value.oldClaimId !== 'string' || !ID.test(value.oldClaimId)
      || !date(value.oldClaimedAt) || !date(value.issuedAt)
      || !isSeat(value.assignee)) {
    throw new Error('请选择原席出具的换机接办依据。');
  }
  return { type: SWITCH_ORDER_TYPE, formatVersion: 1, ...workFields(value),
    switchId: value.switchId, oldClaimId: value.oldClaimId,
    oldClaimedAt: value.oldClaimedAt, issuedAt: value.issuedAt };
}

export function readSwitchClaim(text) {
  const value = parse(text);
  if (value?.type !== SWITCH_CLAIM_TYPE || value.formatVersion !== 1
      || typeof value.switchId !== 'string' || !ID.test(value.switchId)
      || typeof value.claimId !== 'string' || !ID.test(value.claimId)
      || !date(value.acceptedAt) || (value.oldClaimId !== undefined && !ID.test(value.oldClaimId))) {
    throw new Error('请选择新设备的换机接办确认。');
  }
  const claim = { type: SWITCH_CLAIM_TYPE, formatVersion: 1, ...workFields(value),
    switchId: value.switchId, claimId: value.claimId, acceptedAt: value.acceptedAt };
  if (value.oldClaimId !== undefined) claim.oldClaimId = value.oldClaimId;
  return claim;
}

function findLocal(key) {
  const value = localStorage.getItem(key);
  return value ? JSON.parse(value) : null;
}

function saveLocal(key, record) {
  localStorage.setItem(key, JSON.stringify(record));
}

function assignmentKey(reviewId, { line, column }) {
  return `${ASSIGNMENT_PREFIX}${reviewId}:${line}:${column}`;
}

// 原席只凭原复查号即可查回该复查下的全部交班单及其接管/换机/结案状态。
export function listFollowupAssignments(reviewId) {
  if (!ID.test(reviewId)) throw new Error('请输入有效的原复查单号。');
  const prefix = `${ASSIGNMENT_PREFIX}${reviewId}:`;
  const rows = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith(prefix)) {
      const record = findLocal(key);
      if (record?.task) rows.push({ key, record });
    }
  }
  return rows.sort((a, b) => {
    const aTime = Date.parse(a.record.task.startedAt) || 0;
    const bTime = Date.parse(b.record.task.startedAt) || 0;
    return aTime - bTime || a.key.localeCompare(b.key);
  });
}

export async function prepareFollowup(reviewId, line, column, assignee = '', transfer = false) {
  const original = findAcceptedReview(reviewId)?.review;
  if (!original) throw new Error('请先查询原已受理的维护复查单。');
  if (original.generated.line === line && original.generated.column === column) {
    throw new Error('请选择另一个需要复查的生成位置。');
  }
  const generated = coordinate({ line, column });
  const { id: originalReviewId, version, buildId, script } = original;
  if (assignee && !isSeat(assignee)) throw new Error('请输入有效的接手席名称。');
  const key = assignmentKey(reviewId, generated);
  return navigator.locks.request(key, () => {
    const active = findLocal(key);
    if (active) {
      if (transfer && (active.claim || active.closedAt || active.receipt)) {
        throw new Error('原席已登记接管确认或结案，不能转派同一笔交班。');
      }
      if (assignee === active.task.assignee && !transfer) return active.task;
      if (!transfer) throw new Error('已有指定接手席的交班单，转交其他接手席请使用转派。');
      if (assignee === active.task.assignee) throw new Error('请填写不同的接手席。');
    }
    if (transfer && !active) throw new Error('尚无指定接手席的交班可转派。');
    if (transfer && !assignee) throw new Error('请填写新的接手席。');
    const task = { type: TASK_TYPE, formatVersion: 1, id: crypto.randomUUID(), originalReviewId,
      version, buildId, script, generated, startedAt: new Date().toISOString() };
    if (assignee) task.assignee = assignee;
    saveLocal(assignee ? key : TASK_PREFIX + task.id, { task });
    return task;
  });
}

export async function claimFollowup(task, seat) {
  if (!task.assignee || task.assignee !== seat) throw new Error('本次交班指定的接手席与当前填写的席名不一致。');
  const key = CLAIM_PREFIX + task.id;
  return navigator.locks.request(key, () => {
    const previous = findLocal(key);
    if (previous) {
      if (!sameWork(previous, task)) throw new Error('本机接管确认与本次交班不符。');
      return previous;
    }
    const claim = readFollowupClaim(JSON.stringify({
      ...task, type: CLAIM_TYPE, claimId: crypto.randomUUID(), claimedAt: new Date().toISOString(),
    }));
    saveLocal(key, claim);
    return claim;
  });
}

export async function registerFollowupClaim(claim) {
  const key = assignmentKey(claim.originalReviewId, claim.generated);
  return navigator.locks.request(key, () => {
    const active = findLocal(key);
    if (!active || !active.task || !sameWork(active.task, claim)) throw new Error('接管确认与本机当前交班单不符。');
    if (active.claim && JSON.stringify(active.claim) !== JSON.stringify(claim)) {
      throw new Error('本机已经登记过另一份接管确认。');
    }
    if (!active.claim) {
      saveLocal(key, { ...active, claim, claimRegisteredAt: new Date().toISOString() });
    }
    return active.task;
  });
}

// 原席为已登记原设备接管、尚未结案的原交班单出具换机办理依据。
// 依据绑定原接管确认（含原接管时刻），是新设备合法继续办理的唯一凭证。
export async function issueSwitchOrder(reviewId, line, column) {
  const generated = coordinate({ line, column });
  const key = assignmentKey(reviewId, generated);
  return navigator.locks.request(key, () => {
    const active = findLocal(key);
    if (!active?.task) throw new Error('没有查到这张原交班单，请先发出交班单并登记接管确认。');
    if (active.receipt || active.closedAt) throw new Error('该原交班已经结案，不能再出具换机接办依据。');
    if (!active.claim) throw new Error('原席尚未登记原设备的接管确认，不能办理换机接办。');
    if (active.switchOrder) return active.switchOrder;
    const order = readSwitchOrder(JSON.stringify({
      ...workFields(active.task),
      type: SWITCH_ORDER_TYPE, formatVersion: 1,
      switchId: crypto.randomUUID(),
      oldClaimId: active.claim.claimId,
      oldClaimedAt: active.claim.claimedAt,
      issuedAt: new Date().toISOString(),
    }));
    saveLocal(key, { ...active, switchOrder: order });
    return order;
  });
}

// 新设备持原交班单与换机依据，完成真实定位后确认新机接办。
export async function createSwitchClaim(order, seat) {
  if (!order?.assignee || order.assignee !== seat) {
    throw new Error('换机依据指定的接手席与当前填写的席名不一致。');
  }
  const key = SWITCH_CLAIM_PREFIX + order.id;
  return navigator.locks.request(key, () => {
    const previous = findLocal(key);
    if (previous) {
      if (previous.switchId !== order.switchId || !sameWork(previous, order)) {
        throw new Error('本机已经办理过另一份换机接办，请核对换机办理依据。');
      }
      return previous;
    }
    const claim = readSwitchClaim(JSON.stringify({
      ...workFields(order),
      type: SWITCH_CLAIM_TYPE, formatVersion: 1,
      switchId: order.switchId,
      oldClaimId: order.oldClaimId,
      claimId: crypto.randomUUID(),
      acceptedAt: new Date().toISOString(),
    }));
    saveLocal(key, claim);
    return claim;
  });
}

// 原席登记新设备交回的换机接办确认，并校验它与本机出具的依据、原接管链一致。
export async function registerSwitchClaim(claim) {
  const key = assignmentKey(claim.originalReviewId, claim.generated);
  return navigator.locks.request(key, () => {
    const active = findLocal(key);
    if (!active?.task || !sameWork(active.task, claim)) {
      throw new Error('新机接办确认与本机原交班单不符。');
    }
    if (!active.switchOrder) throw new Error('原席尚未出具这份交班的换机办理依据。');
    if (claim.switchId !== active.switchOrder.switchId) {
      throw new Error('新机接办确认对应的换机依据不是本机出具的那一份。');
    }
    if (claim.oldClaimId && claim.oldClaimId !== active.claim?.claimId) {
      throw new Error('换机接办链没有绑定本机已登记的原接管确认。');
    }
    if (active.switchClaim && JSON.stringify(active.switchClaim) !== JSON.stringify(claim)) {
      throw new Error('本机已经登记过另一份新机接办确认。');
    }
    if (!active.switchClaim) {
      saveLocal(key, { ...active, switchClaim: claim, switchRegisteredAt: new Date().toISOString() });
    }
    return { key, record: findLocal(key) };
  });
}

export function completeFollowup(task, position) {
  const key = RECEIPT_PREFIX + task.id;
  const existing = findLocal(key);
  if (existing) {
    if (!sameWork(existing, task)
        || JSON.stringify(existing.position) !== JSON.stringify(position)) {
      throw new Error('本机已有这笔交班的不同办理结果，请核对材料。');
    }
    return existing;
  }
  const draft = {
    ...task, type: RECEIPT_TYPE, position, completedAt: new Date().toISOString(),
  };
  if (task.assignee) {
    const claim = findLocal(CLAIM_PREFIX + task.id);
    if (!claim || !sameWork(claim, task)) throw new Error('请先确认接管本次交班。');
    draft.claimId = claim.claimId;
  }
  const receipt = readFollowupReceipt(JSON.stringify(draft));
  saveLocal(key, receipt);
  return receipt;
}

// 换机后的新设备用换机接办确认生成回执；回执携带换机链编号，供原席核对结案。
export function completeSwitchFollowup(task, order, position) {
  if (!order || task.id !== order.id || !sameWork(task, order)) {
    throw new Error('换机办理依据与原交班单不对应。');
  }
  const claim = findLocal(SWITCH_CLAIM_PREFIX + task.id);
  if (!claim || claim.switchId !== order.switchId || !sameWork(claim, task)) {
    throw new Error('请先在新设备确认换机接办。');
  }
  const key = RECEIPT_PREFIX + task.id;
  const existing = findLocal(key);
  if (existing) {
    if (!sameWork(existing, task)
        || JSON.stringify(existing.position) !== JSON.stringify(position)
        || existing.switchId !== order.switchId || existing.claimId !== claim.claimId) {
      throw new Error('本机已有这笔换机交班的不同办理结果，请核对材料。');
    }
    return existing;
  }
  const draft = {
    ...task, type: RECEIPT_TYPE, position, completedAt: new Date().toISOString(),
    claimId: claim.claimId, switchId: order.switchId,
  };
  const receipt = readFollowupReceipt(JSON.stringify(draft));
  saveLocal(key, receipt);
  return receipt;
}

function appendSubmission(record, entry) {
  const submissions = Array.isArray(record.submissions) ? record.submissions : [];
  submissions.push(entry);
  return { ...record, submissions };
}

export async function closeFollowup(receipt) {
  const key = receipt.assignee ? assignmentKey(receipt.originalReviewId, receipt.generated) : TASK_PREFIX + receipt.id;
  return navigator.locks.request(key, () => {
    const record = findLocal(key);
    if (!record || !record.task || !sameWork(record.task, receipt)) {
      throw new Error('这份回执不对应本机发出的维护交班单。');
    }
    const receivedAt = new Date().toISOString();
    const submission = { receipt, receivedAt };

    if (record.receipt) {
      if (JSON.stringify(record.receipt) === JSON.stringify(receipt)) {
        return record;
      }
      // 已真正结案后，任何另一台设备的迟到回执都只能留档，不能再改结案结果。
      saveLocal(key, appendSubmission(record, { ...submission, outcome: 'rejected-closed' }));
      throw new Error('本次交班已经用另一份办理结果结案，迟到回执不能更改结案结果。');
    }

    let channel;
    if (receipt.switchId) {
      if (!record.switchOrder || receipt.switchId !== record.switchOrder.switchId
          || !record.switchClaim || receipt.claimId !== record.switchClaim.claimId) {
        saveLocal(key, appendSubmission(record, { ...submission, outcome: 'rejected-unauthorized' }));
        throw new Error('请先登记与这份回执相符的新机接办确认和换机办理依据。');
      }
      channel = 'device-switch';
    } else if (receipt.assignee) {
      if (record.claim?.claimId !== receipt.claimId) {
        saveLocal(key, appendSubmission(record, { ...submission, outcome: 'rejected-unauthorized' }));
        throw new Error('请先登记与这份办理回执相符的接管确认。');
      }
      channel = 'original-claim';
    } else {
      channel = 'open-task';
    }

    const closed = {
      ...record,
      receipt,
      closedAt: receivedAt,
      closingChannel: channel,
      submissions: [...(Array.isArray(record.submissions) ? record.submissions : []),
        { ...submission, outcome: 'closed', channel }],
    };
    saveLocal(key, closed);
    return closed;
  });
}

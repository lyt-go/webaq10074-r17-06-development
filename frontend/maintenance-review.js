import { acceptReview, findAcceptedReview, readReview } from './maintenance-store.js';
import {
  claimFollowup, closeFollowup, completeFollowup, completeSwitchFollowup,
  createSwitchClaim, issueSwitchOrder, listFollowupAssignments, prepareFollowup,
  readFollowup, readFollowupClaim, readFollowupReceipt, readSwitchClaim, readSwitchOrder,
  registerFollowupClaim, registerSwitchClaim,
} from './maintenance-handover-store.js';
import { downloadJSON } from './json-download.js';

// 定位引擎（含 source-map 解析）体积较大，只在真正选目录/定位时按需加载；
// 冷开维护页只查询原复查号时不会请求这部分脚本正文。
let packageEnginePromise;
function packageEngine() {
  if (!packageEnginePromise) packageEnginePromise = import('./release-package.js');
  return packageEnginePromise;
}

function formatPosition(position) {
  return position ? `${position.source}:${position.line}:${position.column}` : '该位置没有源码记录。';
}

function sameTaskWork(a, b) {
  return Boolean(a && b && a.id === b.id && a.originalReviewId === b.originalReviewId
    && a.version === b.version && a.buildId === b.buildId && a.script === b.script
    && a.startedAt === b.startedAt
    && a.generated?.line === b.generated?.line && a.generated?.column === b.generated?.column
    && (a.assignee ?? '') === (b.assignee ?? ''));
}

function channelLabel(channel) {
  if (channel === 'device-switch') return '新设备换机回执';
  if (channel === 'original-claim') return '原接管设备（旧机）回执';
  return '未指定接手席的交班回执';
}

function outcomeLabel(outcome) {
  if (outcome === 'closed') return '已用于结案';
  if (outcome === 'rejected-closed') return '结案后迟到交回，不能更改结案结果';
  return '接管依据不符，未受理';
}

function assignmentLines(record) {
  const task = record.task;
  const lines = [
    `原交班单 ${task.id} · 原复查 ${task.originalReviewId} · ${task.script}:${task.generated.line}:${task.generated.column} · ${task.assignee ? `接手席 ${task.assignee}` : '未指定接手席'}`,
  ];
  if (record.claim) {
    lines.push(`已登记接管：${record.claim.assignee} 的原设备确认 ${record.claim.claimId}；原接管时刻 ${record.claim.claimedAt}`);
  } else {
    lines.push('接管状态：尚未登记原设备接管确认');
  }
  if (record.switchOrder) {
    lines.push(`换机依据：已出具 ${record.switchOrder.switchId}（出具于 ${record.switchOrder.issuedAt}），绑定原接管确认 ${record.switchOrder.oldClaimId}`);
  } else {
    lines.push('换机接办：尚未出具换机办理依据');
  }
  if (record.switchClaim) {
    lines.push(`新机接办：新机已于 ${record.switchClaim.acceptedAt} 确认接办（新机确认 ${record.switchClaim.claimId}）`);
  } else {
    lines.push('新机接办：尚未登记新机接办确认');
  }
  if (record.receipt) {
    lines.push(`结案状态：已结案（${channelLabel(record.closingChannel)}）于 ${record.closedAt}；真正用来结案的回执确认 ${record.receipt.claimId ?? '—'}，实办位置 ${formatPosition(record.receipt.position)}，该回执实办完成时间 ${record.receipt.completedAt}`);
  } else {
    lines.push('结案状态：已登记接管但尚未可靠结案');
  }
  for (const submission of record.submissions ?? []) {
    lines.push(`交回留档：回执确认 ${submission.receipt.claimId ?? '—'}，旧/本机实办定位 ${formatPosition(submission.receipt.position)}，定位完成时间 ${submission.receipt.completedAt}，交回原席于 ${submission.receivedAt} —— ${outcomeLabel(submission.outcome)}`);
  }
  return lines;
}

const ticketInput = document.querySelector('#maintenance-ticket');
const ticketResult = document.querySelector('#maintenance-ticket-result');
const publicInput = document.querySelector('#maintenance-public');
const publicResult = document.querySelector('#maintenance-public-result');
const supportInput = document.querySelector('#maintenance-support');
const supportResult = document.querySelector('#maintenance-support-result');
const locate = document.querySelector('#maintenance-locate');
const accept = document.querySelector('#maintenance-accept');
const result = document.querySelector('#maintenance-review-result');
const lookup = document.querySelector('#maintenance-lookup');
const id = document.querySelector('#maintenance-id');
const record = document.querySelector('#maintenance-record');
const followupOriginal = document.querySelector('#maintenance-followup-original');
const followupTicket = document.querySelector('#maintenance-followup-ticket');
const followupIdentity = document.querySelector('#maintenance-followup-identity');
const followupLocate = document.querySelector('#maintenance-followup-locate');
const followupClaimSeat = document.querySelector('#maintenance-followup-claim-seat');
const followupSeat = document.querySelector('#maintenance-followup-seat');
const followupClaim = document.querySelector('#maintenance-followup-claim');
const followupClaimResult = document.querySelector('#maintenance-followup-claim-result');
const followupFinish = document.querySelector('#maintenance-followup-finish');
const followupResult = document.querySelector('#maintenance-followup-work-result');
const followupReceipt = document.querySelector('#maintenance-followup-receipt');
const followupClose = document.querySelector('#maintenance-followup-close');
const closeResult = document.querySelector('#maintenance-followup-close-result');
const createFollowupForm = document.querySelector('#maintenance-followup-create');
const sendFollowup = document.querySelector('#maintenance-followup-send');
const transferFollowup = document.querySelector('#maintenance-followup-transfer');
const claimFile = document.querySelector('#maintenance-followup-claim-file');
const claimRegister = document.querySelector('#maintenance-followup-register');
const claimRegisterResult = document.querySelector('#maintenance-followup-register-result');
const switchQueryForm = document.querySelector('#maintenance-switch-query-form');
const switchReview = document.querySelector('#maintenance-switch-review');
const switchStatus = document.querySelector('#maintenance-switch-status');
const switchIssue = document.querySelector('#maintenance-switch-issue');
const switchIssueResult = document.querySelector('#maintenance-switch-issue-result');
const switchClaimFile = document.querySelector('#maintenance-switch-claim-file');
const switchClaimRegister = document.querySelector('#maintenance-switch-claim-register');
const switchClaimRegisterResult = document.querySelector('#maintenance-switch-register-result');
const switchOrderInput = document.querySelector('#maintenance-switch-order');
const switchOrderIdentity = document.querySelector('#maintenance-switch-order-identity');
const switchPanel = document.querySelector('#maintenance-followup-switch-panel');
const switchSeat = document.querySelector('#maintenance-switch-seat');
const switchAccept = document.querySelector('#maintenance-switch-accept');
const switchClaimResult = document.querySelector('#maintenance-switch-claim-result');
const switchFinish = document.querySelector('#maintenance-switch-finish');
const switchWorkResult = document.querySelector('#maintenance-switch-work-result');

let review;
let publication;
let diagnostics;
let locationAttempt = 0;
let followup;
let followupPosition;
let followupAttempt = 0;
let currentReceipt;
let currentClaim;
let switchOrder;
let switchClaimLocal;
let currentSwitchClaim;
let switchQueryRows = [];

function refreshLocate() {
  locate.disabled = !review || !publication || !diagnostics;
  followupLocate.disabled = !followup || !publication || !diagnostics;
}

function clearLocation() {
  locationAttempt += 1;
  result.textContent = '';
  accept.disabled = true;
}

ticketInput.addEventListener('change', async () => {
  const file = ticketInput.files[0];
  review = undefined;
  ticketResult.textContent = '';
  clearLocation();
  refreshLocate();
  if (!file) return;
  try {
    const parsed = readReview(await file.text());
    if (ticketInput.files[0] !== file) return;
    review = parsed;
    id.value = review.id;
    record.textContent = '';
    ticketResult.textContent = `${review.id} · ${review.version} · ${review.script}:${review.generated.line}:${review.generated.column}`;
    refreshLocate();
  } catch (error) {
    if (ticketInput.files[0] === file) ticketResult.textContent = error.message;
  }
});

function connectDirectory(input, output, kind, setDirectory) {
  let selection = 0;
  input.addEventListener('change', async () => {
    const selected = ++selection;
    setDirectory(undefined);
    output.textContent = '';
    clearLocation();
    clearFollowupLocation();
    refreshLocate();
    if (!input.files.length) return;
    try {
      const { readReleaseDirectory } = await packageEngine();
      const directory = await readReleaseDirectory(input.files, kind);
      if (selected !== selection) return;
      setDirectory(directory);
      output.textContent = `${directory.manifest.version} 已核对 ${directory.files.size} 个文件。`;
      refreshLocate();
    } catch (error) {
      if (selected === selection) output.textContent = error.message;
    }
  });
}

connectDirectory(publicInput, publicResult, 'public', value => { publication = value; });
connectDirectory(supportInput, supportResult, 'support', value => { diagnostics = value; });

locate.addEventListener('click', async () => {
  clearLocation();
  const attempt = locationAttempt;
  const selected = review;
  if (!selected || !publication || !diagnostics) return;
  if ([publication, diagnostics].some(({ manifest }) => manifest.version !== selected.version || manifest.buildId !== selected.buildId)) {
    result.textContent = '请重选复查单对应构建的公开目录和私有调试目录。';
    return;
  }
  try {
    const { locateFrame } = await packageEngine();
    const position = await locateFrame(publication, diagnostics, selected.script, selected.generated.line, selected.generated.column);
    if (attempt !== locationAttempt) return;
    if (!position || ['source', 'line', 'column'].some(field => position[field] !== selected.original[field])) {
      result.textContent = '重新定位与原复查单不一致，请核对所选材料。';
      return;
    }
    result.textContent = `重新定位一致 · ${formatPosition(position)}`;
    accept.disabled = false;
  } catch (error) {
    if (attempt === locationAttempt) result.textContent = error.message;
  }
});

function renderAssignmentStatus(reviewId) {
  switchStatus.style.whiteSpace = 'pre-line';
  try {
    switchQueryRows = listFollowupAssignments(reviewId);
  } catch (error) {
    switchQueryRows = [];
    switchStatus.textContent = error.message;
    switchIssue.disabled = true;
    return;
  }
  if (!switchQueryRows.length) {
    switchStatus.textContent = `没有查到原复查号 ${reviewId} 对应的交班单；请先在原席发出交班单并登记接管确认。`;
    switchIssue.disabled = true;
    return;
  }
  switchStatus.textContent = switchQueryRows.map(row => assignmentLines(row.record).join('\n')).join('\n————\n');
  const actionable = switchQueryRows.some(row => row.record.claim && !row.record.receipt && !row.record.closedAt);
  switchIssue.disabled = !actionable;
}

async function runSwitchQuery(reviewId) {
  switchReview.value = reviewId;
  await Promise.resolve();
  renderAssignmentStatus(reviewId);
}

function showRecord(entry) {
  if (entry) {
    followupOriginal.value = entry.review.id;
    record.textContent = `${entry.review.id} · ${entry.review.version} · ${formatPosition(entry.review.original)} · 已受理于 ${entry.acceptedAt}`;
    void runSwitchQuery(entry.review.id);
  } else {
    record.textContent = '没有找到已受理的维护复查单。';
  }
}

accept.addEventListener('click', () => {
  if (!review || accept.disabled) return;
  try {
    const entry = acceptReview(review);
    result.textContent = '维护复查已受理。';
    id.value = review.id;
    showRecord(entry);
    accept.disabled = true;
  } catch (error) {
    result.textContent = error.message;
  }
});

lookup.addEventListener('submit', event => {
  event.preventDefault();
  showRecord(findAcceptedReview(id.value.trim().toLowerCase()));
});

function clearFollowupLocation() {
  followupAttempt += 1;
  followupPosition = undefined;
  followupResult.textContent = '';
  followupClaimResult.textContent = '';
  followupClaim.disabled = true;
  followupFinish.disabled = true;
  switchAccept.disabled = true;
  switchFinish.disabled = true;
  switchClaimResult.textContent = '';
  switchWorkResult.textContent = '';
  updateSwitchButtons();
}

function updateSwitchButtons() {
  const matched = Boolean(switchOrder && followup && sameTaskWork(switchOrder, followup));
  switchPanel.hidden = !matched;
  if (matched && !switchSeat.value) switchSeat.value = switchOrder.assignee ?? '';
  switchAccept.disabled = !(matched && Boolean(followupPosition));
  switchFinish.disabled = !(matched && Boolean(followupPosition) && Boolean(switchClaimLocal));
}

createFollowupForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (sendFollowup.disabled) return;
  sendFollowup.disabled = true;
  transferFollowup.disabled = true;
  const output = document.querySelector('#maintenance-followup-create-result');
  try {
    const line = document.querySelector('#maintenance-followup-line').valueAsNumber;
    const column = document.querySelector('#maintenance-followup-column').valueAsNumber;
    const assignee = document.querySelector('#maintenance-followup-assignee').value.trim();
    const transfer = event.submitter === transferFollowup;
    const task = await prepareFollowup(followupOriginal.value.trim().toLowerCase(), line, column, assignee, transfer);
    downloadJSON(task, `maintenance-followup-${task.id}.json`);
    output.textContent = task.assignee
      ? `${transfer ? '已转派给' : '已准备给'} ${task.assignee} 的内部交班单 ${task.id}。`
      : `已发出内部交班单 ${task.id}。`;
  } catch (error) {
    output.textContent = error.message;
  } finally {
    sendFollowup.disabled = false;
    transferFollowup.disabled = false;
  }
});

followupTicket.addEventListener('change', async () => {
  const file = followupTicket.files[0];
  followup = undefined;
  switchClaimLocal = undefined;
  followupIdentity.textContent = '';
  followupClaimSeat.hidden = true;
  followupSeat.value = '';
  clearFollowupLocation();
  refreshLocate();
  updateSwitchButtons();
  if (!file) return;
  try {
    const task = readFollowup(await file.text());
    if (followupTicket.files[0] !== file) return;
    followup = task;
    followupIdentity.textContent = `${task.id} · 原复查 ${task.originalReviewId} · ${task.version} · ${task.script}:${task.generated.line}:${task.generated.column}`;
    if (task.assignee) followupIdentity.textContent += ` · 指定 ${task.assignee}`;
    followupClaimSeat.hidden = !task.assignee;
    refreshLocate();
    updateSwitchButtons();
  } catch (error) {
    if (followupTicket.files[0] === file) followupIdentity.textContent = error.message;
  }
});

followupLocate.addEventListener('click', async () => {
  if (!followup || !publication || !diagnostics) return;
  clearFollowupLocation();
  const attempt = followupAttempt;
  const selected = followup;
  if ([publication, diagnostics].some(({ manifest }) => manifest.version !== selected.version || manifest.buildId !== selected.buildId)) {
    followupResult.textContent = '请重选交班单对应构建的公开目录和私有调试目录。';
    return;
  }
  try {
    const { locateFrame } = await packageEngine();
    const position = await locateFrame(publication, diagnostics, selected.script, selected.generated.line, selected.generated.column);
    if (attempt !== followupAttempt) return;
    followupPosition = position;
    followupResult.textContent = position ? `交班位置已核对 · ${formatPosition(position)}` : '该位置没有源码记录。';
    followupClaim.disabled = !position || !selected.assignee;
    followupFinish.disabled = !position || Boolean(selected.assignee);
    updateSwitchButtons();
  } catch (error) {
    if (attempt === followupAttempt) followupResult.textContent = error.message;
  }
});

followupSeat.addEventListener('input', () => {
  followupClaimResult.textContent = '';
  followupFinish.disabled = true;
});

followupClaim.addEventListener('click', async () => {
  if (followupClaim.disabled || !followup || !followupPosition) return;
  const attempt = followupAttempt;
  const seat = followupSeat.value.trim();
  followupClaim.disabled = true;
  try {
    const confirmation = await claimFollowup(followup, seat);
    if (attempt !== followupAttempt || seat !== followupSeat.value.trim()) return;
    downloadJSON(confirmation, `maintenance-claim-${confirmation.claimId}.json`);
    followupClaimResult.textContent = `本席 ${seat} 已确认接管，请将确认文件交给原席登记。`;
    followupFinish.disabled = false;
  } catch (error) {
    if (attempt === followupAttempt) followupClaimResult.textContent = error.message;
  } finally {
    if (attempt === followupAttempt) followupClaim.disabled = false;
  }
});

followupFinish.addEventListener('click', () => {
  if (followupFinish.disabled || !followup || !followupPosition) return;
  try {
    const receipt = completeFollowup(followup, followupPosition);
    downloadJSON(receipt, `maintenance-followup-receipt-${receipt.id}.json`);
    followupResult.textContent = `已办结交班定位 · ${formatPosition(receipt.position)}`;
  } catch (error) {
    followupResult.textContent = error.message;
  }
});

claimFile.addEventListener('change', async () => {
  const file = claimFile.files[0];
  currentClaim = undefined;
  claimRegister.disabled = true;
  claimRegisterResult.textContent = '';
  if (!file) return;
  try {
    const claim = readFollowupClaim(await file.text());
    if (claimFile.files[0] !== file) return;
    currentClaim = claim;
    claimRegister.disabled = false;
    claimRegisterResult.textContent = `待登记 ${claim.assignee} 的接管确认 · ${claim.claimId}`;
  } catch (error) {
    if (claimFile.files[0] === file) claimRegisterResult.textContent = error.message;
  }
});

claimRegister.addEventListener('click', async () => {
  if (claimRegister.disabled || !currentClaim) return;
  const claim = currentClaim;
  claimRegister.disabled = true;
  try {
    const task = await registerFollowupClaim(claim);
    if (claim === currentClaim) {
      claimRegisterResult.textContent = `已登记 ${task.assignee ?? claim.assignee} 接管 · ${task.id}`;
      await runSwitchQuery(claim.originalReviewId);
    }
  } catch (error) {
    if (claim !== currentClaim) return;
    claimRegisterResult.textContent = error.message;
    claimRegister.disabled = false;
  }
});

switchQueryForm.addEventListener('submit', event => {
  event.preventDefault();
  void runSwitchQuery(switchReview.value.trim().toLowerCase());
});

switchIssue.addEventListener('click', async () => {
  const row = switchQueryRows.find(item => item.record.claim && !item.record.receipt && !item.record.closedAt)
    ?? switchQueryRows[0];
  if (!row) return;
  const task = row.record.task;
  switchIssue.disabled = true;
  switchIssueResult.textContent = '正在出具换机办理依据…';
  try {
    const order = await issueSwitchOrder(task.originalReviewId, task.generated.line, task.generated.column);
    downloadJSON(order, `maintenance-switch-${order.switchId}.json`);
    switchIssueResult.textContent = `已出具换机办理依据 ${order.switchId}，请把它和原交班单一起交给新设备。`;
    await runSwitchQuery(task.originalReviewId);
  } catch (error) {
    switchIssueResult.textContent = error.message;
    switchIssue.disabled = false;
  }
});

switchClaimFile.addEventListener('change', async () => {
  const file = switchClaimFile.files[0];
  currentSwitchClaim = undefined;
  switchClaimRegister.disabled = true;
  switchClaimRegisterResult.textContent = '';
  if (!file) return;
  try {
    const claim = readSwitchClaim(await file.text());
    if (switchClaimFile.files[0] !== file) return;
    currentSwitchClaim = claim;
    switchClaimRegister.disabled = false;
    switchClaimRegisterResult.textContent = `待登记新机接办确认 ${claim.claimId} · 换机依据 ${claim.switchId} · ${claim.assignee}`;
  } catch (error) {
    if (switchClaimFile.files[0] === file) switchClaimRegisterResult.textContent = error.message;
  }
});

switchClaimRegister.addEventListener('click', async () => {
  if (switchClaimRegister.disabled || !currentSwitchClaim) return;
  const claim = currentSwitchClaim;
  switchClaimRegister.disabled = true;
  try {
    const resultRecord = await registerSwitchClaim(claim);
    if (claim === currentSwitchClaim) {
      switchClaimRegisterResult.textContent = `已登记新机 ${claim.assignee} 接办 · 新机确认 ${claim.claimId} · 交班单 ${resultRecord.record.task.id}`;
      await runSwitchQuery(claim.originalReviewId);
    }
  } catch (error) {
    if (claim !== currentSwitchClaim) return;
    switchClaimRegisterResult.textContent = error.message;
    switchClaimRegister.disabled = false;
  }
});

switchOrderInput.addEventListener('change', async () => {
  const file = switchOrderInput.files[0];
  switchOrder = undefined;
  switchClaimLocal = undefined;
  switchOrderIdentity.textContent = '';
  switchClaimResult.textContent = '';
  switchWorkResult.textContent = '';
  if (!file) {
    updateSwitchButtons();
    return;
  }
  try {
    const order = readSwitchOrder(await file.text());
    if (switchOrderInput.files[0] !== file) return;
    switchOrder = order;
    if (!followup) {
      switchOrderIdentity.textContent = `换机依据 ${order.switchId} 已读取；请先在上方选入它对应的原交班单。`;
    } else if (!sameTaskWork(order, followup)) {
      switchOrderIdentity.textContent = '换机办理依据与当前原交班单不对应，请核对两份材料。';
    } else {
      switchOrderIdentity.textContent = `换机依据 ${order.switchId} · 绑定原接管确认 ${order.oldClaimId} · 指定接手席 ${order.assignee}`;
    }
    updateSwitchButtons();
  } catch (error) {
    if (switchOrderInput.files[0] === file) switchOrderIdentity.textContent = error.message;
  }
});

switchSeat.addEventListener('input', () => {
  switchClaimResult.textContent = '';
});

switchAccept.addEventListener('click', async () => {
  if (switchAccept.disabled || !switchOrder || !followupPosition) return;
  const seat = switchSeat.value.trim();
  switchAccept.disabled = true;
  try {
    const claim = await createSwitchClaim(switchOrder, seat);
    switchClaimLocal = claim;
    downloadJSON(claim, `maintenance-switch-claim-${claim.claimId}.json`);
    switchClaimResult.textContent = `新设备 ${seat} 已确认换机接办（新机确认 ${claim.claimId}），请将新机确认交原席登记。`;
    updateSwitchButtons();
  } catch (error) {
    switchClaimResult.textContent = error.message;
    switchAccept.disabled = false;
  }
});

switchFinish.addEventListener('click', () => {
  if (switchFinish.disabled || !switchOrder || !followup || !followupPosition) return;
  try {
    const receipt = completeSwitchFollowup(followup, switchOrder, followupPosition);
    downloadJSON(receipt, `maintenance-followup-receipt-${receipt.id}.json`);
    switchWorkResult.textContent = `换机定位已办结并下载换机回执 · ${formatPosition(receipt.position)} · 定位完成时间 ${receipt.completedAt}`;
  } catch (error) {
    switchWorkResult.textContent = error.message;
  }
});

followupReceipt.addEventListener('change', async () => {
  const file = followupReceipt.files[0];
  currentReceipt = undefined;
  followupClose.disabled = true;
  closeResult.textContent = '';
  if (!file) return;
  try {
    const receipt = readFollowupReceipt(await file.text());
    if (followupReceipt.files[0] !== file) return;
    currentReceipt = receipt;
    followupClose.disabled = false;
    closeResult.textContent = `待核对内部回执 ${receipt.claimId ?? receipt.id}。`;
  } catch (error) {
    if (followupReceipt.files[0] === file) closeResult.textContent = error.message;
  }
});

followupClose.addEventListener('click', async () => {
  if (followupClose.disabled || !currentReceipt) return;
  const receipt = currentReceipt;
  followupClose.disabled = true;
  try {
    const entry = await closeFollowup(receipt);
    if (receipt === currentReceipt) {
      closeResult.textContent = `${entry.task.id} 原席已结案（${channelLabel(entry.closingChannel)}） · ${formatPosition(entry.receipt.position)} · 回执实办完成 ${entry.receipt.completedAt} · 结案于 ${entry.closedAt}`;
      await runSwitchQuery(receipt.originalReviewId);
    }
  } catch (error) {
    if (receipt !== currentReceipt) return;
    closeResult.textContent = error.message;
    followupClose.disabled = false;
    if (receipt.originalReviewId) await runSwitchQuery(receipt.originalReviewId);
  }
});

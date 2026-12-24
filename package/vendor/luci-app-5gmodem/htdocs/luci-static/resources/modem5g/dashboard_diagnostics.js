'use strict';
'require baseclass';

const KEY = 'lg6851f.dashboard.diagnostics.v1';
const LIMIT = 80;
const HEALTH = {
 radio_off: '射频关闭', radio_switching: '正在切换蜂窝网络', not_registered: '模组未注册',
 no_response: '当前没有有效的模组应答', registration_unavailable: '注册状态未返回',
 stale_signal: '信号样本已过期', signal_unavailable: '模组应答未含有效信号'
};
const MEASUREMENT = {
 not_sampled: '暂无同一无线会话的小区样本', scope_changed: '小区缓存属于上一无线会话',
 expired: '小区样本已过期', empty: '小区采样未提供可用记录',
 retained: '当前只能保留上次小区样本', rat_mismatch: '小区样本与当前制式不符'
};

const number = value => Number.isFinite(value) ? value : null;
const flag = value => value === true || value === 1 ? true : value === false || value === 0 ? false : null;
const pick = (value, allowed) => allowed.includes(value) ? value : null;
const seconds = ms => Math.max(0, Math.round(ms / 1000));
const absent = value => !value?.trim() || /^(?:--|未获取)$/.test(value.trim());
const pair = row => ({ dl: number(row?.dl_mcs), ul: number(row?.ul_mcs) });
const firmwareRevision = value => typeof value === 'string' ? value.match(/\br\d+-[a-f0-9]{7,16}\b/i)?.[0] ?? null : null;
const atQuery = query => query ? { rat: pick(query.rat, ['nr', 'lte']), code: number(query.stat),
 replied: flag(query.responded) } : null;

function requestFailure(error) {
 const message = typeof error?.message === 'string' ? error.message : '';
 if (message === 'XHR request timed out') return { kind: 'timeout' };
 if (message === 'XHR request aborted by browser') return { kind: 'browser_aborted' };
 if (error?.name === 'SessionError') return { kind: 'session_expired' };
 if (error?.name === 'RPCError') {
  const code = / failed with (HTTP error|ubus code|error) (-?\d{1,5}):/.exec(message);
  if (code) return { kind: { 'HTTP error': 'http', 'ubus code': 'ubus', error: 'jsonrpc' }[code[1]], code: +code[2] };
  return { kind: 'rpc' };
 }
 return { kind: 'unknown' };
}

function cellId(row) {
 return row ? { rat: pick(row.rat, ['nr', 'lte']),
  band: typeof row.band === 'string' && /^\d{1,4}$/.test(row.band) ? Number(row.band) : number(row.band),
  pci: number(row.pci), arfcn: number(row.arfcn ?? row.earfcn) } : null;
}

function rateMbps(value) {
 if (Number.isFinite(value)) return value;
 const match = typeof value === 'string' && value.match(/^(\d+(?:\.\d+)?)\s*(?:Mbps)?$/);
 return match ? number(+match[1]) : null;
}

function readSummary(cell) {
 const health = cell?.health, ca = cell?.ca, measurement = cell?.measurement;
 const registration = cell?.registration_readings;
 return {
  registered: flag(health?.registered), alive: flag(health?.alive), signal_valid: flag(health?.signal_valid),
  health_reason: pick(health?.reason ?? cell?.error, Object.keys(HEALTH)),
  signal_source: pick(health?.source, ['at-cache', 'vendor-status', 'serving-cell', 'retained-at-display']),
  signal_age_s: number(health?.age), response_age_s: number(health?.response_age),
  retained: flag(health?.retained),
  rsrp: number(cell?.sig?.rsrp), rsrq: number(cell?.sig?.rsrq), sinr: number(cell?.sig?.sinr),
  act: number(cell?.operator?.act ?? cell?.reg?.act), registration: number(cell?.reg?.stat), cfun: number(cell?.cfun),
  registration_readings: { selected: pick(registration?.selected, ['at', 'vendor']),
   at: { code: number(registration?.at_stat), rat: pick(registration?.at_rat, ['nr', 'lte']),
    age_s: number(registration?.at_age), primary: atQuery(registration?.at_queries?.primary),
    alternate: atQuery(registration?.at_queries?.alternate) },
   vendor: { code: number(registration?.vendor_stat), age_s: number(registration?.vendor_age) } },
  nr: cellId(cell?.nr && { ...cell.nr, rat: 'nr' }),
  lte: cellId(cell?.lte && { ...cell.lte, rat: 'lte' }),
  measurement: { state: pick(measurement?.state, [...Object.keys(MEASUREMENT), 'available']),
   age_s: number(measurement?.age), attempt_age_s: number(measurement?.attempt_age) },
  ca: { valid: flag(ca?.valid), age_s: number(ca?.age), count: number(ca?.count), total_mhz: number(ca?.dl_total_mhz),
   reason: pick(ca?.reason, ['pending', 'offline', 'stale', 'serving_changed']),
   read_state: pick(ca?.read?.state, ['reading', 'ok', 'busy', 'error', 'offline']),
   read_code: number(ca?.read?.code) ?? pick(ca?.read?.code, ['batch_deadline', 'invalid_response']) }
 };
}

function readDisplayed(root) {
 const value = id => root.querySelector('#mud-' + id)?.textContent;
 const chips = root.querySelectorAll('#mud-metric-chips .mud-tag');
 const rows = Array.from(root.querySelectorAll('#mud-radio-metrics .mud-r'));
 const metric = label => rows
  .find(row => row.querySelector('.mud-k')?.textContent === label)?.querySelector('.mud-v')?.textContent;
 const directions = text => {
  const [dl, ul] = text?.split('/') ?? [];
  return [absent(dl) && 'dl', absent(ul) && 'ul'].filter(Boolean);
 };
 return {
  rsrp: absent(value('rsrp')),
  rsrq: absent(chips[1]?.textContent?.replace(/^RSRQ\s*/, '')),
  sinr: absent(chips[2]?.textContent?.replace(/^SINR\s*/, '')),
  current_cells: !Array.from(root.querySelectorAll('#fhd-neigh tr td:first-child'))
   .some(td => /^(?:NR n|LTE B)\d+/.test(td.textContent)),
  nr_modulation: directions(metric('NR PCC 调制方式 下/上')),
  nr_mcs: directions(metric('NR PCC MCS 下/上')),
  nr_bler: directions(value('bler')),
  bandwidth: (value('bw') ?? '').split('/').some(absent), qci: absent(value('qci')),
  ambr: directions(value('ambr'))
 };
}

function missingFields(displayed, radio, report, inputs, rpc, nrExpected) {
 const missing = {};
 const snapshotIssue = rpc.snapshot?.state !== 'ok' ? '状态快照 RPC ' + (rpc.snapshot?.state ?? '尚未完成') : null;
 const radioIssue = HEALTH[radio.health_reason] ?? snapshotIssue;
 const inactiveRadio = radio.registered === false || radio.cfun === 0 ? radioIssue : null;
 const reportIssue = rpc.details?.state !== 'ok' && rpc.details ? '无线参数 RPC ' + rpc.details.state : null;
 const detailsIssue = reportIssue ?? (!report.present ? '无线参数缓存尚未生成' :
  report.same_radio === false ? '无线参数缓存属于另一无线会话' : report.stale ? '无线参数缓存已过期' : null);
 const add = (name, gaps, reason) => {
  if (Array.isArray(gaps) ? gaps.length : gaps)
   missing[name] = { reason, ...(Array.isArray(gaps) ? { directions: gaps } : {}) };
 };
 for (const key of ['rsrp', 'rsrq', 'sinr'])
  add(key, displayed[key], inputs.signal[key] != null ? '显示层缺值，信号输入已有数值' : radioIssue ?? '状态快照未提供该信号读数');
 add('current_cells', displayed.current_cells, inputs.current_cells.some(row => row?.band != null) ? '显示层未列出快照提供的当前小区' :
  inactiveRadio ?? MEASUREMENT[radio.measurement.state] ?? radioIssue ?? '当前快照没有可显示的小区');
 if (nrExpected) {
  add('nr_mcs', displayed.nr_mcs, displayed.nr_mcs.some(k => inputs.mcs[k] != null) ? 'MCS 输入已有数值，检查 PCC 行的显示' :
   radioIssue ?? detailsIssue ?? '当前 NR 服务小区没有匹配的 MCS');
  add('nr_modulation', displayed.nr_modulation, displayed.nr_modulation.some(k => inputs.mcs[k] != null) ? '检查 MCS 到调制方式的换算或 PCC 行的显示' :
   radioIssue ?? detailsIssue ?? '缺少用于推算调制方式的 NR MCS');
  add('nr_bler', displayed.nr_bler, radioIssue ?? reportIssue ?? (!report.same_radio ? detailsIssue ?? '缺少匹配的无线会话' :
   report.bler_age_s != null && (report.bler_age_s < 0 || report.bler_age_s > 180) ? 'NR BLER 样本已过期' :
    report.bler ? '模组已回报 BLER，检查注册条件和显示' : 'NR 回调尚未提供完整 BLER'));
 }
 add('bandwidth', displayed.bandwidth, inputs.bandwidth_mhz != null ? '显示层缺值，频宽输入已有数值' :
  radioIssue ?? detailsIssue ?? '载波或服务小区未提供可确认的频宽');
 add('qci', displayed.qci, inputs.qci != null ? '显示层缺值，QoS 输入已有数值' :
  radioIssue ?? '当前数据承载未提供 QCI / 5QI');
 add('ambr', displayed.ambr, displayed.ambr.some(k => inputs.ambr_mbps[k] != null) ? '显示层缺值，AMBR 输入已有数值' :
  radioIssue ?? detailsIssue ?? '当前数据承载和无线参数快照未给出 AMBR');
 return missing;
}

function Capture(root) {
 this.root = root;
 this.rpc = {};
 this.events = [];
 this.dropped = 0;
 this.enabled = false;
 this.outage = null;
 this.pausedAfterCapture = false;
 this.savedInTab = true;
 this.lastSample = null;
 try {
  const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
  if (saved?.schema === 1 && Array.isArray(saved.events)) {
   this.events = saved.events.slice(-LIMIT);
   this.dropped = saved.dropped || 0;
   this.enabled = saved.enabled === true;
   this.pausedAfterCapture = !this.enabled && saved.paused_after_capture === true;
   if (this.enabled && saved.waiting_for_recovery === true) {
    this.outage = this.events.findLast(event => event.type === 'missing') ?? null;
    if (this.outage) this.lastSample = this.events.at(-1)?.sample ?? null;
   }
  }
 } catch (error) { /* Storage can be disabled by the browser. */ }
 this.toggle = root.querySelector('#mud-log-toggle');
 this.download = root.querySelector('#mud-log-download');
 this.status = root.querySelector('#mud-log-status');
 this.download.onclick = () => this.saveFile();
 this.updateControls();
}

Capture.prototype.updateControls = function() {
 this.toggle.textContent = this.enabled ? '停止自动抓取' : '开启自动抓取';
 this.toggle.setAttribute('aria-pressed', String(this.enabled));
 this.download.disabled = this.events.length === 0;
 if (this.enabled) this.status.textContent = this.outage ? '已检测到缺值 · 继续抓取直到数值恢复' : '抓取中 · 等待出现缺值';
 else if (this.pausedAfterCapture) {
  const recovered = this.events.at(-1)?.type === 'recovered';
  this.status.textContent = !this.savedInTab ? '已自动暂停 · 请先下载日志' :
   recovered ? '数值已恢复 · 日志已保存 · 已自动暂停' : '已保存缺值日志 · 已自动暂停';
 }
 else this.status.textContent = this.events.length ? `已停止 · 保留 ${this.events.length} 条` : '未开启';
};

Capture.prototype.persist = function() {
 try {
  sessionStorage.setItem(KEY, JSON.stringify({ schema: 1, enabled: this.enabled, events: this.events,
   dropped: this.dropped, paused_after_capture: this.pausedAfterCapture, waiting_for_recovery: this.outage != null }));
  this.savedInTab = true;
 } catch (error) { this.savedInTab = false; /* Keep the in-memory log available to download. */ }
};

Capture.prototype.toggleCapture = function() {
 this.enabled = !this.enabled;
 this.outage = null;
 this.pausedAfterCapture = false;
 this.lastSample = null;
 this.persist();
 this.updateControls();
};

Capture.prototype.request = function(name, state, error) {
 const at = Date.now();
 this.rpc[name] = { state, at, lastOk: state === 'ok' ? at : this.rpc[name]?.lastOk,
  error: state === 'request_failed' ? requestFailure(error) : null };
};

Capture.prototype.observe = function({ trigger, rawCell, cell, report, request, display, current, pcc, bler, wan, firmware, refreshing }) {
 // A warm render may show placeholders before the first live snapshot returns.
 if (!this.enabled || document.hidden || !this.rpc.snapshot) return;
 const now = Date.now(), before = this.lastSample;
 const radio = readSummary(rawCell), shown = readSummary(cell);
 const mode = shown.act === 7 ? 'lte' : shown.nr?.band || [11, 13, 18, 19].includes(shown.act) ? 'nr' : before?.mode ?? null;
 const same = report?.radio_epoch && cell?.radio_epoch ? report.radio_epoch === cell.radio_epoch : null;
 const rawBler = report?.parsed?.bler?.nr;
 const jobAt = number(request?.updated);
 const details = {
  present: !!report, same_radio: same, age_s: number(report?.age), stale: flag(report?.stale),
  bler_age_s: number(report?.bler_age), bler: rawBler ? { dl: number(rawBler.dl_raw), ul: number(rawBler.ul_raw) } : null,
  collector: pick(request?.status, ['reading', 'no_bler', 'complete', 'error']),
  collector_age_s: jobAt == null ? null : number(Math.round(now / 1000 - jobAt))
 };
 const carriers = same && Array.isArray(report?.parsed?.carriers) ? report.parsed.carriers : [];
 const primary = carriers.find(row => row.type === 'NR PCC') ?? carriers[0];
 const servingRat = cell?.nr?.serving ? 'nr' : cell?.lte?.serving ? 'lte' : null;
 const measuredWidth = (servingRat ? primary?.rat === servingRat : !cell) ? primary?.dl_bandwidth_mhz : null;
 const ambr = same ? report?.parsed?.ambr?.network : null;
 const qos = cell?.qos;
 const inputs = {
  signal: { rsrp: shown.rsrp, rsrq: shown.rsrq, sinr: shown.sinr },
  current_cells: current.slice(0, 4).map(cellId), current_cell_count: current.length,
  mcs: pair({ dl_mcs: pcc?.dl_mcs ?? cell?.nr?.dl_mcs, ul_mcs: pcc?.ul_mcs ?? cell?.nr?.ul_mcs }),
  pcc_modulation_codes: { dl: number(pcc?.dl_modulation_code), ul: number(pcc?.ul_modulation_code) },
  pcc_retained_age_s: number(pcc?.retained_age), nr_bler_prefill_age_s: number(bler?.age),
  bandwidth_mhz: number(cell?.ca?.dl_total_mhz ?? cell?.nr?.bw_mhz ?? measuredWidth),
  qci: number(qos?.qci), qci_kind: pick(qos?.kind, ['QCI', '5QI']), cid: number(qos?.cid),
  ambr_mbps: { dl: rateMbps(qos?.dl ?? (number(ambr?.dl?.bps) ?? NaN) / 1e6),
   ul: rateMbps(qos?.ul ?? (number(ambr?.ul?.bps) ?? NaN) / 1e6) }
 };
 const rpc = Object.fromEntries(Object.entries(this.rpc).map(([name, call]) => [name, {
  state: call.state, age_s: seconds(now - call.at), last_ok_age_s: call.lastOk == null ? null : seconds(now - call.lastOk),
  error: call.error
 }]));
 const displayed = readDisplayed(this.root);
 const missing = missingFields(displayed, radio, details, inputs, rpc, mode === 'nr');
 const snapshot = {
  at: new Date(now).toISOString(), trigger, mode, firmware: firmwareRevision(firmware), wan_up: flag(wan?.up),
  refreshing: flag(refreshing), rpc, radio, details, inputs, missing,
  display_cache: { prefilled: flag(cell?.display_only), cleared_radio: flag(display?.clear?.signal),
   cleared_cells: flag(display?.clear?.cell), held_signal: flag(display?.holdSignal),
   registration_pending: flag(cell?.registration_pending),
   clear_reason: pick(display?.radioClearReason, ['radio_off', 'not_registered', 'radio_switching',
    'radio_epoch_changed', 'radio_rat_changed', 'display_cache_expired', 'sim_changed']),
   pending: ['rsrp','metric-chips','neigh','radio-metrics','bler','bw','qci','ambr'].filter(id => display?.pending?.[id]) }
 };
 this.lastSample = snapshot;
 const hasMissing = Object.keys(missing).length > 0;
 if (!this.outage && !hasMissing) return;
 // A cache-only render must not finish the capture after an RPC interruption.
 const recovered = !hasMissing && rpc.snapshot.state === 'ok' && radio.signal_valid === true &&
  !cell?.display_only && !cell?.registration_pending;
 if (!this.outage) {
  this.outage = { type: 'missing', before, sample: snapshot };
  this.events.push(this.outage);
 } else {
  this.events.push({ type: recovered ? 'recovered' : 'pending', sample: snapshot });
 }
 if (this.events.length > LIMIT) {
  // Keep the first failure along with the newest samples of this outage.
  this.events.splice(this.events[0] === this.outage ? 1 : 0, 1);
  this.dropped++;
 }
 if (recovered) {
  this.outage = null;
  this.enabled = false;
  this.pausedAfterCapture = true;
 }
 this.persist();
 this.updateControls();
};

Capture.prototype.saveFile = function() {
 if (!this.events.length) return;
 const exportedAt = new Date().toISOString();
 const blob = new Blob([JSON.stringify({ schema: 1, exported_at: exportedAt, dropped: this.dropped,
  events: this.events }, null, 2) + '\n'], { type: 'application/json' });
 const url = URL.createObjectURL(blob);
 const link = document.createElement('a');
 link.href = url;
 link.download = 'LG6851F-状态看板-' + exportedAt.replace(/[:.]/g, '-') + '.json';
 document.body.append(link);
 link.click();
 link.remove();
 setTimeout(() => URL.revokeObjectURL(url), 1000);
};

return baseclass.extend({ create: root => new Capture(root) });

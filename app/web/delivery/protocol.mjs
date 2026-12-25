// This small, dependency-free module also ships inside each standalone review.
// The recipient never receives the private notebook or the code that reads it.
export function createProtocol() {
  const MAX_FILES = 40, MAX_BYTES = 256 * 1024 * 1024, MAX_CHECKS = 16;
  const MAX_INLINE_BYTES = 8 * 1024 * 1024;
  const media = {
    csv:'text/csv', tsv:'text/tab-separated-values', md:'text/plain', txt:'text/plain', json:'text/plain',
    png:'image/png', webp:'image/webp', jpg:'image/jpeg', jpeg:'image/jpeg', pdf:'application/pdf',
  };
  function inlineType(name) {
    const ext = name.includes('.') ? name.split('.').at(-1).toLowerCase() : '';
    return Object.hasOwn(media,ext) ? media[ext] : '';
  }
  function inlineEligible(files) {
    return files.length > 0 && files.every(file => inlineType(file.name)) &&
      files.reduce((total,file) => total+file.bytes,0) <= MAX_INLINE_BYTES;
  }
  const decisions = {open: '待确认', pass: '通过', revise: '需修改'};
  const labels = {missing: '待核对', match: '一致', changed: '内容不同'};
  const controls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u;
  const hex = /^[0-9a-f]{64}$/;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const require = (test, message) => { if (!test) throw new Error(message); };

  function fields(item, names, message = '格式不符，请使用彩宝导出的原文件。') {
    require(item && typeof item === 'object' && !Array.isArray(item)
      && Object.keys(item).length === names.length && names.every(key => Object.hasOwn(item, key)), message);
  }
  function string(value, limit, label, required = false) {
    require(typeof value === 'string' && value.length <= limit && !controls.test(value) && !/\p{Surrogate}/u.test(value)
      && (!required || value.trim()), `请检查${label}（最多 ${limit} 字）。`);
  }
  function timestamp(value) {
    require(typeof value === 'string' && Number.isFinite(Date.parse(value))
      && new Date(value).toISOString() === value, '时间记录无效。');
  }
  function validId(value) {
    require(typeof value === 'string' && uuid.test(value), '版本或反馈编号无效。');
  }
  function nameKey(name) {
    return name.normalize('NFKC').toLowerCase();
  }
  function fileName(value) {
    string(value, 200, '文件名', true);
    const normalized = nameKey(value);
    require(value === value.normalize('NFC') && !/[\\/:*?"<>|\r\n\t]/u.test(normalized)
      && !/^[. ]|[. ]$|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(normalized)
      && new TextEncoder().encode(value).length <= 245, '文件名无法安全打包，请改用简短、可见的普通文件名。');
    return value;
  }
  function validateFiles(files, required) {
    require(Array.isArray(files) && files.length <= MAX_FILES && (!required || files.length),
      `请添加 1 至 ${MAX_FILES} 个交付文件。`);
    const seen = new Set();
    for (const file of files) {
      fields(file, ['name', 'bytes', 'digest']);
      const name = fileName(file.name), key = nameKey(name);
      require(!seen.has(key), '文件名重复，请重命名后再添加。');
      seen.add(key);
      require(Number.isSafeInteger(file.bytes) && file.bytes >= 0 && file.bytes <= MAX_BYTES
        && typeof file.digest === 'string' && hex.test(file.digest), '文件大小或内容指纹无效。');
    }
  }
  function validateDetails(item, ready) {
    string(item.project, 100, '项目名称', ready);
    string(item.sender, 60, '交付方');
    string(item.recipient, 60, '接收方');
    string(item.summary, 1600, '交付说明');
    require(Array.isArray(item.checks) && item.checks.length <= MAX_CHECKS
      && (!ready || item.checks.length), `请填写 1 至 ${MAX_CHECKS} 条验收要求。`);
    for (const check of item.checks) string(check, 280, '验收要求', ready);
    if (ready) require(new Set(item.checks.map(v => v.trim())).size === item.checks.length,
      '有重复的验收要求，请合并后再导出。');
    validateFiles(item.files, ready);
  }
  function validateManifest(item) {
    fields(item, ['format', 'id', 'version', 'issuedAt', 'project', 'sender', 'recipient', 'summary', 'checks', 'files']);
    require(item.format === 'caibao.manifest.v1' && Number.isSafeInteger(item.version)
      && item.version > 0 && item.version <= 100, '不支持的清单版本。');
    timestamp(item.issuedAt);
    validId(item.id);
    validateDetails(item, true);
  }
  // Use a canonical field order, independent of JSON whitespace or key order.
  function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value !== null && typeof value === 'object') {
      return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
    }
    return JSON.stringify(value);
  }
  async function sha256(bytes) {
    require(globalThis.crypto?.subtle, '当前浏览器无法本地核对文件。请在新版浏览器中直接打开文件，或通过 localhost / HTTPS 访问。');
    const result = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(result), n => n.toString(16).padStart(2, '0')).join('');
  }
  async function fingerprint(manifest) {
    validateManifest(manifest);
    return sha256(new TextEncoder().encode(canonical(manifest)));
  }
  async function checkEnvelope(envelope) {
    fields(envelope, ['manifest', 'digest']);
    require(await fingerprint(envelope.manifest) === envelope.digest,
      '清单与版本指纹不一致，请重新获取原始验收单。');
  }
  async function describe(file, beforeRead) {
    const name = fileName(file.name.normalize('NFC'));
    require(file.size <= MAX_BYTES, '单份文件上限为 256 MB，请拆分文件后再试。');
    if (beforeRead) await beforeRead(file);
    const bytes = await file.arrayBuffer();
    require(bytes.byteLength === file.size, '文件读取不完整，请重新选择。');
    return {name, bytes: file.size, digest: await sha256(bytes)};
  }
  function fileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    return bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KB' : (bytes / 1048576).toFixed(1) + ' MB';
  }
  // Each selection is a complete new check. A previous successful selection
  // cannot turn an incomplete or unreadable replacement into a match.
  async function compare(files, selection) {
    const picked = Array.from(selection);
    const names = new Map();
    for (const file of picked) {
      const name = file.name.normalize('NFC');
      require(!names.has(name), '选中了同名文件，请只选择同一版本的原件。');
      names.set(name, file);
    }
    const results = [];
    for (const item of files) {
      const file = names.get(item.name);
      if (!file) results.push('missing');
      else {
        results.push(file.size === item.bytes && (await describe(file)).digest === item.digest ? 'match' : 'changed');
        names.delete(item.name);
      }
    }
    return {results, extra: names.size};
  }
  function validateFeedback(reply, envelope) {
    fields(reply, ['format', 'id', 'manifestDigest', 'reviewer', 'at', 'files', 'results', 'comment'],
      '请选择从验收单导出的反馈 JSON。');
    require(reply.format === 'caibao.feedback.v1' && reply.manifestDigest === envelope.digest,
      '反馈与这份清单不匹配，请核对项目及交付版本。');
    validId(reply.id);
    timestamp(reply.at);
    string(reply.reviewer, 60, '反馈人', true);
    string(reply.comment, 1600, '整体反馈');
    require(Array.isArray(reply.files) && reply.files.length === envelope.manifest.files.length
      && reply.files.every(v => typeof v === 'string' && Object.hasOwn(labels, v)), '文件核对记录不完整。');
    require(Array.isArray(reply.results) && reply.results.length === envelope.manifest.checks.length,
      '反馈与验收项数量不符。');
    for (const item of reply.results) {
      fields(item, ['decision', 'note']);
      require(typeof item.decision === 'string' && Object.hasOwn(decisions, item.decision), '验收状态无效。');
      string(item.note, 600, '修改意见', item.decision === 'revise');
      if (item.decision === 'pass') require(reply.files.every(v => v === 'match'),
        '全部文件核对一致后才能标记通过。未核对时可提交修改意见。');
    }
    require(reply.comment.trim() || reply.results.some(v => v.note.trim() || v.decision !== 'open'),
      '请先填写反馈或标记验收结果。');
  }
  function verdict(reply) {
    if (reply.results.some(v => v.decision === 'revise')) return 'revise';
    if (reply.files.every(v => v === 'match') && reply.results.every(v => v.decision === 'pass')) return 'pass';
    return 'open';
  }
  return {
    MAX_FILES, MAX_BYTES, MAX_CHECKS, MAX_INLINE_BYTES, inlineType, inlineEligible, decisions, labels,
    require, fields, string, fileName, nameKey, fileSize, describe, compare, sha256,
    validateDetails, fingerprint, checkEnvelope, validateFeedback, verdict,
  };
}

export const protocol = createProtocol();

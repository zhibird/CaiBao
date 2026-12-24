import {protocol as p} from './protocol.mjs';

export const scopes = {included:'原范围内', extra:'追加报价', ask:'待澄清'};
export const responses = {waiting:'待确认', agreed:'同意', deferred:'暂不做'};
export const MAX_ITEMS = 20;
const MAX_FEN = 999999999;

// Convert decimal input without doing any floating-point money arithmetic.
export function parseFee(raw) {
  const match = /^([0-9]{1,7})(?:\.([0-9]{1,2}))?$/.exec(raw.normalize('NFKC').trim());
  p.require(match, '请填写追加金额，最多 7 位整数、2 位小数。');
  const fen = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2,'0'));
  p.require(fen > 0 && fen <= MAX_FEN, '追加报价须大于 0，免费调整可选「原范围内」。');
  return fen;
}
export const yuan = fen => Math.floor(fen / 100) + '.' + String(fen % 100).padStart(2,'0');
export const totalFee = changes => changes.items.reduce((sum, item) => sum + item.fen, 0);

export function suggestChanges(reply) {
  const items = reply.results.filter(r => r.decision === 'revise')
    .map(r => ({description:r.note.trim(), scope:'ask', fen:0}));
  if (!items.length) items.push({description:'',scope:'ask',fen:0});
  return {replyId:reply.id, items, timing:''};
}

export function validateChanges(changes) {
  const fields = ['replyId','items','timing'];
  if (changes && Object.hasOwn(changes, 'response')) fields.push('response');
  p.fields(changes, fields, '变更单格式不正确。');
  p.require(typeof changes.replyId === 'string' && Array.isArray(changes.items)
    && changes.items.length && changes.items.length <= MAX_ITEMS, '请保留 1 至 20 个变更项。');
  p.string(changes.timing, 480, '排期说明');
  for (const item of changes.items) {
    p.fields(item, ['description','scope','fen']);
    p.string(item.description, 600, '变更内容', true);
    p.require(typeof item.scope === 'string' && Object.hasOwn(scopes,item.scope), '请选择处理方式。');
    p.require(Number.isSafeInteger(item.fen) && (item.scope === 'extra'
      ? item.fen > 0 && item.fen <= MAX_FEN : item.fen === 0), '请检查变更项金额。');
  }
  if (fields.includes('response')) {
    const record = changes.response;
    p.fields(record, ['docId','source','decisions'], '客户回复记录格式不正确。');
    p.string(record.source, 600, '回复依据', true);
    p.require(typeof record.docId === 'string' && /^[0-9a-f]{64}$/.test(record.docId), '变更单编号有误。');
    p.require(Array.isArray(record.decisions) && record.decisions.length === changes.items.length,
      '回复与变更项数量不符。');
    record.decisions.forEach((value,i) => {
      p.require(typeof value === 'string' && Object.hasOwn(responses,value), '变更回复无效。');
      p.require(value !== 'agreed' || changes.items[i].scope !== 'ask', '待澄清项须先确定范围，才能登记同意。');
    });
  }
}

export function validateChangeHistory(book) {
  if (!Object.hasOwn(book,'changes')) return;
  const replies = new Set(book.releases.flatMap(row => row.feedback.map(r => r.id)));
  p.require(Array.isArray(book.changes) && book.changes.length <= replies.size, '变更单与反馈数量不符。');
  for (const changes of book.changes) {
    validateChanges(changes);
    p.require(replies.delete(changes.replyId), '变更单缺少对应反馈或重复关联。');
  }
}

export function withChanges(book, changes) {
  const result = {...book, changes:[...(book.changes || []).filter(c => c.replyId !== changes.replyId), changes]};
  validateChangeHistory(result);
  return result;
}

export function responseSummary(changes) {
  const record = changes.response;
  if (!record) return '追加报价 ¥' + yuan(totalFee(changes)) + ' · 待确认';
  const agreed = changes.items.filter((_,i) => record.decisions[i] === 'agreed');
  const fen = agreed.reduce((sum,item) => sum + item.fen,0);
  return `同意 ${agreed.length}/${changes.items.length} 项 · 确认加项 ¥${yuan(fen)}`;
}

export function scopeInstructions(book, row) {
  const records = book.changes?.filter(c => row?.feedback.some(r => r.id === c.replyId)) || [];
  if (!records.length) return '';
  const lines = ['这版反馈已整理变更单。先核实确认范围，仅将已同意的变更列入计划。待确认或暂不做的项目不要执行。'];
  for (const record of records) {
    if (!record.response) {
      lines.push('有一份变更单尚未登记回复，先向我确认。');
      continue;
    }
    lines.push('变更单 ' + record.response.docId.slice(0,10) + '（交付人手动登记）');
    record.items.forEach((item,i) => {
      lines.push(`- [${responses[record.response.decisions[i]]}] ${item.description}`);
    });
  }
  return lines.join('\n');
}

// Only the reviewed descriptions and public project identifiers cross this
// boundary. Exclude the reviewer's identity, comments, private context and files.
export async function changeDocument(row, changes) {
  validateChanges(changes);
  p.require(row.feedback.some(r => r.id === changes.replyId), '变更单对应其他版本。');
  const {manifest, digest} = row.envelope;
  const items = changes.items.map(({description,scope,fen}) => ({description:description.trim(),scope,fen}));
  const fee = totalFee(changes), timing = changes.timing.trim();
  const id = await p.sha256(new TextEncoder().encode(JSON.stringify([digest, changes.replyId, items, timing])));
  const hasOpen = items.some(item => item.scope === 'ask');
  const project = manifest.project;
  const parties = [manifest.sender, manifest.recipient].filter(Boolean).join(' → ');
  const version = 'V' + manifest.version + ' · 清单 ' + digest.slice(0,12) + ' · 变更单 ' + id.slice(0,10);
  const summary = '追加报价合计　¥' + yuan(fee) + (hasOpen ? '（待澄清项另议）' : '');
  const confirm = '请核对以上范围、费用及排期，回复变更单编号和同意的项目序号。' + (hasOpen ? '待澄清项请补充具体要求。' : '');
  const price = item => item.scope === 'extra' ? '¥' + yuan(item.fen) : item.scope === 'included' ? '不另收费' : '另议';
  const text = ['变更确认单 · ' + project, parties, version, '',
    ...items.map((item,i) => `${i+1}. [${scopes[item.scope]} · ${price(item)}] ${item.description}`),
    '', summary, timing ? '排期　' + timing : '排期待确认', '', confirm].join('\n');
  return {id, project, parties, version, items:items.map((item,i) => ({
    number:i+1, scope:scopes[item.scope], description:item.description, price:price(item),
  })), summary, timing, confirm, text};
}

function escape(text) {
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    .replaceAll('"','&quot;').replaceAll("'",'&#39;');
}

export function changePage(doc) {
  const rows = doc.items.map(item => `<li><div><b>${escape(item.scope)}</b>${escape(item.description)}</div><strong>${escape(item.price)}</strong></li>`);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>变更确认单 · ${escape(doc.project)}</title><style>
*{box-sizing:border-box}body{margin:0;background:#eff3ed;font:16px/1.75 system-ui,'Microsoft YaHei',sans-serif;color:#163d35}
main{max-width:760px;background:#fff;margin:4vh auto;border:1px solid #d5e3da;border-radius:18px;padding:clamp(20px,5vw,48px);overflow-wrap:anywhere}
header,li{display:flex;justify-content:space-between;align-items:baseline;gap:14px}header{font-weight:650;color:#1b6a58}
header span{font-weight:500;background:#f6efd9;color:#805817;font-size:13px;border-radius:6px;padding:3px 10px}
h1{margin:24px 0 2px;font-size:clamp(23px,5vw,32px);line-height:1.3}p{white-space:pre-wrap;margin:10px 0}
small,footer{font-size:13px;color:#62766d}ol{padding:0;counter-reset:line;border-top:1px solid #ccdcd1;margin:24px 0 18px}
li{counter-increment:line;border-bottom:1px solid #dbe5de;padding:16px 0;break-inside:avoid}
li div{white-space:pre-wrap}li b{display:block;font-size:13px;color:#347665}
li b:before{content:counter(line,decimal-leading-zero)'　';font-variant-numeric:tabular-nums}strong{white-space:nowrap}
aside{padding:18px;background:#ecf6ee;border-radius:12px;break-inside:avoid}aside p{margin-bottom:0}
footer{border-top:1px solid #dbe5de;margin-top:26px;padding-top:15px}
@media print{body,main{background:white}main{max-width:none;margin:0;border:0;padding:0}footer{break-inside:avoid}}
</style></head><body><main>
<header>变更确认单<span>待确认</span></header><h1>${escape(doc.project)}</h1>
<p>${escape(doc.parties)}</p><small>${escape(doc.version)}</small>
<ol>${rows.join('')}</ol><aside><b>${escape(doc.summary)}</b><p>${escape(doc.timing ? '排期　'+doc.timing : '排期待确认')}</p></aside>
<p>${escape(doc.confirm)}</p><footer>彩宝交付本 · 变更记录</footer></main></body></html>`;
}

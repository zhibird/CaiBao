import test from 'node:test';
import assert from 'node:assert/strict';
import {example} from '../app/web/delivery/example.mjs';
import {
  addFeedback, confirmedHandoff, handoffText, parseBook, sealDraft, serializeBook, startRevision,
} from '../app/web/delivery/book.mjs';
import {
  parseFee, yuan, totalFee, suggestChanges, withChanges, changeDocument, changePage, responseSummary,
} from '../app/web/delivery/changes.mjs';
import {reviewPage} from '../app/web/delivery/review.mjs';

async function scenario() {
  const {book: draft} = await example();
  const sealed = await sealDraft(draft);
  const reply = {
    format:'caibao.feedback.v1', id:crypto.randomUUID(), reviewer:'私有反馈人',
    manifestDigest:sealed.releases[0].envelope.digest, at:new Date().toISOString(),
    files:['match','match'], comment:'不要引用整段原话',
    results:[{decision:'pass',note:''},{decision:'revise',note:'加一列候补人数'}],
  };
  const {book} = addFeedback(sealed, reply);
  const changes = suggestChanges(reply);
  return {book, reply, changes};
}

test('quote sums use integer fen and reject ambiguous or excessive currency inputs', () => {
  assert.equal(parseFee('０．２０'), 20);
  assert.equal(yuan(parseFee('0.10') + parseFee('0.20')), '0.30');
  assert.equal(parseFee('9999999.99'),999999999);
  for (const invalid of ['-1','+1','0','0.0001','2.999','1e2','1,234.56','10000000','Infinity','NaN','']) {
    assert.throws(() => parseFee(invalid));
  }
});

test('public scope is tied to a reply and excludes private, unreviewed and unrelated data', async () => {
  const {book, reply, changes} = await scenario();
  assert.deepEqual(changes.items,[{description:'加一列候补人数',scope:'ask',fen:0}]);
  changes.items = [
    {description:'新增候补表',scope:'extra',fen:12805},
    {description:'改错别字',scope:'included',fen:0},
    {description:'</li><script>alert(1)</script>',scope:'ask',fen:0},
  ];
  changes.timing = '范围确认后三个工作日';
  const updated = withChanges(book, changes);
  assert.equal(book.changes, undefined);
  assert.equal(totalFee(changes),12805);
  assert.deepEqual(await parseBook(serializeBook(updated)),updated);
  const row = updated.releases[0];
  const doc = await changeDocument(row,changes);
  assert.match(doc.text,/追加报价合计.*128\.05/);
  assert.match(doc.text,/待澄清项另议/);
  assert.match(doc.text,/不另收费/);
  assert.equal(doc.id,(await changeDocument(row, structuredClone(changes))).id);
  const page = changePage(doc);
  assert.doesNotMatch(page, /示例内部笔记|加一列候补人数|私有反馈人|不要引用整段原话|报名明细\.csv|<script|https?:/i);
  assert.match(page,/&lt;script&gt;/);
  const amended = {...changes, timing:'另行沟通'};
  assert.notEqual(doc.id,(await changeDocument(row,amended)).id);
  assert.equal(withChanges(updated, amended).changes.length,1);
  const next = startRevision(updated);
  const text = handoffText(next,1);
  assert.match(text,/核实确认范围/);
  assert.doesNotMatch(text,/128\.05|新增候补表|工作日/);
  const v2 = await sealDraft(next);
  assert.doesNotMatch(await reviewPage(v2.releases[1].envelope),/128\.05|新增候补表|工作日/);
  await assert.rejects(changeDocument(v2.releases[1],changes),/其他版本/);
  assert.equal(updated.releases[0].feedback[0].id,reply.id);
});

test('unknown, duplicated, contradictory or malformed estimates are rejected on import', async () => {
  const {book,changes} = await scenario();
  const invalid = [
    {...changes, replyId:crypto.randomUUID()}, {...changes,items:[]}, {...changes,privateNotes:'x'},
    ...[{scope:'ask',fen:1}, {scope:'extra',fen:0}, {scope:'extra',fen:1.5},
        {scope:'extra',fen:1000000000}, {scope:'included',fen:99}, {scope:'constructor',fen:0}]
      .map(item=>({...changes,items:[{...item,description:'内容'}]})),
  ];
  for (const c of invalid) {
    await assert.rejects(parseBook(serializeBook({...book,changes:[c]})));
  }
  await assert.rejects(parseBook(serializeBook({...book,changes:[changes,changes]})));
});

test('only explicit decisions travel to the next model and they cannot survive a revised price', async () => {
  const {book,changes} = await scenario();
  changes.items = [
    {description:'按场次列出候补人数',scope:'extra',fen:8510},
    {description:'新增图表',scope:'extra',fen:15000},
    {description:'展示形式',scope:'ask',fen:0},
  ];
  const doc = await changeDocument(book.releases[0],changes);
  const record = {docId: doc.id, source:'内部依据：邮件原件', decisions:['agreed','deferred','waiting']};
  const logged = withChanges(book,{...changes,response:record});
  assert.equal(responseSummary(logged.changes[0]),'同意 1/3 项 · 确认加项 ¥85.10');
  const serialized = serializeBook(logged);
  const restored = await parseBook(serialized);
  const prompt = handoffText(restored,0);
  assert.match(prompt,/\[同意\] 按场次列出候补人数/);
  assert.match(prompt,/\[暂不做\] 新增图表/);
  assert.match(prompt,/\[待确认\] 展示形式/);
  assert.doesNotMatch(prompt,/85\.10|150\.00|邮件原件/);
  const minimal = confirmedHandoff(restored,0);
  assert.equal(minimal.count,1);
  assert.match(minimal.text,/按场次列出候补人数/);
  assert.doesNotMatch(minimal.text,/青屿|私有反馈人|示例内部笔记|csv|原话|新增图表|展示形式|85\.10|150\.00|邮件原件/);
  const draft = startRevision(restored);
  assert.match(confirmedHandoff(draft,1).text,/参考上一版 V1/);
  assert.equal(confirmedHandoff(await sealDraft(draft),1).text,'');
  assert.equal(confirmedHandoff(book,0).text,'');
  assert.deepEqual(await changeDocument(restored.releases[0], restored.changes[0]),doc);
  const price = structuredClone(restored);
  price.changes[0].items[0].fen++;
  await assert.rejects(parseBook(serializeBook(price)),/内容已改变/);
  const invalid = structuredClone(restored);
  invalid.changes[0].response.decisions[2] = 'agreed';
  await assert.rejects(parseBook(serializeBook(invalid)),/待澄清项/);
});

test('confirmed-only mode fails closed on long or unconfirmed scopes', async () => {
  const {book,changes} = await scenario();
  changes.items = Array.from({length:9},(_,i) => ({description:'修改 '+i+'a'.repeat(500),scope:'included',fen:0}));
  const doc = await changeDocument(book.releases[0],changes);
  changes.response = {docId:doc.id,source:'回函',decisions:changes.items.map(()=>'agreed')};
  const result = confirmedHandoff(withChanges(book,changes),0);
  assert.equal(result.text,'');
  assert.equal(result.count,9);
  assert.match(result.reason,/暂停接力/);
  changes.response.decisions.fill('deferred');
  assert.equal(confirmedHandoff(withChanges(book,changes),0).text,'');
});

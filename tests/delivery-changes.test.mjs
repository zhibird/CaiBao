import test from 'node:test';
import assert from 'node:assert/strict';
import {example} from '../app/web/delivery/example.mjs';
import {
  addFeedback, handoffText, parseBook, sealDraft, serializeBook, startRevision,
} from '../app/web/delivery/book.mjs';
import {
  parseFee, yuan, totalFee, suggestChanges, withChanges, changeDocument, changePage,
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

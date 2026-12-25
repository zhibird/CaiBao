import test from 'node:test';
import assert from 'node:assert/strict';
import {protocol as p} from '../app/web/delivery/protocol.mjs';
import {newBook,addFiles,sealDraft} from '../app/web/delivery/book.mjs';
import {packInline} from '../app/web/delivery/archive.mjs';
import {createInlineReview} from '../app/web/delivery/inline-review.mjs';
import {reviewPage} from '../app/web/delivery/review.mjs';

const reader = createInlineReview(p);
async function fixture(input = [new File(['一二三'], '中文.txt'),new File([''], '空白.txt')]) {
  const book = newBook();
  const {files,handles} = await addFiles([], input);
  Object.assign(book.draft,{project:'验收',checks:['检查结果'],files});
  book.privateNotes = 'private-fixture';
  return {envelope:(await sealDraft(book)).releases[0].envelope, handles, files};
}

test('an inline page carries exactly the verified original bytes, never an active document',async () => {
  const dangerous = '</script><img onerror="alert(1)" src="data:">,\r\n=1+2';
  const {envelope,handles,files} = await fixture([new File([dangerous],'报名.txt')]);
  const page = await reviewPage(envelope, handles);
  assert.doesNotMatch(page,/private-fixture|onerror="alert|<img onerror|fetch\(/);
  assert.match(page,/connect-src 'none'/);
  const payload = JSON.parse(/id="attachments">([^<]+)</.exec(page)[1]);
  const [entry] = await reader.unpack(files,payload);
  assert.equal(await entry.blob.text(),dangerous);
  assert.equal(entry.name,'报名.txt');
  assert.doesNotMatch(await reviewPage(envelope), /id="attachments"/);
});

test('missing, edited, oversized or reselected originals cannot pass silently', async () => {
  const {envelope,handles,files} = await fixture();
  const payload = await packInline(envelope,handles);
  assert.equal((await reader.unpack(files,payload))[1].blob.size,0);
  await assert.rejects(reader.unpack(files,payload.slice(1)),/不完整/);
  await assert.rejects(reader.unpack(files,['YWJj', '']),/大小不符/);
  await assert.rejects(reader.unpack(files,[btoa('abcdefghi'), '']),/内容与清单/);
  await assert.rejects(reader.unpack(files,[null,'']),/大小不符/);
  handles.set('中文.txt',new File(['一二四'],'中文.txt'));
  await assert.rejects(packInline(envelope,handles),/内容已变更/);
  handles.set('中文.txt',new File(['一二三'],'拷贝.txt'));
  await assert.rejects(packInline(envelope,handles),/重新选择/);
  assert.ok(p.inlineEligible([{name:'交付.PDF',bytes:p.MAX_INLINE_BYTES}]));
  assert.ok(!p.inlineEligible([{name:'交付.PDF',bytes:p.MAX_INLINE_BYTES}, files[0]]));
  for (const name of ['foo.html','doc.svg','constructor','photo.jpg.js','article.zip','bad.cmd','hello.exe']) {
    assert.ok(!p.inlineEligible([{name,bytes:1}]));
    const unsafe = await fixture([new File(['abc'],name)]);
    await assert.rejects(reviewPage(unsafe.envelope,unsafe.handles), /8 MB/);
  }
});

test('the table preview is bounded and preserves quoted delimiters and multiline cells', () => {
  const data = '名称,意见,数字\r\n"第一,项","加""引号""\r\n换行",=1+2\r\n第二项,,\r\n';
  assert.deepEqual(reader.tableRows(data,','),[
    ['名称','意见','数字'], ['第一,项','加"引号"\r\n换行','=1+2'], ['第二项','',''],
  ]);
  assert.deepEqual(reader.tableRows('a\tb\n1\t2','\t'),[['a','b'],['1','2']]);
  assert.equal(reader.tableRows('not,"complete',','),null);
  assert.equal(reader.tableRows('a,'.repeat(25),','),null);
  assert.equal(reader.tableRows('a,b\n'.repeat(5000),',').length,81);
});

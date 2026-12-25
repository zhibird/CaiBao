import test from 'node:test';
import assert from 'node:assert/strict';
import {protocol as p} from '../app/web/delivery/protocol.mjs';
import {
  newBook, addFiles, sealDraft, startRevision, diffFiles, addFeedback, parseBook,
  serializeBook, briefText, handoffText,
} from '../app/web/delivery/book.mjs';
import {reviewPage} from '../app/web/delivery/review.mjs';
import {deliveryZip} from '../app/web/delivery/archive.mjs';

const file = (content = 'abc', name = '初稿.txt') => new File([content], name);
async function fixture() {
  const book = newBook();
  const {files, handles} = await addFiles([], [file()]);
  Object.assign(book.draft, {project: '产品手册', sender: '橙子', checks: ['能打开', '文字无误'], files});
  book.privateNotes = 'private-context';
  book.next = 'private-step';
  const sealed = await sealDraft(book);
  const {envelope} = sealed.releases[0];
  const reply = {
    format: 'caibao.feedback.v1', id: crypto.randomUUID(), manifestDigest: envelope.digest,
    reviewer: '小栗', at: new Date().toISOString(), files: ['match'],
    results: [{decision: 'pass', note: ''}, {decision: 'revise', note: '更正页码'}], comment: 'private-note',
  };
  return {book, handles, sealed, envelope, reply};
}

test('hashes the bytes not the filename, and verifies exact names, sizes and contents', async () => {
  const items = (await addFiles([], [file(), file('', '空白.txt')])).files;
  assert.equal(items[0].digest, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.deepEqual(await p.compare(items, [file(), file('', '空白.txt'), file('x', 'extra')]),
    {results: ['match', 'match'], extra: 1});
  assert.deepEqual((await p.compare(items, [file('xyz')])).results, ['changed', 'missing']);
  await assert.rejects(p.compare(items, [file(), file()]), /同名/);
});

test('rejects invalid paths, alternate separators, Windows aliases and hidden files', async () => {
  assert.throws(() => p.fileName('invalid\ud800.txt'), /文件名/);
  for (const name of ['../a', '..\\a', 'd:/a.txt', '.env', 'NUL.txt', 'con', 'a\u202eb', 'x／b', 'a.', 'x\nx']) {
    await assert.rejects(addFiles([], [file('x', name)]), /文件名/);
  }
  await assert.rejects(addFiles([], [file('a', 'A'), file('b', 'a')]), /同名/);
  await assert.rejects(addFiles([], [{name: 'big', size: p.MAX_BYTES + 1}]), /256 MB/);
  await assert.rejects(addFiles([], Array(p.MAX_FILES + 1).fill(file())), /最多/);
});

test('no empty releases, duplicate checks or implicit editing of a sealed snapshot', async () => {
  await assert.rejects(sealDraft(newBook()), /项目名称/);
  const {book, sealed} = await fixture();
  await assert.rejects(sealDraft(sealed), /已定稿/);
  book.draft.checks = ['相同', ' 相同 '];
  await assert.rejects(sealDraft(book), /重复/);
  book.draft.checks = ['不同'];
  book.draft.files = [];
  await assert.rejects(sealDraft(book), /交付文件/);
  const draft = startRevision(sealed);
  draft.draft.checks[0] = '修订';
  assert.equal(sealed.releases[0].envelope.manifest.checks[0], '能打开');
});

test('private notes, extra draft properties and prior reviewers never enter customer pages', async () => {
  const {book, sealed, reply} = await fixture();
  book.draft.extra = 'private-extra';
  book.draft.files[0].internal = 'private-file';
  book.draft.project = '</script><img src=x onerror="alert(1)">';
  const page = await reviewPage((await sealDraft(book)).releases[0].envelope);
  assert.doesNotMatch(page, /private-|<\/script><img|fetch\(|localStorage|https?:\/\//i);
  assert.match(page, /connect-src 'none'/);
  const next = await sealDraft(startRevision(addFeedback(sealed, reply).book));
  assert.doesNotMatch(await reviewPage(next.releases[1].envelope), /小栗|更正页码|private-/);
});

test('feedback targets the correct version even while editing a newer draft', async () => {
  const {sealed, reply} = await fixture();
  const v2 = await sealDraft(startRevision(sealed));
  const updated = addFeedback(v2, reply);
  assert.equal(updated.index, 0);
  assert.equal(updated.book.releases[1].feedback.length, 0);
  assert.equal(v2.releases[0].feedback.length, 0);
  assert.equal(p.verdict(reply), 'revise');
  assert.throws(() => addFeedback(updated.book, reply), /已经导入/);
  assert.throws(() => addFeedback(sealed, {...reply, manifestDigest: '0'.repeat(64)}), /不匹配/);
  const next = startRevision(updated.book);
  assert.deepEqual(await parseBook(serializeBook(next)), next);
  assert.doesNotMatch(handoffText(next, 1), /更正页码/);
  assert.match(handoffText(next, 0), /更正页码/);
});

test('a reviewer can request changes on missing files but cannot pass an unchecked package', async () => {
  const {sealed, reply} = await fixture();
  for (const state of ['missing', 'changed']) {
    const unchecked = {...reply, files: [state]};
    assert.throws(() => addFeedback(sealed, unchecked), /核对一致/);
    unchecked.results = [{decision: 'open', note: ''}, {decision: 'revise', note: '再发一份'}];
    assert.equal(addFeedback(sealed, unchecked).book.releases[0].feedback.length, 1);
  }
  for (const patch of [
    {files: []}, {files: ['other']}, {reviewer: ' '}, {results: []}, {at: 'yesterday'},
    {results: [{decision: 'revise', note: ' '}, reply.results[0]]}, {foo: 1},
    {results: [{decision: 'toString', note: 'x'}, reply.results[0]]},
  ]) assert.throws(() => addFeedback(sealed, {...reply, ...patch}));
  const passed = {...reply, results: [reply.results[0], reply.results[0]]};
  p.validateFeedback(passed, sealed.releases[0].envelope);
  assert.equal(p.verdict(passed), 'pass');
});

test('rejects mutated manifests and mismatched or duplicated feedback on private import', async () => {
  const {sealed, reply} = await fixture();
  const restored = addFeedback(sealed, reply).book;
  const row = restored.releases[0];
  row.feedback.push(reply);
  await assert.rejects(parseBook(serializeBook(restored)), /重复/);
  row.feedback.pop();
  row.envelope.manifest.sender = '另一方';
  await assert.rejects(parseBook(serializeBook(restored)), /指纹不一致/);
  await assert.rejects(parseBook('{"__proto__":{}}'));
  await assert.rejects(parseBook('bad'));
});

test('replacements are explicit and diffing does not rely on modification times', async () => {
  const {book} = await fixture();
  const old = book.draft.files;
  const {files} = await addFiles(old, [file('xyz'), file('', '第二份')]);
  assert.equal(old.length, 1);
  assert.deepEqual(diffFiles(files, old).map(x => x.change), ['changed', 'added']);
  assert.deepEqual(diffFiles([files[1]], files).map(x => x.change), ['same', 'removed']);
});

test('ZIP writer reads the exact selected bytes again and refuses stale or absent handles', async () => {
  const {envelope, handles} = await fixture();
  const html = await reviewPage(envelope);
  const zip = await deliveryZip(envelope, handles, html);
  assert.equal(zip.type, 'application/zip');
  assert.doesNotMatch(await zip.text(), /private-/);
  handles.set('初稿.txt', file('xyz'));
  await assert.rejects(deliveryZip(envelope, handles, html), /内容已变更/);
  await assert.rejects(deliveryZip(envelope, new Map(), html), /原文件/);
});

test('model claims are labelled, raw answers are absent and handoff fits the composer', async () => {
  const {sealed} = await fixture();
  const brief = briefText({task: '修改', status: 'interrupted', answer: 'not included',
    task_plan: {steps: [{status: 'completed', content: '上传'}]}});
  assert.match(brief, /先核对/);
  assert.match(brief, /未记录 API/);
  assert.match(brief, /模型标记完成/);
  assert.doesNotMatch(brief, /not included/);
  sealed.privateNotes = '📎'.repeat(3000);
  const text = handoffText(sealed);
  assert.ok(text.length <= 4000);
  assert.match(text, /截断/);
  assert.match(text, /private-step/);
});

test('private snapshots and obvious secret files cannot be attached or repackaged', async () => {
  const {sealed} = await fixture();
  const privateCopy = file(serializeBook(sealed), '重命名后的项目.txt');
  await assert.rejects(addFiles([], [privateCopy]), /私有存档/);
  await assert.rejects(addFiles([], [file('x', '客户资料.caibao (1).json')]), /私有存档/);
  await assert.rejects(addFiles([], [file('x', 'id_ed25519')]), /密钥/);
  await assert.rejects(addFiles([], [file('-----BEGIN ' + 'PRIVATE KEY-----\n', '误放.txt')]), /私钥/);
  const earlier = newBook();
  Object.assign(earlier.draft, {project:'旧项目', checks:['确认文件'], files:[await p.describe(privateCopy)]});
  const {envelope} = (await sealDraft(earlier)).releases[0];
  await assert.rejects(deliveryZip(envelope, new Map([[privateCopy.name,privateCopy]]), 'review'), /私有存档/);
});

test('a revision handoff keeps feedback tied to the old wording and owner marker stays private', async () => {
  const {sealed, reply} = await fixture();
  const next = startRevision(addFeedback(sealed, reply).book);
  next.draft.checks = ['新一版重点验证打印'];
  next.taskOwner = 'f'.repeat(64);
  const prompt = handoffText(next, 1);
  assert.match(prompt, /上一版 V1/);
  assert.match(prompt, /文字无误 \/ 更正页码/);
  assert.match(prompt, /新一版重点验证打印/);
  assert.doesNotMatch(prompt, /ffffffffff|undefined/);
  assert.equal((await parseBook(serializeBook(next))).taskOwner, next.taskOwner);
  const current = await sealDraft(next);
  const page = await reviewPage(current.releases[1].envelope);
  assert.ok(!page.includes(next.taskOwner));
  assert.doesNotMatch(handoffText(current, 1), /更正页码/);
  next.taskOwner = 'malformed';
  await assert.rejects(parseBook(serializeBook(next)), /账号标识/);
});

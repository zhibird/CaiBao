import test from 'node:test';
import assert from 'node:assert/strict';
import {applyTemplate, makeTemplate, presets, readTemplate, studioHtml, TEMPLATE_LIMIT} from '../app/web/delivery/templates.mjs';
import {newBook} from '../app/web/delivery/book.mjs';

test('templates have a narrow schema and reusable sample checklists', () => {
  for (const t of presets) assert.deepEqual(readTemplate(JSON.stringify(t)), t);
  const t = makeTemplate(' 交接 ', ' 栖野 ', [' 打开文件 ']);
  assert.deepEqual(t, {format:'caibao.template.v1', name:'交接', sender:'栖野', checks:['打开文件']});
  assert.throws(() => readTemplate(JSON.stringify({...t, privateNotes:'do not copy'})), /验收模板/);
  assert.throws(() => readTemplate(JSON.stringify(newBook())), /验收模板/);
  assert.throws(() => readTemplate(' '.repeat(TEMPLATE_LIMIT + 1)), /过大/);
  assert.throws(() => makeTemplate('模板','',['a\nb']), /一行/);
  assert.throws(() => makeTemplate('模板','',['a',' a ']), /重复/);
  assert.throws(() => makeTemplate('模板','',[]), /1 至/);
});

test('merges templates explicitly without overriding sender or modifying history', () => {
  const {draft} = newBook();
  const t = makeTemplate('试用','工作室',['清单一','清单二']);
  const ready = applyTemplate(draft, t);
  assert.equal(ready.sender,'工作室');
  assert.deepEqual(draft.checks,['']);
  assert.equal(draft.sender,'');
  const populated = {...ready, sender:'自己', recipient:'之前的客户', checks:['独有','清单一']};
  const appended = applyTemplate(populated, t, true);
  assert.deepEqual(appended.checks,['独有','清单一','清单二']);
  assert.equal(appended.sender,'自己');
  assert.equal(appended.recipient,'之前的客户');
  assert.throws(() => applyTemplate({...ready,checks:Array.from({length:16},(_,i)=>String(i))},t,true),/超过/);
});

test('a customized program can only receive reviewed fields as inert data', () => {
  const blank = '<script id="studio-preset" type="application/json">null</script>';
  const t = makeTemplate('交接','栖野',['</script><img src="https://example.org">$&']);
  const rendered = studioHtml(blank, {...t, privateNotes:'private-text',project:'private-title'});
  assert.doesNotMatch(rendered, /private-|<img/);
  assert.equal(rendered.split('</script>').length,2);
  assert.deepEqual(JSON.parse(rendered.split('">')[1].split('</script>')[0]),t);
  assert.throws(() => studioHtml(rendered, t), /不匹配/);
});

// Verify the actual, extracted rehearsal kit in an offline browser.
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {parseBook,addFeedback} from '../../app/web/delivery/book.mjs';
import {protocol} from '../../app/web/delivery/protocol.mjs';

const {chromium} = createRequire(import.meta.url)('playwright');
const python = process.env.CAIBAO_TEST_PYTHON || 'python';
const dir = await fs.mkdtemp(path.join(os.tmpdir(),'caibao-kit-'));
const root = path.join(dir,'彩宝交付体验');
const local = (...names) => path.join(root,...names);
const file = (...names) => pathToFileURL(local(...names)).href;
const read = name => fs.readFile(local('工作室自用',name),'utf8');
const browser = await chromium.launch({executablePath:process.env.CAIBAO_CHROMIUM_EXECUTABLE || undefined});
try {
  const kit = process.argv[2] || path.join(dir,'kit.zip');
  if (!process.argv[2]) execFileSync(python,['scripts/build_demo.py','--out',kit]);
  execFileSync(python,['-m','zipfile','-e',kit,dir]);
  const sealed = await parseBook(await read('1-刚交付.caibao.json'));
  const reply = JSON.parse(await read('2-模拟客户反馈.json'));
  const updated = await parseBook(await read('3-收到回复后.caibao.json'));
  assert.deepEqual(addFeedback(sealed,reply).book.releases,updated.releases);
  const {manifest} = sealed.releases[0].envelope;
  for (const item of manifest.files) {
    const bytes = await fs.readFile(local('客户所见','交付文件',item.name));
    assert.equal(await protocol.sha256(bytes), item.digest);
  }
  const customer = await fs.readFile(local('客户包.zip'));
  assert.doesNotMatch(customer.toString(),/privateNotes|私有存档-|示例内部笔记|模拟回复|\.caibao\.json/);
  const context = await browser.newContext({offline:true,viewport:{width:1200,height:1000}});
  context.setDefaultTimeout(8000);
  const failures = [];
  context.on('request', req => {if (/^https?:/.test(req.url())) failures.push(req.url());});
  context.on('page',p => p.on('pageerror',error=>failures.push(error.message)));
  const guide = await context.newPage();
  await guide.goto(file('00-从这里开始.html'));
  const links = await guide.locator('a').evaluateAll(anchors => anchors.map(a => a.href));
  for (const link of new Set(links)) {
    assert.ok(link.startsWith(pathToFileURL(root).href+'/'));
    await fs.access(new URL(link));
  }
  for (const w of [320,390,1200]) {
    await guide.setViewportSize({width:w,height:1060});
    assert.ok(await guide.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  }
  if (process.env.CAIBAO_QA_SCREENSHOT_DIR) {
    await guide.screenshot({path:path.join(process.env.CAIBAO_QA_SCREENSHOT_DIR,'09-kit.png'),fullPage:true});
  }
  const [single] = await Promise.all([context.waitForEvent('page'),guide.getByText('打开验收单 ↗').click()]);
  await single.locator('#verify-result.ok').waitFor();
  await single.getByRole('button',{name:'预览内容'}).last().click();
  await single.locator('#reader-content td').first().waitFor();
  assert.equal(await single.locator('#reader-content td').last().innerText(),'7');
  const [demo] = await Promise.all([context.waitForEvent('page'),guide.getByText('打开新窗口 ↗').click()]);
  await demo.locator('#book-file').setInputFiles(local('工作室自用','3-收到回复后.caibao.json'));
  await demo.getByText('同意 1/2 项 · 确认加项 ¥0.00',{exact:true}).waitFor();
  await demo.locator('#feedback-next').click();
  const task = await demo.locator('#prompt').inputValue();
  assert.match(task,/\[同意\] 两份表统一/);
  assert.match(task,/\[暂不做\] 增加「候补人数」/);
  assert.doesNotMatch(task,/158\.50|模拟回复/);
  await demo.locator('#scope-only').check();
  const minimal = await demo.locator('#prompt').inputValue();
  assert.match(minimal,/两份表统一/);
  assert.doesNotMatch(minimal,/青屿|山间工作室|陈老师|候补|示例内部笔记|158\.50|模拟回复/);
  assert.ok(minimal.length < task.length);
  console.log('Handoff UTF-16 length, full and confirmed:',task.length,minimal.length);
  if (process.env.CAIBAO_QA_SCREENSHOT_DIR) {
    await demo.screenshot({path:path.join(process.env.CAIBAO_QA_SCREENSHOT_DIR,'11-confirmed.png'),style:'#toast{display:none!important}',animations:'disabled'});
  }
  const [branded] = await Promise.all([context.waitForEvent('page'),guide.getByText('试试专用版 ↗').click()]);
  await branded.locator('#checks textarea').first().waitFor();
  assert.equal(await branded.locator('#sender').inputValue(),'山间工作室');
  assert.equal(await branded.locator('#recipient').inputValue(),'');
  assert.deepEqual(failures,[]);
  console.log('OK: extracted rehearsal kit, all links, original hashes, private round trip, confirmed scope, studio copy.');
} finally {
  await browser.close();
  if (path.dirname(dir) === path.resolve(os.tmpdir()) && path.basename(dir).startsWith('caibao-kit-')) {
    await fs.rm(dir,{recursive:true, force:true, maxRetries:3});
  }
}

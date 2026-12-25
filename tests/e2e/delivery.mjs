// Real, isolated browser profiles. No user credentials or external services.
// Run with Node 22+, Playwright and a Python with standard-library zipfile.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium} = createRequire(import.meta.url)('playwright');
const python = process.env.CAIBAO_TEST_PYTHON || 'python';
const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'caibao-delivery-'));
const screenshots = process.env.CAIBAO_QA_SCREENSHOT_DIR || folder;
await fs.mkdir(screenshots, {recursive: true});
const offline = path.join(folder, '彩宝交付本.html');
execFileSync(python, ['scripts/build_delivery.py', '--out', offline]);
const browser = await chromium.launch({executablePath:process.env.CAIBAO_CHROMIUM_EXECUTABLE || undefined});
const faults = [];
const shot = async (page, file) => {
  if (!process.env.CAIBAO_QA_SCREENSHOT_DIR) return;
  await page.evaluate(() => document.fonts.ready.then(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))));
  await page.screenshot({path:path.join(screenshots, file + '.png'), fullPage:true, style:'#toast{display:none!important}'});
};
const save = async (page, trigger, name) => {
  const [file] = await Promise.all([page.waitForEvent('download'), trigger.click()]);
  const target = path.join(folder, name || file.suggestedFilename());
  await file.saveAs(target);
  assert.equal(await file.failure(), null);
  return target;
};
function inspect(page) {
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => faults.push(e.message.slice(0, 250)));
  page.on('console', event => {if (event.type() === 'error') faults.push(event.text().slice(0, 250));});
  page.on('request', req => {if (/^https?:/i.test(req.url())) faults.push('unexpected network request');});
}
async function width(page, w) {
  await page.setViewportSize({width:w, height:900});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'overflow at ' + w);
}
try {
  const maker = await browser.newPage({viewport:{width:1366,height:1120}, offline:true});
  inspect(maker);
  await maker.goto(pathToFileURL(offline).href);
  assert.equal(await maker.locator('#connect').isVisible(), false);
  await maker.locator('#sample').click();
  await maker.getByText('报名明细.csv', {exact:true}).waitFor();
  for (const w of [320, 390, 740, 768, 960, 1366]) await width(maker, w);
  await maker.setViewportSize({width:1366,height:1070});
  await shot(maker, '01-delivery');
  await maker.locator('#preview').click();
  const zip = await save(maker, maker.getByRole('button', {name:/导出 ZIP/}), 'sample.zip');
  await maker.getByText('第 1 版已生成', {exact:true}).waitFor();
  const book = await save(maker, maker.getByRole('button',{name:'保存私有存档'}), 'private.caibao.json');
  assert.ok(await maker.locator('#dirty').isVisible());
  await maker.locator('#close').click();
  assert.ok(await maker.locator('#dirty').isVisible(), 'cancelling a download must keep the unsaved guard');
  await save(maker, maker.locator('#save'), 'confirmed.caibao.json');
  await maker.getByRole('button',{name:'已保存，继续'}).click();
  assert.ok(await maker.locator('#dirty').isHidden());
  const originalJson = await fs.readFile(book,'utf8');
  assert.match(originalJson, /示例内部笔记/);
  assert.doesNotMatch(originalJson, /A001/);
  const target = path.join(folder, 'customer');
  execFileSync(python, ['-c', `
import sys, zipfile, pathlib, json, hashlib
with zipfile.ZipFile(sys.argv[1]) as z:
    assert not z.testzip()
    assert set(z.namelist()) == {'01-验收单.html','02-文件清单.json','请先阅读.txt','交付文件/报名明细.csv','交付文件/场次汇总.csv'}
    for name in z.namelist():
        assert '示例内部笔记'.encode() not in z.read(name)
    for file in json.loads(z.read('02-文件清单.json'))['manifest']['files']:
        assert file['digest'] == hashlib.sha256(z.read('交付文件/' + file['name'])).hexdigest()
    z.extractall(sys.argv[2])
`, zip, target]);

  // Re-export the very same immutable version in one-file mode. A recipient
  // sees the data and can save it byte-for-byte without providing attachments.
  await maker.locator('#repeat').click();
  const singleFile = await save(maker,maker.getByRole('button',{name:'单页含原件'}),'inline.html');
  await maker.locator('#close').click();
  const single = await browser.newPage({offline:true,viewport:{width:1000,height:960}});
  inspect(single);
  await single.goto(pathToFileURL(singleFile).href);
  await single.locator('#verify-result.ok').waitFor();
  assert.ok(await single.locator('#pick').isHidden());
  const scoped = JSON.parse(originalJson).releases[0].envelope;
  assert.equal(await single.locator('#fingerprint').textContent(),scoped.digest);
  assert.equal(await single.locator('input[value=pass]:enabled').count(),2);
  await single.getByRole('button',{name:'预览内容'}).first().click();
  await single.locator('#reader-content tr').first().waitFor();
  assert.equal(await single.locator('#reader-content tr').count(),4);
  assert.equal(await single.locator('#reader-content td').first().innerText(),'A001');
  for (const w of [320,390,1000]) await width(single,w);
  await shot(single,'10-inline');
  const savedCSV = await save(single,single.locator('#save-reader'),'original.csv');
  assert.deepEqual(await fs.readFile(savedCSV),await fs.readFile(path.join(target,'交付文件','报名明细.csv')));
  await single.locator('#close-reader').click();
  await single.locator('#reviewer').fill('演示客户');
  for (const choice of await single.locator('input[value=pass]').all()) await choice.check();
  const approved = await save(single,single.locator('#download'),'approved.json');
  const replyData = JSON.parse(await fs.readFile(approved,'utf8'));
  assert.equal(replyData.manifestDigest, scoped.digest);
  assert.deepEqual(replyData.files,['match','match']);
  const raw = await fs.readFile(singleFile, 'utf8');
  const changed = raw.replace(/(id="attachments">\[")([A-Za-z0-9+/])/u,
    (_,prefix,ch)=>prefix+(ch === 'A' ? 'B' : 'A'));
  assert.notEqual(raw,changed);
  const corrupted = path.join(folder,'changed.html');
  await fs.writeFile(corrupted,changed);
  await single.goto(pathToFileURL(corrupted).href);
  await single.locator('#verify-result.error').waitFor();
  assert.equal(await single.locator('.asset-actions').count(),0);
  assert.equal(await single.locator('input[value=pass]:enabled').count(),0);

  const customer = await browser.newPage({viewport:{width:1000,height:1060},offline:true});
  inspect(customer);
  await customer.goto(pathToFileURL(path.join(target,'01-验收单.html')).href);
  await customer.locator('#page').waitFor();
  const files = ['报名明细.csv','场次汇总.csv'].map(name => path.join(target,'交付文件',name));
  const pass = customer.locator('input[value=pass]');
  assert.ok(await pass.first().isDisabled());
  const bad = Buffer.from(await fs.readFile(files[0])); bad[bad.length - 3] ^= 1;
  await customer.locator('#originals').setInputFiles([{name:'报名明细.csv',mimeType:'text/csv',buffer:bad}]);
  await customer.getByText('内容不同',{exact:true}).waitFor();
  assert.ok(await pass.first().isDisabled());
  await customer.locator('#originals').setInputFiles(files);
  await customer.locator('#verify-result.ok').waitFor();
  await pass.first().check();
  await customer.locator('#originals').setInputFiles(files[1]);
  await customer.waitForFunction(() => document.querySelector('input[value=pass]').disabled);
  assert.ok(!(await pass.first().isChecked()));
  await customer.locator('#originals').setInputFiles(files);
  await customer.locator('#verify-result.ok').waitFor();
  await pass.first().check();
  await customer.locator('input[value=revise]').last().check();
  await customer.locator('#reviewer').fill('陈老师');
  await customer.locator('#download').click();
  assert.match(await customer.locator('#status').innerText(), /第 2 项/);
  await customer.locator('#checks textarea').last().fill('请加一列候补人数');
  for (const w of [320,390,768,1000]) await width(customer,w);
  await customer.setViewportSize({width:960,height:1650});
  await shot(customer, '02-customer');
  await customer.locator('#comment').fill('<img onerror="alert(1)" src="/fake">');
  const feedback = await save(customer, customer.locator('#download'));
  const again = await save(customer, customer.locator('#download'), 'again.json');
  assert.equal(await fs.readFile(again,'utf8'),await fs.readFile(feedback,'utf8'));

  // Reopen the private snapshot in a fresh context without original handles.
  const returnPage = await browser.newPage({viewport:{width:1366,height:910},offline:true});
  inspect(returnPage);
  await returnPage.goto(pathToFileURL(offline).href);
  await returnPage.locator('#book-file').setInputFiles(book);
  await returnPage.locator('#import-reply').click();
  await returnPage.locator('#reply-file').setInputFiles(feedback);
  await returnPage.getByText('请加一列候补人数',{exact:true}).waitFor();
  assert.equal(await returnPage.locator('.reply img').count(),0);
  await shot(returnPage,'03-feedback');
  await returnPage.getByRole('button',{name:'变更与报价'}).click();
  const line = returnPage.locator('.change-line').first();
  assert.equal(await line.locator('textarea').inputValue(),'请加一列候补人数');
  assert.equal(await line.locator('select').inputValue(),'ask');
  await line.locator('textarea').fill('新增候补人数列，按场次汇总');
  await line.locator('select').selectOption('extra');
  await line.locator('input').fill('158.555');
  await returnPage.getByRole('button',{name:'保存并预览'}).click();
  await returnPage.locator('#modal-status').filter({hasText:'最多 7 位整数'}).waitFor();
  await line.locator('input').fill('158.50');
  await returnPage.getByRole('button',{name:'＋ 添加变更项'}).click();
  await returnPage.locator('.change-line textarea').last().fill('统一两份表格的字段名称');
  await returnPage.locator('.change-line select').last().selectOption('included');
  await returnPage.getByLabel('交付安排（选填）').fill('双方确认后 2 个工作日交付');
  for (const w of [320,390,1280]) await width(returnPage,w);
  await returnPage.getByRole('button',{name:'保存并预览'}).click();
  await returnPage.locator('.quote-text').filter({hasText:'¥158.50'}).waitFor();
  const quote = await save(returnPage,returnPage.getByRole('button',{name:'下载确认单'}));
  const quoteBody = await fs.readFile(quote, 'utf8');
  assert.doesNotMatch(quoteBody, /陈老师|示例内部笔记|请加一列|onerror|<script/i);
  const client = await browser.newPage({offline:true});
  inspect(client);
  await client.goto(pathToFileURL(quote).href);
  assert.equal(await client.locator('li').count(),2);
  assert.match(await client.locator('aside').innerText(),/158\.50/);
  for (const w of [320,390,1000]) await width(client,w);
  await shot(client,'08-scope');
  await returnPage.getByRole('button',{name:'登记客户回复'}).click();
  await returnPage.locator('.change-line select').first().selectOption('agreed');
  await returnPage.locator('.change-line select').last().selectOption('deferred');
  await returnPage.getByRole('button',{name:'保存登记'}).click();
  await returnPage.locator('#modal-status').filter({hasText:'回复依据'}).waitFor();
  await returnPage.getByLabel('回复依据').fill('只在存档中记下邮件编号 A72');
  await returnPage.getByRole('button',{name:'保存登记'}).click();
  await returnPage.getByText('同意 1/2 项 · 确认加项 ¥158.50',{exact:true}).waitFor();
  const revisedBook = await save(returnPage,returnPage.locator('#save'),'revised.caibao.json');
  await returnPage.getByRole('button',{name:'已保存，继续'}).click();
  await returnPage.locator('#book-file').setInputFiles(revisedBook);
  await returnPage.getByRole('button',{name:'查看变更单'}).click();
  await returnPage.locator('.quote-text').filter({hasText:'¥158.50'}).waitFor();
  await returnPage.getByRole('button',{name:'查看客户回复'}).click();
  assert.equal(await returnPage.locator('.change-line select').last().inputValue(),'deferred');
  await returnPage.locator('#close').click();
  await returnPage.locator('#import-reply').click();
  await returnPage.locator('#reply-file').setInputFiles(feedback);
  await returnPage.getByText('这份反馈已经导入过了。',{exact:true}).waitFor();
  await returnPage.locator('#close').click();
  await returnPage.locator('#feedback-next').click();
  assert.match(await returnPage.locator('#prompt').inputValue(), /请加一列候补人数/);
  const task = await returnPage.locator('#prompt').inputValue();
  assert.match(task, /\[同意\] 新增候补人数列/);
  assert.match(task, /\[暂不做\] 统一两份表格/);
  assert.doesNotMatch(task, /158\.50|双方确认后 2 个工作日交付|邮件编号 A72/);
  await returnPage.locator('#next-step').fill('确认候补名额后再修改');
  await shot(returnPage,'04-handoff');
  await returnPage.locator('#scope-only').check();
  const minimal = await returnPage.locator('#prompt').inputValue();
  assert.match(minimal,/新增候补人数列/);
  assert.doesNotMatch(minimal,/陈老师|统一两份表格|请加一列|邮件编号|示例内部笔记|\.csv/i);
  await returnPage.locator('#nav-review').click();
  await returnPage.locator('#revise').click();
  await returnPage.locator('#originals').setInputFiles([{name:'报名明细.csv',mimeType:'text/csv',buffer:bad}]);
  await returnPage.getByRole('button',{name:'更新草稿'}).click();
  await returnPage.getByText('已变更',{exact:true}).waitFor();
  await returnPage.locator('#preview').click();
  const v2 = await save(returnPage, returnPage.getByRole('button',{name:'仅导出验收单'}));
  assert.doesNotMatch(await fs.readFile(v2,'utf8'), /请加一列候补人数|陈老师|确认候补名额|示例内部笔记/);
  await returnPage.locator('#close').click();
  assert.equal(await returnPage.locator('#review-version').inputValue(),'1');
  assert.equal(await returnPage.locator('.reply').count(),0);
  await returnPage.locator('#feedback-next').click();
  assert.ok(await returnPage.locator('#scope-only').isChecked());
  assert.equal(await returnPage.locator('#prompt').inputValue(),'');
  assert.ok(await returnPage.locator('#copy-prompt').isDisabled());
  await returnPage.locator('#nav-review').click();
  await returnPage.locator('#review-version').selectOption('0');
  assert.equal(await returnPage.locator('.reply').count(),1);
  await width(returnPage,390);
  await shot(returnPage,'05-mobile');
  const studio = await browser.newPage({viewport:{width:1280,height:920},offline:true});
  inspect(studio);
  await studio.goto(pathToFileURL(offline).href);
  await studio.locator('#project').fill('只属于本项目的客户信息');
  await studio.locator('#recipient').fill('内部收件人');
  await studio.locator('#templates').click();
  await studio.locator('#modal select').selectOption({label:'网站上线'});
  await studio.getByRole('button',{name:'使用这份模板'}).click();
  assert.equal(await studio.locator('#checks textarea').count(),4);
  assert.ok(await studio.locator('#checks textarea').evaluateAll(items =>
    items.every(el => el.clientHeight >= el.scrollHeight - 1)));
  await studio.locator('#nav-next').click();
  await studio.locator('#notes').fill('私有记录不可带出');
  await studio.locator('#nav-edit').click();
  await studio.locator('#templates').click();
  await studio.getByRole('button',{name:'用当前项目制作模板'}).click();
  await studio.getByLabel('模板名称').fill('作品集交付');
  await studio.locator('#modal').getByLabel('交付方（选填）').fill('栖野工作室');
  for (const w of [320,390,1140]) await width(studio,w);
  await shot(studio,'07-studio');
  const templateFile = await save(studio,studio.getByRole('button',{name:'导出模板 JSON'}));
  const custom = await save(studio,studio.getByRole('button',{name:'生成专用交付本'}),'studio.html');
  for (const source of [templateFile, custom]) {
    assert.doesNotMatch(await fs.readFile(source, 'utf8'),/只属于本项目的客户信息|内部收件人|私有记录不可带出/);
  }
  const fresh = await browser.newPage({offline:true});
  inspect(fresh);
  await fresh.goto(pathToFileURL(custom).href);
  assert.equal(await fresh.locator('#sender').inputValue(),'栖野工作室');
  assert.equal(await fresh.locator('#recipient').inputValue(),'');
  assert.equal(await fresh.locator('#project').inputValue(),'');
  assert.equal(await fresh.locator('#notes').inputValue(),'');
  assert.equal(await fresh.locator('#checks textarea').count(),4);
  assert.equal(await fresh.locator('#dirty').isVisible(),false);
  await fresh.locator('#templates').click();
  await fresh.locator('#template-file').setInputFiles(templateFile);
  await fresh.locator('#modal select:has(option:nth-child(6))').waitFor();
  await fresh.getByRole('button',{name:'编辑这份模板'}).click();
  await fresh.getByLabel('模板名称').fill('第二份模板');
  await fresh.locator('#modal').getByLabel('交付方（选填）').fill('松石团队');
  const cloned = await save(fresh, fresh.getByRole('button',{name:'生成专用交付本'}),'another.html');
  assert.doesNotMatch(await fs.readFile(cloned,'utf8'),/栖野工作室|作品集交付/);
  assert.ok(Math.abs((await fs.stat(cloned)).size - (await fs.stat(custom)).size) < 256);
  // Self-contained studio copies keep their preset even when served from a
  // local file preview or HTTP file server. They never request account data.
  const hosted = await browser.newPage();
  const requests = [];
  const previewURL = 'http://127.0.0.1:34567/studio.html';
  await hosted.route('**/*', route => {
    requests.push(route.request().url());
    if (route.request().url() !== previewURL) return route.abort();
    return route.fulfill({path:custom,contentType:'text/html; charset=utf-8'});
  });
  await hosted.goto(previewURL);
  assert.equal(await hosted.locator('#sender').inputValue(),'栖野工作室');
  assert.ok(await hosted.locator('#connect').isHidden());
  assert.deepEqual(requests,[previewURL]);
  // Use an existing PNG frame from the checked-in icon. Active markup in a
  // text attachment must remain plain text in the client preview.
  const icon = await fs.readFile('app/web/favicon.ico');
  const offset = icon.readUInt32LE(18);
  const png = icon.subarray(offset,offset+icon.readUInt32LE(14));
  await studio.locator('#close').click();
  await studio.locator('#originals').setInputFiles([
    {name:'彩宝.png',mimeType:'image/png',buffer:png},
    {name:'说明.txt',mimeType:'text/plain',buffer:Buffer.from('<b>只应显示原文</b>')},
  ]);
  await studio.getByText('彩宝.png',{exact:true}).waitFor();
  await studio.locator('#preview').click();
  const mixed = await save(studio,studio.getByRole('button',{name:'单页含原件'}),'mixed.html');
  await single.goto(pathToFileURL(mixed).href);
  await single.getByRole('button',{name:'预览内容'}).first().click();
  await single.waitForFunction(()=>document.querySelector('#reader-content img')?.naturalWidth===16);
  await single.locator('#close-reader').click();
  await single.getByRole('button',{name:'预览内容'}).last().click();
  assert.equal(await single.locator('#reader-content pre').innerText(),'<b>只应显示原文</b>');
  assert.equal(await single.locator('#reader-content b').count(),0);
  assert.deepEqual(faults,[]);
  console.log('OK: offline ZIP and feedback round trip, two versions, clean studio templates, zero HTTP requests');
} catch (error) {
  console.error(faults);
  for (const [n,context] of browser.contexts().entries()) for (const page of context.pages()) await shot(page,'failure-'+n).catch(()=>{});
  throw error;
} finally {
  await browser.close();
  await fs.rm(folder,{recursive:true,force:true});
}

// Exercise a real disposable FastAPI/SQLite server, cookies, SSE and a
// two-way, same-account draft transfer. No CLI, model key or user profile.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
const {chromium} = createRequire(import.meta.url)('playwright');
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'caibao-live-'));
const db = 'sqlite:///' + path.join(tmp,'app.db').split(path.sep).join('/');
const python = process.env.CAIBAO_TEST_PYTHON || 'python';
const server = spawn(python, ['-X', 'utf8', '-B', 'scripts/run_local.py', '--port', '0'], {
  cwd:process.env.CAIBAO_TEST_ROOT || process.cwd(), windowsHide:true, env:{
    ...process.env, APP_ENV:'test', PYTHONUTF8:'1', DATABASE_URL:db, DB_LEGACY_INIT_ENABLED:'true',
    CONFIG_TOML_PATH:path.join(tmp, 'no-settings.toml'), CAIBAO_LOCAL_ROOT:tmp,
    UPLOAD_ROOT_DIR:path.join(tmp, 'uploads'), MEMORY_ROOT_DIR:path.join(tmp, 'memory'),
    AUTH_JWT_SECRET:randomUUID()+randomUUID(), DEV_ADMIN_ENABLED:'false',
    LLM_PROVIDER:'mock', LLM_API_KEY:'', EMBEDDING_PROVIDER:'mock', EMBEDDING_API_KEY:'',
    CLI_AGENT_ENABLED:'false', MCP_ENABLED:'false', PROACTIVE_SCHEDULER_ENABLED:'false',
  },
});
let logs = '', browser;
server.stderr.on('data', chunk => {logs = (logs + chunk).slice(-1500);});
try {
  const origin = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('startup timeout')), 40000);
    const fail = err => {clearTimeout(timer); reject(err);};
    server.once('error', fail);
    server.once('exit', () => fail(new Error('server exited before startup')));
    server.stdout.on('data', chunk => {
      const match = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {clearTimeout(timer); resolve(match[0]);}
    });
  });
  browser = await chromium.launch({executablePath:process.env.CAIBAO_CHROMIUM_EXECUTABLE || undefined});
  const context = await browser.newContext({viewport:{width:1340,height:925}});
  context.setDefaultTimeout(12000);
  const faults = [], posts = [];
  context.on('page', page => {
    page.on('pageerror', e => faults.push(e.message));
    page.on('console', m => { if (m.type() === 'error') faults.push(m.text().slice(0,200)); });
  });
  await context.route('**/*', route => {
    const req = route.request();
    if (new URL(req.url()).origin !== origin) {
      faults.push('Unexpected external request'); return route.abort();
    }
    if (req.method() === 'POST') posts.push(new URL(req.url()).pathname);
    return route.continue();
  });
  const response = await context.request.post(origin + '/api/v1/auth/register', {data:{
    user_id:'test_delivery',display_name:'彩宝验收',password:'SampleOnly19!',confirm_password:'SampleOnly19!',
  }});
  assert.equal(response.status(),201);
  const companion = await context.newPage();
  await companion.goto(origin + '/companion');
  await companion.locator('#account-button').waitFor();
  await companion.locator('#message').fill('核对本轮交付所需的原件');
  await companion.locator('#send').click();
  await companion.waitForSelector('#run-strip[data-phase="finished"]');
  await companion.locator('#task-history > summary').click();
  await companion.locator('.history-item').first().click();
  const [notebook] = await Promise.all([
    context.waitForEvent('page'), companion.getByText('转到交付本 ↗',{exact:true}).click(),
  ]);
  await notebook.getByRole('button',{name:'加入工作笔记'}).click();
  assert.match(await notebook.locator('#notes').inputValue(), /核对本轮交付所需的原件/);
  assert.doesNotMatch(notebook.url(), /#run=/);
  await notebook.locator('#next-step').fill('核实两个数字后询问我');
  const expected = await notebook.locator('#prompt').inputValue();
  const sent = posts.length;
  const [receiver] = await Promise.all([
    context.waitForEvent('page'), notebook.locator('#to-companion').click(),
  ]);
  await receiver.waitForFunction(() => document.querySelector('#message')?.value.includes('核实两个数字'));
  assert.equal(await receiver.locator('#message').inputValue(), expected);
  assert.doesNotMatch(receiver.url(), /#delivery=/);
  assert.deepEqual(faults, []);
  assert.equal(posts.length, sent, 'draft must not post to any server endpoint');
  assert.equal(posts.filter(p => p.endsWith('/companion/runs')).length, 1);
  if (process.env.CAIBAO_QA_SCREENSHOT_DIR) await receiver.screenshot({
    path:path.join(process.env.CAIBAO_QA_SCREENSHOT_DIR,'06-companion.png'),fullPage:true,
  });

  // A native shell may open an external browser without the shell's cookies.
  // Never pass credentials, a task or a session ID in the sign-in URL.
  const firstRun = (await (await context.request.get(origin+'/api/v1/companion/handoffs')).json())[0];
  const external = await browser.newContext();
  external.setDefaultTimeout(10000);
  await external.route('**/*', route => {
    const request = route.request();
    if (new URL(request.url()).origin !== origin) {faults.push('Unexpected login request'); return route.abort();}
    return route.continue();
  });
  const landing = await external.newPage();
  await landing.goto(origin + '/delivery#run=' + firstRun.run_id);
  await landing.locator('#modal-title').filter({hasText:'登录彩宝'}).waitFor();
  assert.doesNotMatch(landing.url(),/#run=/);
  const [signIn] = await Promise.all([
    external.waitForEvent('page'),landing.getByRole('button',{name:'打开登录页 ↗'}).click(),
  ]);
  await signIn.locator('#auth-dialog[open]').waitFor();
  assert.equal(signIn.url(), origin + '/companion');
  await signIn.locator('#auth-form [name=user_id]').fill('test_delivery');
  await signIn.locator('#auth-form [name=password]').fill('SampleOnly19!');
  await signIn.locator('#auth-submit').click();
  await signIn.locator('#account-button').waitFor();
  await landing.getByRole('button',{name:'我已登录，继续'}).click();
  await landing.getByRole('button',{name:'加入工作笔记'}).click();
  assert.match(await landing.locator('#notes').inputValue(),/核对本轮交付所需的原件/);
  await external.close();
  // Another tab replaces the session cookies. Neither the open notebook
  // nor a reopened private snapshot may pass the previous owner's brief.
  const output = path.join(tmp, 'owner.caibao.json');
  const [snapshot] = await Promise.all([notebook.waitForEvent('download'), notebook.locator('#save').click()]);
  await snapshot.saveAs(output);
  await notebook.getByRole('button',{name:'已保存，继续'}).click();
  await notebook.locator('#nav-edit').click();
  await notebook.locator('#templates').click();
  await notebook.getByRole('button',{name:'编辑这份模板'}).click();
  await notebook.locator('#modal').getByLabel('交付方（选填）').fill('测试交付团队');
  const [custom] = await Promise.all([notebook.waitForEvent('download'),
    notebook.getByRole('button',{name:'生成专用交付本'}).click()]);
  const appFile = path.join(tmp,'custom.html');
  await custom.saveAs(appFile);
  const html = await fs.readFile(appFile, 'utf8');
  assert.match(html, /测试交付团队/);
  assert.doesNotMatch(html, /核对本轮交付所需的原件|核实两个数字后询问我/);
  assert.equal(posts.length, sent);
  await notebook.locator('#close').click();
  await notebook.locator('#guide').click();
  const [blank] = await Promise.all([notebook.waitForEvent('download'),
    notebook.getByRole('button',{name:'下载离线交付本'}).click()]);
  const bare = path.join(tmp,'blank.html');
  await blank.saveAs(bare);
  const generic = await fs.readFile(bare, 'utf8');
  assert.doesNotMatch(generic, /测试交付团队|核对本轮交付所需的原件|核实两个数字后询问我/);
  assert.ok(generic.includes('<script id="studio-preset" type="application/json">null</script>'));
  await notebook.locator('#nav-next').click();
  const changed = await context.request.post(origin + '/api/v1/auth/register', {data:{
    user_id:'other_delivery',display_name:'第二个账号',password:'SampleOnly19!',confirm_password:'SampleOnly19!',
  }});
  assert.equal(changed.status(),201);
  await notebook.locator('#connect').click();
  await notebook.locator('#toast').filter({hasText:'账号已切换'}).waitFor();
  const restored = await context.newPage();
  await restored.goto(origin + '/delivery');
  await restored.locator('#book-file').setInputFiles(output);
  await restored.locator('#toast').filter({hasText:'已打开存档'}).waitFor();
  await restored.locator('#nav-next').click();
  const [other] = await Promise.all([
    context.waitForEvent('page'), restored.locator('#to-companion').click(),
  ]);
  await restored.locator('#toast').filter({hasText:'账号已切换'}).waitFor();
  assert.equal(await other.locator('#message').inputValue(), '');
  assert.equal(posts.filter(p => p.endsWith('/companion/runs')).length, 1);
  assert.equal(faults.filter(v => !v.includes('409')).length, 0, JSON.stringify(faults));
  console.log('OK: registration, task, SSE, editable handoff, saved notebook and switched-account protection. No second run.');
} catch (error) {
  console.error(logs);
  for (const c of browser?.contexts() || []) for (const page of c.pages()) {
    console.error(page.url().split('#')[0], (await page.locator('body').innerText({timeout:500}).catch(()=>'' )).slice(-190));
  }
  throw error;
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill(); await exited;
  }
  await fs.rm(tmp, {recursive:true,force:true,maxRetries:3});
}

import {protocol as p} from './protocol.mjs';
import {
  MAX_BOOK_BYTES, newBook, addFiles, sealDraft, startRevision, diffFiles,
  addFeedback, serializeBook, parseBook, briefText, handoffText, confirmedHandoff,
} from './book.mjs';
import {reviewPage} from './review.mjs';
import {deliveryZip, MAX_PACK_BYTES} from './archive.mjs';
import {example} from './example.mjs';
import {
  scopes, responses, MAX_ITEMS, parseFee, yuan, suggestChanges, withChanges, changeDocument, changePage, responseSummary,
} from './changes.mjs';
import {
  presets, makeTemplate, readTemplate, applyTemplate, blankPortable, studioHtml, TEMPLATE_LIMIT,
} from './templates.mjs';

const $ = id => document.getElementById(id);
const el = (tag, text = '', className = '') => {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
};
const button = (label, action, type = 'outline') => {
  const item = el('button', label, type);
  item.type = 'button';
  item.onclick = action;
  return item;
};
const when = date => new Date(date).toLocaleString('zh-CN', {hour12: false});
const total = files => files.reduce((n, item) => n + item.bytes, 0);
const changeLabels = {added: '新增', changed: '已变更', same: '沿用', removed: '已移除'};
const online = !$('studio-entry') && ['https:', 'http:'].includes(location.protocol);
const modal = $('modal');
const inputNames = ['project', 'sender', 'recipient', 'summary'];
const activeDetails = () => book.draft ?? book.releases.at(-1).envelope.manifest;
let studio = null, startupError = '';
if (!online && $('studio-preset')) {
  const raw = $('studio-preset').textContent;
  if (raw !== 'null') {
    try {
      studio = readTemplate(raw);
      document.title = (studio.sender || studio.name) + ' · 彩宝交付本';
    } catch (error) { startupError = error.message; }
  }
}
function freshBook() {
  const fresh = newBook();
  if (studio) fresh.draft = applyTemplate(fresh.draft, studio);
  return fresh;
}
let book = freshBook();
let handles = new Map(); // Session-only File objects. Never serialized into a notebook.
let tab = 'edit', selected = -1, contextIndex = 0, dirty = false, busy = false;
let demo = false, timer;

document.body.classList.toggle('offline', !online);
function notify(text, error = false) {
  if (modal.open) {
    $('modal-status').textContent = text;
    $('modal-status').hidden = false;
    return;
  }
  clearTimeout(timer);
  $('toast').textContent = text;
  $('toast').classList.toggle('error', error);
  $('toast').hidden = false;
  timer = setTimeout(() => { $('toast').hidden = true; }, error ? 7000 : 4000);
}
function dialog(title, children, actions = []) {
  $('toast').hidden = true;
  $('modal-title').textContent = title;
  $('modal-body').replaceChildren(...children);
  $('modal-actions').replaceChildren(...actions);
  $('modal-status').hidden = true;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
$('close').onclick = () => modal.close();
modal.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
function mark(changed = true) {
  dirty = changed;
  $('dirty').hidden = !dirty;
  if (online && window.caibaoDesktop === 'windows') window.chrome.webview.postMessage(dirty ? 'unsaved' : 'saved');
}
window.addEventListener('beforeunload', event => {
  if (dirty || busy) { event.preventDefault(); event.returnValue = true; }
});

async function perform(action) {
  if (busy) return;
  busy = true;
  document.body.classList.add('processing');
  document.querySelector('.shell').inert = true;
  modal.inert = true;
  try { await action(); }
  catch (error) { notify(error.message || '操作没有完成，请重试。', true); }
  finally {
    busy = false;
    modal.inert = false;
    document.querySelector('.shell').inert = false;
    document.body.classList.remove('processing');
  }
}
function download(blob, name) {
  const link = el('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
function slug(name) {
  return name.replace(/[^\p{Letter}\p{Number}_\-]+/gu, '-').slice(0, 45) || '项目';
}
function readJsonFile(file, max) {
  p.require(file.size <= max, '所选文件超出大小限制，请选择彩宝导出的 JSON。');
  return file.text();
}
async function saveBook(afterSave) {
  const json = serializeBook(book);
  await parseBook(json);
  const name = slug(activeDetails().project);
  const filename = `私有存档-${name}-v${book.releases.length + Number(!!book.draft)}.caibao.json`;
  const request = () => download(new Blob([json], {type: 'application/json'}), filename);
  request();
  if (!dirty) {
    modal.close();
    notify('已请求下载私有存档，请保留原始文件。');
    return;
  }
  // A download request may be cancelled or denied after the click. Do not
  // discard unsaved changes just because a browser opened its save dialog.
  dialog('请确认私有存档已保存', [
    el('p', filename),
    el('p', '请检查下载记录或保存目录。存档含内部笔记和反馈，不含原件，请自行保管。', 'hint'),
  ], [
    button('重新下载', request),
    button('已保存，继续', () => {
      mark(false);
      modal.close();
      if (afterSave) afterSave();
      else notify('存档已确认。请另行保留原始文件。');
    }, 'action'),
  ]);
}
function confirmReplace(action) {
  if (!dirty) return action();
  dialog('当前更改还没有保存', [el('p', '打开其他项目会替换本页记录。可以先下载私有存档，再切换。')], [
    button('放弃更改并继续', () => { modal.close(); action(); }),
    button('先保存存档', () => perform(() => saveBook(action)), 'action'),
  ]);
}
function reset(nextBook, originals = new Map(), isDemo = false) {
  closeBridge();
  book = nextBook;
  handles = originals;
  demo = isDemo;
  $('scope-only').checked = false;
  selected = book.releases.length - 1;
  contextIndex = selected + Number(!!book.draft);
  mark(isDemo);
  $('notes').value = book.privateNotes;
  $('next-step').value = book.next;
  renderEdit();
  go(book.draft ? 'edit' : 'review');
}
$('new').onclick = () => confirmReplace(() => reset(freshBook()));
$('open').onclick = () => $('book-file').click();
$('save').onclick = () => perform(saveBook);
$('book-file').onchange = async () => {
  const [file] = $('book-file').files;
  $('book-file').value = '';
  if (!file) return;
  await perform(async () => {
    const nextBook = await parseBook(await readJsonFile(file, MAX_BOOK_BYTES));
    confirmReplace(() => {
      reset(nextBook);
      notify('已打开存档。打包时可重新选择本版原件。');
    });
  });
};
$('sample').onclick = () => confirmReplace(() => perform(async () => {
  if (demo) return reset(freshBook());
  const sample = await example();
  reset(sample.book, sample.handles, true);
  notify('示例已填入。可以导出 ZIP，解压后试着给自己发一份反馈。');
}));
$('guide').onclick = () => dialog('怎样完成一次交付', [
  el('h3', '1　整理文件'), el('p', '填写项目和验收要求，选择交给对方的原件。也可以先试用示例。'),
  el('h3', '2　分开保存'), el('p', '客户收到 ZIP 后，解压打开 HTML，选择全部原件核对，再填反馈。小文件也能直接生成含原件的单页，客户打开就能核对。私有存档留给自己。'),
  el('h3', '3　收回反馈'), el('p', '重新打开私有存档，导入客户回传的 JSON。新建下一版时，选择同名文件就能对照内容变化。'),
  el('p', '需要和客户商量额外工作时，在反馈下打开「变更与报价」。逐条确定范围，手填追加金额，预览后再发确认单。'),
  el('h3', '4　让下个模型接手'), el('p', '在接力草稿里写下一步，核对文字，再复制到你使用的模型。'),
  el('p', '文件和笔记只在本页处理。关页前保存私有存档，文件原件另行保留。指纹用于核对文件内容，反馈人身份需单独确认。', 'hint'),
], [
  ...(online ? [button('下载离线交付本', () => perform(async () => {
    const source = await portableSource();
    download(new Blob([source], {type:'text/html;charset=utf-8'}), '彩宝交付本.html');
    modal.close();
    notify('已请求下载空白离线版。当前项目请另外保存私有存档。');
  }))] : []),
  button('知道了', () => modal.close(), 'action'),
]);

async function portableSource() {
  if (!online) return blankPortable($('studio-shell').textContent, $('studio-entry').getAttribute('src'));
  // Only request the generic blank program. All personalization runs here.
  const response = await fetch('/delivery/portable', {credentials:'omit', cache:'no-store'});
  p.require(response.ok, '暂时无法取得离线版，请稍后重试。');
  return response.text();
}

function templateBrowser(custom) {
  const all = [custom, studio, ...presets].filter(Boolean);
  const source = el('select');
  source.setAttribute('aria-label', '选择验收模板');
  all.forEach((t,i) => source.add(new Option(t.name, i)));
  const preview = el('ol', '', 'preset-list'), info = el('p', '', 'minor');
  const get = () => all[Number(source.value)];
  const show = () => {
    const current = get();
    info.textContent = current.sender ? '交付方　' + current.sender : '通用清单 · 按项目约定调整各项要求';
    preview.replaceChildren(...current.checks.map(v => el('li', v)));
  };
  source.onchange = show; show();
  const use = append => perform(() => {
    book.draft = applyTemplate(book.draft, get(), append);
    modal.close(); mark(); renderEdit();
    notify('已应用「' + get().name + '」。请按本次约定调整验收要求。');
  });
  const existing = book.draft?.checks.some(v => v.trim());
  const actions = [];
  if (book.draft) {
    if (existing) actions.push(button('保留并追加', () => use(true)));
    actions.push(button(existing ? '替换现有清单' : '使用这份模板', () => use(false), 'action'));
  } else actions.push(button('新建下一版', () => {modal.close(); beginRevision(); templateBrowser(custom);}, 'action'));
  const options = el('div', '', 'button-row');
  options.append(
    button('导入模板', () => $('template-file').click(), 'text'),
    button('编辑这份模板', () => templateEditor(get()), 'text'),
    button('用当前项目制作模板', () => templateEditor(activeDetails()), 'text'),
  );
  dialog('验收模板', [source, info, preview, options, el('p',
    book.draft ? '模板只调整验收要求，交付方为空时才会填入。已选文件和其他项目信息会保留。' :
      '本版已定稿。可导出工作室专用版，也可以先新建一版再套用模板。', 'hint')], actions);
}
function labelled(title, field) {
  const label = el('label', title);
  label.append(field);
  return label;
}
function templateEditor(data) {
  const name = el('input'), sender = el('input'), checks = el('textarea');
  name.value = data.name || ''; name.maxLength = 50;
  name.placeholder = '例如，品牌网站标准交付';
  sender.value = data.sender; sender.maxLength = 60;
  checks.rows = 7; checks.value = data.checks.map(v => v.replace(/[\r\n]+/g, ' ')).join('\n');
  checks.placeholder = '一行一项，最多 16 项';
  const form = el('div', '', 'form-grid template-form');
  const list = labelled('验收要求 · 每行一项', checks);
  list.className = 'wide';
  form.append(labelled('模板名称', name), labelled('交付方（选填）', sender), list);
  const exportTemplate = asPage => perform(async () => {
    const t = makeTemplate(name.value, sender.value, checks.value.split('\n').filter(v => v.trim()));
    if (asPage) {
      const page = studioHtml(await portableSource(), t);
      download(new Blob([page], {type:'text/html;charset=utf-8'}), '彩宝交付本-' + slug(t.name) + '.html');
    } else {
      download(new Blob([JSON.stringify(t, null, 2)], {type:'application/json'}), slug(t.name) + '.template.json');
    }
    $('modal-status').hidden = true;
    hint.textContent = asPage ? '专用版已生成，请在下载目录中打开。每次新建项目都会带上这份清单。' :
      '模板已生成。可在其他交付本的「验收模板」中导入这份 JSON。';
  });
  const hint = el('p', '请删掉客户姓名和项目专属数字。仅上面三项会进入模板。专用版是自带这份模板的离线交付本，新建项目即可复用。', 'hint');
  dialog('制作工作室模板', [form, hint], [
    button('导出模板 JSON', () => exportTemplate(false)),
    button('生成专用交付本', () => exportTemplate(true), 'action'),
  ]);
  name.focus();
}
$('templates').onclick = () => templateBrowser();
$('template-file').onchange = () => {
  const [file] = $('template-file').files;
  $('template-file').value = '';
  if (file) perform(async () => templateBrowser(readTemplate(await readJsonFile(file, TEMPLATE_LIMIT))));
};

function updateSummary() {
  const data = activeDetails();
  $('project-label').textContent = (demo ? '示例 · ' : '') + (data.project.trim() || studio?.name || '新项目');
  $('preview-name').textContent = data.project.trim() || '未命名项目';
  $('preview-to').textContent = data.recipient.trim() ? '致 ' + data.recipient : '';
  $('preview-to').hidden = !data.recipient.trim();
  $('preview-files').textContent = data.files.length;
  $('format-hint').textContent = p.inlineEligible(data.files)
    ? '可发送含原件的单页或完整 ZIP。客户无需登录。'
    : total(data.files) > MAX_PACK_BYTES ? '可导出验收单，原件请单独发送。'
      : '原件、文件清单和离线验收单。客户无需登录。';
  $('preview-checks').textContent = data.checks.filter(v => v.trim()).length;
  const version = book.releases.length + Number(!!book.draft);
  $('version-label').textContent = 'V' + version;
  $('draft-label').textContent = `第 ${version} 版 · ${book.draft ? '草稿' : '已定稿'}`;
}

function renderVersions() {
  const list = $('version-list');
  list.replaceChildren();
  const current = tab === 'review' ? selected : tab === 'next' ? contextIndex : book.releases.length - Number(!book.draft);
  function version(index, text, action) {
    const item = button('V' + (index + 1), action, 'version');
    item.append(el('span', text));
    if (current === index) item.setAttribute('aria-current', 'true');
    list.append(item);
  }
  if (book.draft) version(book.releases.length, '编辑中', () => go('edit'));
  for (let i = book.releases.length - 1; i >= 0; i--) {
    const count = book.releases[i].feedback.length;
    version(i, count ? `${count} 份反馈` : '待反馈', () => {selected = i; go('review');});
  }
  const count = book.releases.reduce((n, item) => n + item.feedback.length, 0);
  $('review-count').hidden = count === 0;
  $('review-count').textContent = count;
}
function go(target) {
  if (target === 'next' && tab !== 'next') {
    contextIndex = tab === 'review' && selected >= 0 ? selected : book.releases.length - Number(!book.draft);
  }
  tab = target;
  for (const name of ['edit', 'review', 'next']) {
    $(name + '-panel').hidden = name !== tab;
    const nav = $('nav-' + name);
    if (name === tab) nav.setAttribute('aria-current', 'page');
    else nav.removeAttribute('aria-current');
  }
  if (tab === 'review') renderReview();
  if (tab === 'next') renderNext();
  renderVersions();
  window.scrollTo(0, 0);
}
for (const name of ['edit', 'review', 'next']) $('nav-' + name).onclick = () => go(name);

function fileRow(item, remove) {
  const row = el('div', '', 'file-row');
  const ext = item.name.includes('.') ? item.name.split('.').at(-1) : '';
  const info = el('div');
  info.append(el('strong', item.name), el('small', `${p.fileSize(item.bytes)} · ${item.digest.slice(0, 10)}`));
  row.append(el('span', ext.slice(0, 4) || 'FILE', 'ext'), info);
  if (item.change) {
    const badge = el('span', changeLabels[item.change], 'pill');
    badge.dataset.tone = item.change;
    row.append(badge);
  }
  if (remove) {
    const action = button('×', remove, 'remove');
    action.setAttribute('aria-label', '移除文件 ' + item.name);
    row.append(action);
  }
  return row;
}
function renderFiles() {
  const {files} = activeDetails(), editing = !!book.draft;
  const previous = book.releases.at(editing ? -1 : -2)?.envelope.manifest.files;
  const list = previous ? diffFiles(files, previous) : files;
  $('files').replaceChildren();
  for (const item of list) {
    $('files').append(fileRow(item, editing && item.change !== 'removed' ? () => {
      handles.delete(item.name);
      book.draft.files = files.filter(f => f.name !== item.name);
      mark(); renderFiles();
    } : null));
  }
  $('file-total').textContent = files.length ? `${files.length} 份 · ${p.fileSize(total(files))}` : '';
  $('drop').hidden = !editing || files.length > 0;
  $('pick-more').hidden = !editing || !files.length;
  $('files-hint').hidden = !files.length || !editing;
  const missing = files.filter(f => !handles.has(f.name)).length;
  $('files-hint').textContent = missing
    ? `有 ${missing} 份原件需要重新选择。可只导出验收单，或补齐原件后打包。`
    : '添加同名文件会更新本版内容。文件对比只显示在你的交付本里。';
  updateSummary();
}
function renderChecks(focus = -1) {
  const data = activeDetails();
  $('checks').replaceChildren();
  data.checks.forEach((text, i) => {
    const row = el('div', '', 'check');
    const input = el('textarea');
    input.rows = 1;
    input.maxLength = 280;
    input.placeholder = '例如，导出的 CSV 在 Excel 中能正常显示中文';
    input.setAttribute('aria-label', `第 ${i + 1} 条验收要求`);
    input.value = text;
    input.readOnly = !book.draft;
    input.oninput = () => {data.checks[i] = input.value; mark(); updateSummary();};
    input.onkeydown = event => {
      if (event.key !== 'Enter' || event.isComposing || event.shiftKey || !book.draft) return;
      event.preventDefault();
      if (i === data.checks.length - 1) $('add-check').click();
      else $('checks').querySelectorAll('textarea')[i + 1].focus();
    };
    row.append(el('span', String(i + 1).padStart(2, '0'), 'num'), input);
    if (book.draft && data.checks.length > 1) {
      const remove = button('×', () => {data.checks.splice(i, 1); mark(); renderChecks(Math.min(i, data.checks.length - 1));}, 'remove');
      remove.setAttribute('aria-label', `移除第 ${i + 1} 条验收要求`);
      row.append(remove);
    }
    $('checks').append(row);
    if (i === focus) input.focus();
  });
  $('add-check').hidden = !book.draft || data.checks.length >= p.MAX_CHECKS;
  updateSummary();
}
function renderEdit() {
  const data = activeDetails();
  for (const key of inputNames) {
    $(key).value = data[key];
    $(key).readOnly = !book.draft;
  }
  $('sample').hidden = !book.draft || book.releases.length > 0;
  $('sample').firstChild.textContent = demo ? '退出示例 ' : '试用示例 ';
  $('edit-title').textContent = book.draft ? '整理交付' : '本版已定稿';
  $('edit-sub').textContent = book.draft ? '把原件和验收要求打成一个包，客户打开就能核对。' : '可重新导出本版，也可新建下一版保留原始记录。';
  $('preview').firstChild.textContent = book.draft ? '预览并导出 ' : '重新导出 ';
  $('next-version').hidden = !!book.draft;
  renderFiles(); renderChecks();
}
for (const key of inputNames) $(key).oninput = () => {
  if (!book.draft) return;
  book.draft[key] = $(key).value;
  mark(); updateSummary();
};
$('add-check').onclick = () => {
  if (!book.draft || book.draft.checks.length >= p.MAX_CHECKS) return;
  book.draft.checks.push('');
  mark(); renderChecks(book.draft.checks.length - 1);
};
function receiveFiles(list) {
  if (!list.length || !book.draft) return;
  perform(async () => {
    notify('正在本机读取文件…');
    const current = book.draft.files;
    const result = await addFiles(current, list);
    const replaced = result.files.filter(f => current.some(old => old.name === f.name && old.digest !== f.digest));
    const accept = () => {
      modal.close();
      book.draft.files = result.files;
      for (const [name, file] of result.handles) handles.set(name, file);
      mark(); renderFiles();
      notify(`已核对 ${list.length} 份原件。`);
    };
    if (replaced.length) {
      dialog('同名文件内容有变化', [el('p', '以下文件会替换当前草稿中的内容，已定稿版本保持不变。'),
        ...replaced.map(f => fileRow(f))], [button('取消', () => modal.close()), button('更新草稿', accept, 'action')]);
    } else accept();
  });
}
$('pick-more').onclick = $('drop').onclick = () => $('originals').click();
$('originals').onchange = () => {
  const picked = [...$('originals').files];
  $('originals').value = '';
  receiveFiles(picked);
};
document.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  if (tab === 'edit' && book.draft && !modal.open) $('drop').classList.add('over');
});
document.addEventListener('dragleave', () => $('drop').classList.remove('over'));
document.addEventListener('drop', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  $('drop').classList.remove('over');
  if (tab === 'edit' && book.draft && !modal.open) receiveFiles([...event.dataTransfer.files]);
});

async function exportRelease(row, mode, originals = handles, candidate = null) {
  const {manifest, digest} = row.envelope;
  const name = `${slug(manifest.project)}-v${manifest.version}-${digest.slice(0, 8)}`;
  const zipped = mode === 'zip', inline = mode === 'inline';
  notify(zipped || inline ? '正在重新核对原件并打包…' : '正在制作验收单…');
  const page = await reviewPage(row.envelope, inline ? originals : null);
  const artifact = zipped ? await deliveryZip(row.envelope, originals, page)
    : new Blob([page], {type: 'text/html;charset=utf-8'});
  // Do not lock a draft if a file cannot be read, or if the archive is already full.
  if (candidate) await parseBook(serializeBook(candidate));
  download(artifact, name + (zipped ? '.zip' : inline ? '-含原件验收单.html' : '-验收单.html'));
  if (candidate) {
    book = candidate;
    selected = book.releases.length - 1;
    mark();
    renderEdit();
    go('review');
  }
  const details = zipped
    ? '把下载的 ZIP 发给客户，提醒对方先解压，再打开「01-验收单.html」核对全部原件。'
    : inline ? '只需发送「含原件验收单.html」。客户用浏览器打开后即可核对、预览或保存随单原件。'
    : '验收单不含原件。把 HTML 和本版原件一起发给客户。';
  dialog(`第 ${manifest.version} 版已生成`, [
    el('p', details),
    el('p', '请对方发回下载的反馈 JSON。你可以在「收反馈」中导入，或粘贴完整反馈。'),
    el('p', '私有存档是下次继续工作的依据，含内部笔记和反馈，请单独保管。', 'hint'),
  ], [
    button('返回', () => modal.close()),
    button('保存私有存档', () => perform(saveBook), 'action'),
  ]);
}
function preview(index) {
  perform(async () => {
    const candidate = index === null ? await sealDraft(book) : null;
    const row = candidate ? candidate.releases.at(-1) : book.releases[index];
    const m = row.envelope.manifest;
    const list = el('ol');
    for (const check of m.checks) list.append(el('li', check));
    const missing = m.files.some(file => !handles.has(file.name)
      || activeDetails().files.find(f => f.name === file.name)?.digest !== file.digest);
    const sizeOK = total(m.files) <= MAX_PACK_BYTES;
    const actions = [button('仅导出验收单', () => perform(() => exportRelease(row, 'review', handles, candidate)))];
    const canEmbed = p.inlineEligible(m.files);
    const note = candidate ? '导出会固定本版的文件与要求。之后可新建下一版。' : '再次下载的验收单仍对应原版清单。';
    if (sizeOK && !missing) {
      if (canEmbed) actions.push(button('单页含原件', () =>
        perform(() => exportRelease(row, 'inline', handles, candidate))));
      actions.push(button(`导出 ZIP · ${p.fileSize(total(m.files))} 原件`, () =>
        perform(() => exportRelease(row, 'zip', handles, candidate)), 'action'));
    } else if (sizeOK) {
      const pick = el('input');
      pick.type = 'file'; pick.multiple = true; pick.hidden = true;
      let mode = 'zip';
      const attach = choice => {mode = choice; pick.click();};
      pick.onchange = () => {
        const selectedFiles = [...pick.files];
        pick.value = '';
        if (!selectedFiles.length) return;
        perform(async () => {
          const originals = new Map(selectedFiles.map(f => [f.name.normalize('NFC'), f]));
          p.require(originals.size === selectedFiles.length && originals.size === m.files.length,
            '请仅选中本版清单中的全部原件，文件名不能重复。');
          await exportRelease(row, mode, originals, candidate);
          if (row === book.releases.at(-1) && !book.draft) handles = originals;
        });
      };
      actions.push(pick);
      if (canEmbed) actions.push(button('选原件做单页', () => attach('inline')));
      actions.push(button('重新选择原件并打包', () => attach('zip'), 'action'));
    }
    const content = [
      el('h3', m.project), el('p', [m.sender, m.recipient].filter(Boolean).join(' → ')),
      el('p', m.summary), el('h3', '交付文件'), ...m.files.map(item => fileRow(item)),
      el('h3', '验收要求'), list,
      el('p', note + (sizeOK ? '' : ' 原件合计超过 256 MB，请单独发送。')
        + (canEmbed ? ' 单页含原件可免解压核对。' : '')
        + ' 附带原件时会包含文件的全部内容及原有元数据，请检查后再外发。', 'hint'),
    ];
    dialog(`客户可见内容 · V${m.version}`, content, actions);
  });
}
$('preview').onclick = () => preview(book.draft ? null : book.releases.length - 1);
$('repeat').onclick = () => preview(selected);
function beginRevision() {
  if (book.draft) { go('edit'); return; }
  book = startRevision(book);
  mark(); renderEdit(); go('edit');
  $('summary').focus();
  notify('已沿用上一版文件和要求。新增同名文件可替换原件，旧版记录会保留。');
}
$('revise').onclick = $('next-version').onclick = () => perform(beginRevision);

function versions(select, active, allowDraft) {
  select.replaceChildren();
  if (allowDraft && book.draft) select.add(new Option(`V${book.releases.length + 1} · 当前草稿`, book.releases.length));
  for (let i = book.releases.length - 1; i >= 0; i--) {
    const row = book.releases[i];
    select.add(new Option(`V${i + 1} · ${row.feedback.length} 份反馈`, i));
  }
  select.hidden = !select.options.length;
  select.value = String(active);
}
function renderReview() {
  versions($('review-version'), selected, false);
  const row = book.releases[selected];
  const summary = $('review-summary'), list = $('feedback-list');
  summary.replaceChildren(); list.replaceChildren(); $('release-files').replaceChildren();
  for (const id of ['import-reply', 'repeat', 'feedback-next']) $(id).disabled = !row;
  $('revise').textContent = book.draft ? '继续编辑草稿' : '新建下一版';
  if (!row) {
    summary.append(el('p', '当前还没有定稿版本。打开已有的私有存档，或先整理一次交付。', 'empty'),
      button('打开私有存档', () => $('book-file').click()));
    $('release-hint').textContent = '导出后，这里会保留每版的文件清单。';
    return;
  }
  const {manifest: m, digest} = row.envelope;
  if (!book.draft && selected !== book.releases.length - 1) {
    $('revise').textContent = '从最新一版 V' + book.releases.length + ' 新建';
  }
  summary.append(el('h3', m.project),
    el('p', `V${m.version} · ${when(m.issuedAt)} · ${digest.slice(0, 12)}`, 'minor'));
  if (m.summary) summary.append(el('p', m.summary));
  const before = book.releases[selected - 1]?.envelope.manifest.files;
  const changes = before ? diffFiles(m.files, before) : m.files;
  for (const file of changes) $('release-files').append(fileRow(file));
  $('release-hint').textContent = selected === 0 ? '首次交付' : `文件变化对比 V${selected}，移除的文件不在本版包内。`;
  if (!row.feedback.length) {
    const empty = el('div', '', 'empty');
    empty.append(el('h3', '等待对方的反馈'), el('p', '请客户打开验收单，核对文件、逐项选择结果，再下载反馈 JSON 发给你。'),
      button('导入或粘贴反馈', importDialog));
    list.append(empty);
    const checks = el('ol');
    for (const check of m.checks) checks.append(el('li', check));
    list.append(checks);
  }
  for (const reply of [...row.feedback].reverse()) {
    const card = el('article', '', 'reply');
    const line = el('div', '', 'section-title');
    const verdict = p.verdict(reply);
    const status = el('span', p.decisions[verdict], 'pill');
    status.dataset.tone = verdict;
    line.append(el('h3', reply.reviewer), status);
    card.append(line, el('div', when(reply.at) + ' · 反馈人填写的记录', 'minor'));
    const notMatched = m.files.flatMap((file, i) =>
      reply.files[i] === 'match' ? [] : [file.name + '（' + p.labels[reply.files[i]] + '）']);
    card.append(el('p', notMatched.length ? '需要核对　' + notMatched.join('、') : '反馈记录显示所有原件一致。'));
    reply.results.forEach(({decision, note}, i) => {
      const check = el('div', '', 'review-check');
      const pill = el('span', p.decisions[decision], 'pill');
      pill.dataset.tone = decision;
      const text = el('div', m.checks[i]);
      if (note) text.append(el('em', note));
      check.append(pill, text);
      card.append(check);
    });
    if (reply.comment) card.append(el('p', '整体反馈　' + reply.comment));
    const changes = book.changes?.find(c => c.replyId === reply.id);
    if (changes || verdict !== 'pass' || reply.comment || reply.results.some(v => v.note)) {
      const actions = el('div', '', 'button-row');
      if (changes) actions.append(el('span', responseSummary(changes), 'minor'));
      actions.append(button(changes ? '查看变更单' : '变更与报价', () => changes ?
        perform(() => previewChanges(row, reply, changes)) : editChanges(row, reply)));
      card.append(actions);
    }
    list.append(card);
  }
}
function editChanges(row, reply, saved = suggestChanges(reply)) {
  const container = el('div'), timing = el('textarea');
  const amount = el('strong', '', 'fee-total');
  amount.setAttribute('aria-live','polite');
  timing.rows = 2; timing.maxLength = 480; timing.value = saved.timing;
  timing.placeholder = '例如，范围确认后 3 个工作日交付测试版';
  const editors = [];
  const add = button('＋ 添加变更项', () => addItem({description:'',scope:'ask',fen:0}), 'text');
  const totalBar = el('div', '', 'section-title');
  totalBar.append(add, amount);
  const update = () => {
    add.disabled = editors.length >= MAX_ITEMS;
    editors.forEach((entry,i) => {
      entry.label.textContent = '变更 ' + (i+1);
      entry.remove.hidden = editors.length === 1;
    });
    try {
      const sum = editors.reduce((n, e) => n + e.fee(), 0);
      amount.textContent = '合计 ¥' + yuan(sum);
    } catch {amount.textContent = '请补全金额';}
  };
  function addItem(item) {
    if (editors.length >= MAX_ITEMS) return;
    const block = el('div', '', 'change-line');
    const header = el('div', '', 'section-title');
    const label = el('b'), description = el('textarea'), scope = el('select'), price = el('input');
    description.rows = 2; description.maxLength = 600; description.value = item.description;
    description.setAttribute('aria-label', '变更内容');
    description.placeholder = '写清要交付的具体内容';
    for (const [key,text] of Object.entries(scopes)) scope.add(new Option(text,key));
    scope.value = item.scope;
    price.inputMode = 'decimal'; price.maxLength = 10; price.placeholder = '0.00';
    price.value = item.fen ? yuan(item.fen) : '';
    const fee = () => scope.value === 'extra' ? parseFee(price.value) : 0;
    const priceField = labelled('追加金额（元）', price);
    priceField.hidden = item.scope !== 'extra';
    const remove = button('×', () => {
      if (editors.length <= 1) return;
      editors.splice(editors.indexOf(editor),1); block.remove(); update();
    }, 'remove');
    remove.setAttribute('aria-label','移除变更项');
    const editor = {label, remove, fee, read() {
      const text = description.value.trim();
      if (!text) {description.focus(); throw new Error('请填写变更内容。');}
      try {return {description:text, scope:scope.value, fen:fee()};}
      catch (error) {price.focus(); throw error;}
    }};
    editors.push(editor);
    scope.onchange = () => {priceField.hidden = scope.value !== 'extra'; update();};
    price.oninput = update;
    header.append(label,remove);
    const grid = el('div','','form-grid');
    grid.append(labelled('处理方式',scope),priceField);
    block.append(header,description,grid);
    container.append(block); update();
    if (modal.open) description.focus();
  }
  for (const item of saved.items) addItem(item);
  const save = () => perform(async () => {
    const changes = {replyId:reply.id, items:editors.map(e => e.read()), timing:timing.value.trim()};
    if (saved.response) {
      const updated = await changeDocument(row, changes);
      if (updated.id === saved.response.docId) changes.response = saved.response;
      else {
        return dialog('变更内容已调整', [
          el('p','新版本会替换当前报价并清除关联的回复登记。请先保留原来的确认单和私有存档。'),
        ], [
          button('保留原报价', () => modal.close()),
          button('替换并清除原回复', () => perform(() => commit(changes)), 'action'),
        ]);
      }
    }
    await commit(changes);
  });
  async function commit(changes) {
    const nextBook = withChanges(book,changes);
    serializeBook(nextBook);
    book = nextBook; mark(); renderReview();
    await previewChanges(row, reply, changes);
  }
  dialog('变更与报价 · V' + row.envelope.manifest.version, [
    el('p', '已带入标为「需修改」的意见。请逐项改写成对外说明，确认范围和费用。草稿仅在保存并预览后记入项目。', 'hint'),
    container, totalBar, labelled('交付安排（选填）',timing),
  ], [button('取消', () => modal.close()), button('保存并预览', save, 'action')]);
}

async function previewChanges(row, reply, changes) {
  const doc = await changeDocument(row, changes);
  const copy = async () => {
    try {await navigator.clipboard.writeText(doc.text); hint.textContent = '已复制，请核对后再发给对方。';}
    catch {
      const range = document.createRange(); range.selectNodeContents(content);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      hint.textContent = '已选中确认单，请手动复制。';
    }
  };
  const publish = () => {
    const filename = `变更确认单-${slug(doc.project)}-V${row.envelope.manifest.version}-${doc.id.slice(0,10)}.html`;
    download(new Blob([changePage(doc)],{type:'text/html;charset=utf-8'}), filename);
    hint.textContent = '已生成确认单。请单独发给对方核对，再保存更新后的私有存档。';
  };
  const content = el('p',doc.text,'quote-text');
  const hint = el('p', '以上是客户可见内容。报价尚待对方确认。关闭项目之前请保存私有存档。', 'hint');
  dialog('预览变更确认单', [content,hint], [
    button('继续编辑', () => editChanges(row, reply, changes)),
    button(changes.response ? '查看客户回复' : '登记客户回复', () => recordResponse(row, reply, changes, doc.id)),
    button('复制给客户', copy), button('下载确认单', publish,'action'),
  ]);
}

function recordResponse(row, reply, changes, docId) {
  const entries = changes.items.map((item,i) => {
    const block = el('div','','change-line');
    const choice = el('select');
    for (const [key,value] of Object.entries(responses)) {
      if (key !== 'agreed' || item.scope !== 'ask') choice.add(new Option(value,key));
    }
    choice.value = changes.response?.decisions[i] || 'waiting';
    const fee = item.scope === 'extra' ? ' · ¥' + yuan(item.fen) : '';
    block.append(el('p', (i+1) + '. ' + item.description), labelled(scopes[item.scope]+fee,choice));
    return {block, choice};
  });
  const source = el('textarea');
  source.rows = 3; source.maxLength = 600; source.value = changes.response?.source || '';
  source.placeholder = '写明何时、谁、通过什么渠道确认了哪些项，原消息另行保管。';
  const save = () => perform(async () => {
    const record = {docId, source:source.value.trim(), decisions:entries.map(e => e.choice.value)};
    const updated = {...changes, response:record};
    const nextBook = withChanges(book,updated);
    serializeBook(nextBook);
    book = nextBook; mark(); renderReview(); modal.close();
    notify('已登记客户回复，请保存更新后的私有存档。');
  });
  dialog('登记客户回复 · ' + docId.slice(0,10), [
    el('p','请对照客户回复逐项登记。接力草稿只引用变更内容和处理决定。回复依据保存在私有存档中。','hint'),
    ...entries.map(e => e.block), labelled('回复依据',source),
  ], [button('返回', () => perform(() => previewChanges(row,reply,changes))),button('保存登记',save,'action')]);
}

$('review-version').onchange = () => {
  selected = Number($('review-version').value);
  renderReview(); renderVersions();
};
function ingest(text) {
  p.require(text.length <= 256 * 1024, '反馈文件超过 256 KB。');
  let reply;
  try { reply = JSON.parse(text.trim()); }
  catch { throw new Error('无法读取反馈，请提供对方下载的 JSON 或完整的反馈文字。'); }
  const result = addFeedback(book, reply);
  book = result.book;
  selected = result.index;
  modal.close(); mark(); go('review');
  notify(`已将反馈归入 V${selected + 1}。请保存更新后的私有存档。`);
}
function importDialog() {
  const pasted = el('textarea');
  pasted.rows = 5; pasted.maxLength = 256 * 1024;
  pasted.setAttribute('aria-label', '客户反馈 JSON');
  pasted.placeholder = '也可以将完整的反馈文字粘贴到这里';
  dialog('导入客户反馈', [
    el('p', '反馈按清单指纹归入对应版本。请先核实反馈人的身份。'),
    button('选择反馈 JSON 文件', () => $('reply-file').click()), pasted,
  ], [button('导入粘贴的反馈', () => perform(() => ingest(pasted.value)), 'action')]);
}
$('import-reply').onclick = importDialog;
$('reply-file').onchange = async () => {
  const [file] = $('reply-file').files;
  $('reply-file').value = '';
  if (file) await perform(async () => ingest(await readJsonFile(file, 256 * 1024)));
};
$('feedback-next').onclick = () => go('next');

function renderNext() {
  versions($('brief-version'), contextIndex, true);
  $('scope-options').hidden = !book.changes?.length;
  const minimal = $('scope-only').checked;
  const scope = minimal ? confirmedHandoff(book,contextIndex) : null;
  const text = minimal ? scope.text : handoffText(book, contextIndex);
  if (bridge && $('prompt').value !== text) closeBridge();
  $('scope-hint').textContent = scope?.reason || (minimal
    ? `共 ${scope.count} 项。仅包含参考编号、同意的描述和下一步，请检查手写内容。`
    : '勾选后省略项目名称、反馈原文、文件清单和工作笔记。');
  $('copy-prompt').disabled = $('to-companion').disabled = !text;
  $('prompt').value = text;
  $('prompt').placeholder = scope?.reason || '';
  $('length').textContent = text.length + ' / 4000';
  $('truncated').hidden = !text.endsWith('【内容有截断，请查看原始记录后再处理。】');
}
$('scope-only').onchange = renderNext;
$('brief-version').onchange = () => {
  contextIndex = Number($('brief-version').value);
  renderVersions(); renderNext();
};
$('next-step').oninput = () => { book.next = $('next-step').value; mark(); renderNext(); };
$('notes').oninput = () => { book.privateNotes = $('notes').value; mark(); renderNext(); };
$('copy-prompt').onclick = async () => {
  if (!$('prompt').value) return;
  try {
    await navigator.clipboard.writeText($('prompt').value);
    notify('已复制接力草稿。');
  } catch {
    $('prompt').select();
    notify('浏览器未允许直接复制，请复制已选中的草稿。');
  }
};

// Server features are explicit reads. No private file, notebook or customer
// feedback is uploaded, including when passing a draft between local tabs.
async function getPrivate(path) {
  p.require(online, '离线版可以复制草稿到任意模型。');
  const headers = book.taskOwner ? {'X-CaiBao-Account': book.taskOwner} : {};
  const request = () => fetch('/api/v1' + path, {credentials: 'same-origin', cache: 'no-store', headers});
  let response = await request();
  if (response.status === 401) {
    const refresh = await fetch('/api/v1/auth/refresh', {method: 'POST', credentials: 'same-origin'});
    if (refresh.ok) response = await request();
  }
  const owner = response.headers.get('X-CaiBao-Account');
  p.require(response.status !== 409 && (!response.ok || !book.taskOwner || owner === book.taskOwner),
    '彩宝账号已切换，请使用导入任务时的账号。');
  if (response.status === 401) {
    const error = new Error('请在同一浏览器登录彩宝，再选择任务。');
    error.status = 401;
    throw error;
  }
  if (!response.ok) throw new Error('未能读取彩宝任务，请稍后重试。');
  p.require(/^[0-9a-f]{64}$/.test(owner), '无法核对彩宝账号，请更新服务后重试。');
  return {owner, value: await response.json()};
}

function selectTask(runId = '') {
  perform(async () => {
    let result;
    try {
      result = await getPrivate('/companion/handoffs' + (runId ? '?run_id=' + encodeURIComponent(runId) : ''));
    } catch (error) {
      if (error.status !== 401) throw error;
      // A native shell and the default browser can have separate cookie jars.
      // Preserve the requested run only in this closure, not in the login URL.
      dialog('在这个浏览器里登录彩宝', [
        el('p', '桌宠和浏览器的登录状态可能不同。请用原任务的账号登录，完成后回到这个窗口继续。'),
        el('p', '当前项目会留在本页。登录时无需上传原件或私有存档。', 'hint'),
      ], [
        button('打开登录页 ↗', () => window.open('/companion#login','_blank','noopener')),
        button('我已登录，继续', () => {modal.close(); selectTask(runId);}, 'action'),
      ]);
      return;
    }
    const {owner, value: rows} = result;
    p.require(rows.length, '没有可用的任务记录。请确认当前登录账号和会话状态。');
    const select = el('select');
    select.setAttribute('aria-label', '彩宝的任务记录');
    for (const [i, row] of rows.entries()) select.add(new Option(`${row.task.slice(0, 65)} · ${row.backend || '未记录后端'}`, i));
    const draft = el('textarea');
    draft.rows = 10; draft.maxLength = 6000;
    draft.setAttribute('aria-label', '准备加入的任务摘要');
    const refresh = () => {draft.value = briefText(rows[Number(select.value)]);};
    select.onchange = refresh; refresh();
    const add = () => {
      const value = [book.privateNotes, draft.value.trim()].filter(Boolean).join('\n\n');
      p.string(value, 6000, '工作笔记', true);
      book.taskOwner = owner;
      book.privateNotes = value; $('notes').value = value;
      mark(); renderNext(); modal.close();
    };
    dialog('加入任务摘要', [select, draft,
      el('p', '可先删改不需要的内容。摘要只进私有笔记，计划标记来自模型。', 'hint')],
    [button('取消', () => modal.close()), button('加入工作笔记', () => perform(add), 'action')]);
  });
}
$('connect').onclick = () => selectTask();

// Open the companion during the user gesture. A random single-use channel
// transfers the frozen preview only after both tabs report the same user.
let bridge = null;
function closeBridge() {
  if (!bridge) return;
  clearTimeout(bridge.timeout);
  bridge.channel.close();
  bridge = null;
}
$('to-companion').onclick = () => {
  if (!$('prompt').value) return;
  if (!online || !window.BroadcastChannel || !crypto.randomUUID) {
    notify('当前环境不支持页面接力，请使用复制草稿。', true);
    return;
  }
  closeBridge();
  const token = crypto.randomUUID();
  const channel = new BroadcastChannel('caibao.draft.' + token);
  const text = $('prompt').value;
  const current = {channel, timeout: setTimeout(() => {
    closeBridge(); notify('没有收到彩宝确认。请检查登录和弹窗设置，或复制草稿。', true);
  }, 90000)};
  bridge = current;
  let sent = false;
  channel.onmessage = async ({data}) => {
    if (current !== bridge) return;
    if (data?.type === 'ready' && !sent) {
      sent = true;
      try {
        const {owner} = await getPrivate('/auth/me');
        if (current !== bridge) return;
        if (owner !== data.owner) throw new Error('彩宝账号已切换，请确认当前账号。');
        channel.postMessage({type: 'draft', owner, text});
      } catch (error) {
        if (current === bridge) {closeBridge(); notify(error.message, true);}
      }
    } else if (data?.type === 'received' || data?.type === 'blocked') {
      closeBridge();
      notify(data.type === 'received' ? '已放入彩宝输入框，尚未发送。' : '原对话正在处理任务或已有草稿，请直接复制。');
    }
  };
  if (window.caibaoDesktop === 'windows') window.chrome.webview.postMessage('compose:' + token);
  else window.open('/companion#delivery=' + token, '_blank', 'noopener');
  notify('请在新标签页核对输入框，草稿不会自动发送。');
};
window.addEventListener('pagehide', closeBridge);
reset(book);
if (startupError) notify('工作室模板没有载入。' + startupError, true);
const target = online && new URLSearchParams(location.hash.slice(1)).get('run');
if (target && /^[a-zA-Z0-9_-]{1,36}$/.test(target)) {
  history.replaceState(null, '', location.pathname + location.search);
  go('next'); selectTask(target);
}

import {createProtocol, protocol as p} from './protocol.mjs';
import {packInline} from './archive.mjs';
import {createInlineReview} from './inline-review.mjs';

// Render only text nodes from the manifest. This function and createProtocol
// travel with the recipient's HTML, without any dependency on a running service.
async function mountReview(api, withAttachments) {
  const $ = id => document.getElementById(id);
  const node = (tag, text, className = '') => {
    const el = document.createElement(tag);
    el.textContent = text;
    el.className = className;
    return el;
  };
  const say = (text, error = false) => {
    $('status').textContent = text;
    $('status').classList.toggle('error', error);
  };
  let envelope;
  try {
    envelope = JSON.parse($('manifest').textContent);
    await api.checkEnvelope(envelope);
  } catch (error) {
    $('loading').textContent = '无法打开验收单。' + error.message;
    return;
  }
  const {manifest, digest} = envelope;
  document.title = manifest.project + ' · 验收单';
  $('project').textContent = manifest.project;
  $('version').textContent = '第 ' + manifest.version + ' 版';
  $('sender').textContent = manifest.sender || '交付验收';
  $('from').textContent = manifest.recipient ? '致 ' + manifest.recipient + '　·　' : '';
  $('date').textContent = new Date(manifest.issuedAt).toLocaleDateString('zh-CN');
  $('fingerprint').textContent = digest;
  $('summary').textContent = manifest.summary;
  $('summary').hidden = !manifest.summary;
  $('file-count').textContent = manifest.files.length + ' 份';
  $('check-count').textContent = manifest.checks.length + ' 项';
  $('loading').hidden = true;
  $('page').hidden = false;
  $('print').onclick = () => window.print();

  const badges = manifest.files.map(item => {
    const li = document.createElement('li');
    const info = document.createElement('div');
    info.append(node('strong', item.name), node('small', api.fileSize(item.bytes)));
    const details = document.createElement('details');
    details.append(node('summary', '查看文件指纹'), node('code', item.digest));
    info.append(details);
    const state = node('span', '待核对', 'badge');
    li.append(info, state);
    $('files').append(li);
    return state;
  });
  const controls = manifest.checks.map((text, index) => {
    const group = document.createElement('fieldset');
    group.append(node('legend', (index + 1) + '. ' + text));
    const choices = node('div', '', 'choices');
    const radios = {};
    for (const [key, label] of Object.entries(api.decisions)) {
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'decision-' + index;
      input.value = key;
      input.checked = key === 'open';
      input.disabled = key === 'pass';
      const option = document.createElement('label');
      option.append(input, node('span', label));
      choices.append(option);
      radios[key] = input;
    }
    const note = document.createElement('textarea');
    note.rows = 2;
    note.maxLength = 600;
    note.placeholder = '写下具体建议，选择「需修改」时必填';
    note.setAttribute('aria-label', '第 ' + (index + 1) + ' 项意见');
    group.append(choices, note);
    $('checks').append(group);
    return {radios, note};
  });

  let files = badges.map(() => 'missing'), cached = null, unsaved = false;
  window.addEventListener('beforeunload', event => {
    if (unsaved) {event.preventDefault(); event.returnValue = true;}
  });
  function invalidate() {
    cached = null;
    unsaved = true;
    say('');
  }
  function updateFiles(results) {
    files = results;
    const ok = files.every(v => v === 'match');
    badges.forEach((badge, i) => {
      badge.textContent = api.labels[files[i]];
      badge.dataset.state = files[i];
    });
    for (const {radios} of controls) {
      if (radios.pass.checked && !ok) radios.open.checked = true;
      radios.pass.disabled = !ok;
    }
    $('verify-result').classList.toggle('ok', ok);
    $('verify-result').textContent = ok
      ? '所有文件一致。请打开原件检查内容，再逐项选择验收结果。'
      : '一次选中全部原件。核对一致后可标记通过，也可以直接提出修改意见。';
  }
  $('page').addEventListener('input', invalidate);
  $('pick').onclick = () => $('originals').click();
  $('originals').onchange = async () => {
    const list = [...$('originals').files];
    $('originals').value = '';
    if (!list.length) return;
    invalidate();
    $('pick').disabled = $('download').disabled = $('copy').disabled = true;
    $('verify-result').textContent = '正在本地核对…';
    try {
      const {results, extra} = await api.compare(manifest.files, list);
      updateFiles(results);
      if (extra) $('verify-result').textContent += ' 已忽略 ' + extra + ' 份清单之外的文件。';
    } catch (error) {
      updateFiles(badges.map(() => 'missing'));
      $('verify-result').textContent = '核对失败。' + error.message;
    } finally {
      $('pick').disabled = $('download').disabled = $('copy').disabled = false;
    }
  };
  function feedback() {
    if (cached) return cached;
    if (!$('reviewer').value.trim()) {
      $('reviewer').focus();
      throw new Error('请填入反馈人称呼。');
    }
    const results = controls.map(({radios, note}, i) => {
      const decision = Object.keys(radios).find(key => radios[key].checked);
      if (decision === 'revise' && !note.value.trim()) {
        note.focus();
        throw new Error('请填写第 ' + (i + 1) + ' 项的修改意见。');
      }
      return {decision, note: note.value.trim()};
    });
    const reply = {
      format: 'caibao.feedback.v1', id: crypto.randomUUID(), manifestDigest: digest,
      reviewer: $('reviewer').value.trim(), at: new Date().toISOString(),
      files, results, comment: $('comment').value.trim(),
    };
    api.validateFeedback(reply, envelope);
    cached = JSON.stringify(reply, null, 2);
    return cached;
  }
  $('download').onclick = () => {
    try {
      const blob = new Blob([feedback()], {type: 'application/json'});
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = '反馈-v' + manifest.version + '-' + digest.slice(0, 8) + '.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      unsaved = false;
      say('请检查下载记录，将反馈 JSON 发回交付人。');
    } catch (error) { say(error.message, true); }
  };
  $('copy').onclick = async () => {
    try {
      const text = feedback();
      try {
        await navigator.clipboard.writeText(text);
        if (text === cached) unsaved = false;
        say('已复制反馈。请把完整内容粘贴给交付人。');
      } catch {
        $('manual').hidden = false;
        $('manual').value = text;
        $('manual').select();
        say('浏览器未允许直接复制。请复制下方选中的全部文字。');
      }
    } catch (error) { say(error.message, true); }
  };
  $('page').addEventListener('input', () => {
    $('manual').value = '';
    $('manual').hidden = true;
  });
  updateFiles(files);
  if (withAttachments) {
    $('pick').hidden = true;
    $('verify-result').textContent = '正在核对随单原件…';
    $('download').disabled = $('copy').disabled = true;
    try {
      const assets = withAttachments(api);
      const entries = await assets.unpack(manifest.files,JSON.parse($('attachments').textContent));
      assets.attach(entries,$('files'));
      updateFiles(entries.map(() => 'match'));
      $('verify-result').textContent = '随单原件与清单一致。请查看内容后逐项反馈。';
    } catch {
      updateFiles(manifest.files.map(() => 'changed'));
      $('verify-result').textContent = '随单原件核对失败，请联系交付人重发。仍可提出修改意见。';
      $('verify-result').classList.add('error');
    } finally {
      $('download').disabled = $('copy').disabled = false;
    }
  }
}

const css = `
:root{font:16px/1.65 system-ui,"Microsoft YaHei",sans-serif;color:#193e36;background:#f2f5f0}
*{box-sizing:border-box}body{margin:0}main,#loading{max-width:760px;margin:34px auto;padding:38px 48px;background:#fff;border:1px solid #dce5dc;border-radius:18px}
[hidden]{display:none!important}h1,h2,p,ul,fieldset{margin:0}main{overflow-wrap:anywhere}header,.line,li,.actions{display:flex;justify-content:space-between;align-items:center;gap:14px}
header{color:#247561;font-size:14px;font-weight:700;letter-spacing:.05em}h1{font-size:32px;letter-spacing:-.035em;line-height:1.3;margin:27px 0 8px}
h2{font-size:19px;letter-spacing:-.01em}.line{margin-bottom:14px}.line span,.meta,small,summary,#verify-result,footer{color:#61766c;font-size:13px}
section,footer{border-top:1px solid #dce5dc;margin-top:24px;padding-top:24px}
#version,.badge{border-radius:6px;background:#f0f3eb;color:#546853;font-size:13px;white-space:nowrap;padding:4px 10px}
#summary{white-space:pre-wrap;font-size:15px;margin-top:20px;padding:16px 20px;background:#f4f8f2;border-radius:10px}
ul{list-style:none;padding:0}li{padding:12px 0;border-bottom:1px dashed #e6eae4}li>div{min-width:0}small{margin-left:10px}
summary{cursor:pointer}code{display:block;font:12px/1.6 ui-monospace,monospace;word-break:break-all}#verify-result.ok{color:#11715b}
.badge[data-state=match]{background:#d5f4e8;color:#11634d}.badge[data-state=changed],.error{color:#973a23;background:#fff0ea}
button,input,textarea{font:inherit;color:inherit}button{cursor:pointer;border:1px solid #abc7bd;background:#f7fbf7;font-weight:600;font-size:14px;padding:9px 16px;border-radius:9px}
button:hover{background:#e5f4ed}button:disabled{opacity:.55;cursor:wait}button.primary{background:#175d50;color:white;border-color:#175d50}
#pick{margin:18px 0 8px}fieldset{border:0;padding:0;min-width:0;margin:18px 0}legend{font-weight:600;max-width:100%;padding:0}
.choices{display:flex;gap:16px;margin:10px 0;flex-wrap:wrap;font-size:14px}.choices label{display:flex;align-items:center;cursor:pointer;gap:5px}
input[type=radio]{accent-color:#125942;margin:0;width:16px;height:16px}input:disabled+span{color:#86958c}
textarea,input[type=text]{width:100%;border:1px solid #cddbd2;background:#fffeff;border-radius:9px;padding:10px 13px;font-size:15px;resize:vertical}
textarea{display:block}label.note{display:block;font-size:14px;font-weight:600;margin:15px 0 7px}.actions{justify-content:flex-start;margin:16px 0 8px;flex-wrap:wrap}
#status{font-size:14px;font-weight:600;white-space:pre-wrap}#manual{font:12px/1.4 monospace}footer details{margin-top:8px}
.asset-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.asset-actions button{font-size:13px;padding:5px 11px}
#files+#originals+#pick[hidden]+#verify-result{margin-top:12px}
dialog{padding:24px;border:1px solid #d3e4d6;border-radius:16px;width:min(810px,calc(100% - 22px));color:inherit}
dialog::backdrop{background:#072b2480}dialog h2{overflow-wrap:anywhere}#reader-info{font-size:14px;color:#547568}
#reader-content{overflow:auto;max-height:58vh;margin:14px 0}#reader-content img{max-width:100%;height:auto;display:block;margin:auto}
table{border-spacing:0;min-width:100%;text-align:left;font-size:14px}th,td{padding:9px 14px;white-space:pre-wrap;min-width:80px;overflow-wrap:anywhere;border-bottom:1px solid #e2ebe4}
th{background:#ecf6ee;position:sticky;top:0}pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px}
:focus-visible{outline:3px solid #79bcaa;outline-offset:3px}
@media(max-width:760px){main,#loading{margin:0;border:0;border-radius:0;padding:22px}h1{font-size:27px}.choices{gap:12px}}
@media print{body,:root{background:white}main{margin:0;padding:0;border:0;max-width:none}button,#status,#manual,#verify-result,.actions{display:none}li,fieldset{break-inside:avoid}textarea{field-sizing:content;overflow:visible}label:has(input[type=radio]:not(:checked)){display:none}}
`;

export async function reviewPage(envelope, originals = null) {
  await p.checkEnvelope(envelope);
  const inline = originals ? await packInline(envelope, originals) : null;
  const reader = inline ? `<dialog id="reader" aria-labelledby="reader-name">
    <div class="line"><h2 id="reader-name"></h2><button id="close-reader">关闭</button></div>
    <p id="reader-info" role="status"></p><div id="reader-content"></div>
    <button id="save-reader" class="primary">保存原件</button></dialog>
    <script type="application/json" id="attachments">${JSON.stringify(inline)}</script>` : '';
  // Raw-text <script> elements must not acquire an HTML end tag from data.
  const data = JSON.stringify(envelope).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; connect-src 'none'; img-src blob:">
<title>彩宝 · 交付验收单</title><style>${css}</style></head>
<body>
<p id="loading" role="status">正在核对清单。请用支持 JavaScript 的新版浏览器打开完整的 HTML 文件。</p>
<main id="page" hidden>
  <header><span id="sender"></span><span id="version"></span></header>
  <h1 id="project"></h1>
  <p class="meta"><span id="from"></span><span id="date"></span> 交付</p><p id="summary"></p>
  <section><div class="line"><h2>01　核对收到的文件</h2><span id="file-count"></span></div>
  <ul id="files"></ul>
  <input type="file" id="originals" multiple hidden><button id="pick">选择全部原件核对</button>
  <p id="verify-result" role="status"></p></section>
  <section><div class="line"><h2>02　逐项验收</h2><span id="check-count"></span></div>
  <div id="checks"></div></section>
  <section><h2>03　反馈给交付人</h2>
  <label class="note" for="reviewer">反馈人称呼</label><input type="text" id="reviewer" maxlength="60" placeholder="姓名或称呼">
  <label class="note" for="comment">整体反馈（选填）</label><textarea id="comment" maxlength="1600" rows="3"></textarea>
  <div class="actions"><button class="primary" id="download">下载反馈 JSON</button><button id="copy">复制反馈</button><button id="print">打印 / 存为 PDF</button></div>
  <p class="meta">请将反馈文件或完整文字发回交付人。关页前请保存，本页不会自动发送。</p>
  <p role="status" id="status"></p><textarea rows="5" id="manual" readonly hidden aria-label="完整反馈内容"></textarea>
  </section>
  <footer>彩宝交付本 · 离线验收<br>文件指纹用于比较内容是否一致。请另行核实发件人和反馈人身份。
  <details><summary>本版清单指纹 · SHA-256</summary><code id="fingerprint"></code></details></footer>
</main>
${reader}
<script type="application/json" id="manifest">${data}</script>
<script>'use strict';(${mountReview.toString()})((${createProtocol.toString()})(),${inline ? createInlineReview.toString() : 'null'});</script>
</body></html>`;
}

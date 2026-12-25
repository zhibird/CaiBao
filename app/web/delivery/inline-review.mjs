// Only included when the sender explicitly embeds a small set of originals.
// All files must match the manifest before enabling any downloads or previews.
export function createInlineReview(api) {
  async function unpack(files, payload) {
    api.require(api.inlineEligible(files) && Array.isArray(payload) && payload.length === files.length,
      '随单原件不完整。');
    const entries = [];
    for (const [index,file] of files.entries()) {
      const encoded = payload[index];
      api.require(typeof encoded === 'string' && encoded.length === 4 * Math.ceil(file.bytes / 3),
        '随单原件大小不符。');
      const binary = atob(encoded);
      const bytes = new Uint8Array(binary.length);
      for (let i=0; i<binary.length; i++) bytes[i] = binary.charCodeAt(i);
      api.require(bytes.length === file.bytes && await api.sha256(bytes) === file.digest,
        '随单原件内容与清单不一致。');
      entries.push({name:file.name, blob:new Blob([bytes],{type:api.inlineType(file.name)})});
    }
    return entries;
  }

  // Bounded preview, including escaped quotes, CRLF and quoted newlines. A
  // malformed record is shown as plain text. Formulas are never evaluated.
  function tableRows(text, delimiter) {
    let field = '', row = [], quoted = false, afterQuote = false;
    const rows = [];
    for (let i=0; i<text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch !== '"') field += ch;
        else if (text[i+1] === '"') {field += '"'; i++;}
        else {quoted = false; afterQuote = true;}
      } else if (ch === delimiter || ch === '\r' || ch === '\n') {
        row.push(field); field = ''; afterQuote = false;
        if (row.length > 24) return null;
        if (ch !== delimiter) {
          if (ch === '\r' && text[i+1] === '\n') i++;
          rows.push(row); row = [];
          if (rows.length === 81) return rows;
        }
      } else if (afterQuote) return null;
      else if (ch === '"' && !field) quoted = true;
      else field += ch;
    }
    if (quoted || row.length >= 24) return null;
    if (row.length || field || afterQuote) rows.push([...row,field]);
    return rows;
  }

  function attach(entries, container) {
    const reader = document.getElementById('reader');
    const title = document.getElementById('reader-name');
    const content = document.getElementById('reader-content');
    const info = document.getElementById('reader-info');
    const make = (type, text = '') => {
      const el = document.createElement(type);
      el.textContent = text;
      return el;
    };
    let imageURL, request = 0;
    reader.addEventListener('close', () => {
      request++; content.replaceChildren();
      if (imageURL) {URL.revokeObjectURL(imageURL); imageURL = null;}
    });
    document.getElementById('close-reader').onclick = () => reader.close();
    function save({name,blob}) {
      const link = make('a');
      link.href = URL.createObjectURL(blob);
      link.download = name;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href),60000);
    }
    async function show(entry) {
      const current = ++request;
      const {name,blob} = entry;
      title.textContent = name;
      content.replaceChildren();
      info.textContent = '预览中…';
      document.getElementById('save-reader').onclick = () => save(entry);
      reader.showModal();
      if (blob.type.startsWith('image/')) {
        const img = make('img');
        img.alt = name;
        img.onerror = () => {if (request === current) info.textContent = '图片无法预览，请检查原件。';};
        imageURL = URL.createObjectURL(blob);
        img.src = imageURL;
        content.append(img);
        info.textContent = '图片预览 · 保存原件可核对实际尺寸';
        return;
      }
      try {
        const limit = 65536;
        const buffer = await blob.slice(0,limit).arrayBuffer();
        if (current !== request) return;
        const text = new TextDecoder('utf-8',{fatal:true}).decode(buffer,{stream:blob.size > limit});
        if (text.includes('\u0000')) throw new Error();
        const table = ['text/csv','text/tab-separated-values'].includes(blob.type);
        const rows = table ? tableRows(text, blob.type === 'text/csv' ? ',' : '\t') : null;
        const truncated = blob.size > limit || rows?.length > 80;
        if (rows?.length) {
          const grid = make('table');
          for (const [i,row] of rows.slice(0,80).entries()) {
            const line = make('tr');
            for (const cell of row) line.append(make(i ? 'td' : 'th',cell));
            grid.append(line);
          }
          content.append(grid);
        } else content.append(make('pre',text));
        info.textContent = truncated ? '仅展示开头部分，完整内容请保存原件查看。' :
          '按 UTF-8 预览 · ' + api.fileSize(blob.size);
      } catch {
        if (current === request) info.textContent = '无法按 UTF-8 预览，请保存原件后打开。';
      }
    }
    entries.forEach((item,i) => {
      const actions = make('div');
      actions.className = 'asset-actions';
      if (item.blob.type !== 'application/pdf') {
        const open = make('button','预览内容');
        open.onclick = () => show(item);
        actions.append(open);
      }
      const download = make('button','保存原件');
      download.onclick = () => save(item);
      actions.append(download);
      container.children[i].firstElementChild.append(actions);
    });
  }
  return {unpack,tableRows,attach};
}

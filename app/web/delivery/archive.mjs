import {protocol as p} from './protocol.mjs';
import {checkOriginal} from './publication.mjs';

const encode = text => new TextEncoder().encode(text);
const crcTable = Uint32Array.from({length: 256}, (_, code) => {
  let n = code;
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

function crc32(bytes) {
  let n = 0xffffffff;
  for (const b of bytes) n = (n >>> 8) ^ crcTable[(n ^ b) & 255];
  return (n ^ 0xffffffff) >>> 0;
}

// The offline edition needs only a small, bounded ZIP32 writer. No extraction,
// compression, absolute paths, timestamps from the originals or third-party CDN.
function zipStore(entries) {
  const body = [], directory = [];
  let offset = 0, directoryLength = 0;
  for (const {name, bytes} of entries) {
    const path = encode(name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(12, 0x21, true); // 1980-01-01
    local.setUint32(14, crc32(bytes), true);
    local.setUint32(18, bytes.length, true);
    local.setUint32(22, bytes.length, true);
    local.setUint16(26, path.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    new Uint8Array(central.buffer, 6, 26).set(new Uint8Array(local.buffer, 4));
    central.setUint32(42, offset, true);
    body.push(local, path, bytes);
    directory.push(central, path);
    offset += local.byteLength + path.byteLength + bytes.byteLength;
    directoryLength += central.byteLength + path.byteLength;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directoryLength, true);
  end.setUint32(16, offset, true);
  return new Blob([...body, ...directory, end], {type: 'application/zip'});
}

export const MAX_PACK_BYTES = 256 * 1024 * 1024;

async function verifiedOriginal(item, handles) {
  const file = handles.get(item.name);
  p.require(file && file.name.normalize('NFC') === item.name && file.size === item.bytes,
    `请重新选择本版的原文件「${item.name}」。`);
  await checkOriginal(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  p.require(bytes.length === item.bytes && await p.sha256(bytes) === item.digest,
    `「${item.name}」的内容已变更。请重新添加文件或创建下一版。`);
  return bytes;
}

export async function packInline(envelope, handles) {
  await p.checkEnvelope(envelope);
  const {files} = envelope.manifest;
  p.require(p.inlineEligible(files), '单页附原件只支持合计 8 MB 内的文本、表格 CSV / TSV、图片和 PDF。');
  const payload = [];
  for (const file of files) {
    const bytes = await verifiedOriginal(file, handles);
    const blocks = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      blocks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    }
    payload.push(btoa(blocks.join('')));
  }
  return payload;
}

export async function deliveryZip(envelope, handles, reviewPage) {
  await p.checkEnvelope(envelope);
  const {files} = envelope.manifest;
  p.require(files.reduce((n, f) => n + f.bytes, 0) <= MAX_PACK_BYTES,
    '原件合计超过 256 MB，请仅导出验收单，单独发送文件。');
  const entries = [
    {name: '01-验收单.html', bytes: encode(reviewPage)},
    {name: '02-文件清单.json', bytes: encode(JSON.stringify(envelope, null, 2))},
    {name: '请先阅读.txt', bytes: encode('\ufeff请先完整解压，再用新版浏览器打开 01-验收单.html。\r\n'
      + '在验收单中一次选中「交付文件」内的全部原件，核对后逐项填写意见。\r\n'
      + '下载反馈 JSON，发回交付人。验收页可离线使用，不会自动发送反馈。\r\n'
      + '02-文件清单.json 是本次对外清单，供存档和独立核对。\r\n')},
  ];
  for (const item of files) {
    const bytes = await verifiedOriginal(item, handles);
    entries.push({name: '交付文件/' + item.name, bytes});
  }
  return zipStore(entries);
}

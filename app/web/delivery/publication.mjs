// Keep this check on the publisher's side. Sniff a short prefix even if a
// private snapshot was renamed. Repeat the check when reattaching originals.
export function checkPublicName(name) {
  const normalized = name.normalize('NFKC').toLowerCase();
  if (/\.caibao(?: \(\d+\))?\.json$|^私有存档-/u.test(normalized)) {
    throw new Error('私有存档含内部笔记，请用「打开存档」读取，不能放进客户包。');
  }
  if (/^(?:auth-secret|id_(?:rsa|ed25519|ecdsa|dsa))$|\.(?:pfx|p12)$/u.test(normalized)) {
    throw new Error('这个文件可能包含密钥，请从交付文件中移除。');
  }
}

export async function checkOriginal(file) {
  checkPublicName(file.name);
  const prefix = await file.slice(0, 8192).text();
  if (/^\s*\{[\s\S]*?"format"\s*:\s*"caibao\.book\.v\d+"/u.test(prefix)) {
    throw new Error('识别到彩宝私有存档。请从交付文件中移除。');
  }
  if (/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/u.test(prefix)) {
    throw new Error('文件中发现私钥标记，请从交付文件中移除。');
  }
}

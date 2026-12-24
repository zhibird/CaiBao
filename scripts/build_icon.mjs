// Re-export the existing delivery notebook's cat mark as a multi-size ICO.
// This is a developer-only asset build. Neither app requires Node at runtime.
import {readFile, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');

const file = name => new URL('../app/web/' + name, import.meta.url);
const source = await readFile(file('delivery.html'), 'utf8');
const symbol = /<symbol id="cat" viewBox="([^"]+)">([\s\S]*?)<\/symbol>/.exec(source);
if (!symbol || /script|<use|href=/.test(symbol[2])) throw new Error('Expected a standalone vector cat mark');
const sizes = [16,24,32,48,64,128,256];
const browser = await chromium.launch({executablePath:process.env.CAIBAO_CHROMIUM_EXECUTABLE || undefined});
try {
  const page = await browser.newPage({offline:true});
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="${symbol[1]}">${symbol[2]}</svg>`);
  const dir = Buffer.alloc(6 + 16 * sizes.length);
  dir.writeUInt16LE(1,2);
  dir.writeUInt16LE(sizes.length,4);
  let offset = dir.length;
  const buffers = [dir];
  for (const [i,size] of sizes.entries()) {
    await page.setViewportSize({width:size,height:size});
    const png = await page.screenshot({omitBackground:true,type:'png'});
    const pos = 6+16*i;
    dir[pos] = dir[pos+1] = size === 256 ? 0 : size;
    dir.writeUInt16LE(1,pos+4);
    dir.writeUInt16LE(32,pos+6);
    dir.writeUInt32LE(png.length,pos+8);
    dir.writeUInt32LE(offset,pos+12);
    buffers.push(png);
    offset += png.length;
  }
  await writeFile(file('favicon.ico'),Buffer.concat(buffers));
} finally {
  await browser.close();
}

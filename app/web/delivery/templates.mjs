import {protocol as p} from './protocol.mjs';

export const TEMPLATE_LIMIT = 48 * 1024;
export const presets = [
  ['网站上线', [
    '用手机和电脑分别打开首页、详情页与联系页，文字完整，页面无横向溢出。',
    '逐一打开导航、主按钮和页脚链接，核对目标页面及站外跳转地址。',
    '用测试资料提交一次表单，核对成功提示和指定收件端记录。漏填必填项时显示提示。',
    '按交接说明在测试环境完成部署和回退，核对版本号。账号凭据另行交接。',
  ]],
  ['数据分析报告', [
    '核对数据来源、统计区间、时区及各项指标的计算口径。',
    '抽查三条原始记录，按清洗规则复算并核对明细，检查空值与重复项的处理。',
    '分组汇总与总表一致，图表中的数值、标签、单位与报告正文相符。',
    '按随附说明替换样例输入并重新生成结果，核对约定的输出字段和顺序。',
  ]],
  ['品牌与设计稿', [
    '按约定的使用场景核对每种尺寸、色彩模式、像素密度和导出格式。',
    '分别用深浅背景预览透明图，检查轮廓、留白及小尺寸下的文字清晰度。',
    '打开约定交付的源文件，检查图层命名、链接资源、字体和可编辑区域。',
    '核对文案终稿、素材来源清单与双方约定的使用范围。',
  ]],
  ['自动化脚本', [
    '按说明在干净的测试目录安装依赖，用样例输入完成一次运行。',
    '逐项核对输出文件名、记录条数、字段顺序和预期结果。',
    '分别测试空输入、缺少必填字段和重复执行，检查错误提示与已有结果是否保留。',
    '按说明停止任务并恢复测试前的状态，核对源文件未被覆盖。',
  ]],
].map(([name, checks]) => ({format:'caibao.template.v1', name, sender:'', checks}));

function line(text, limit, label, required = true) {
  p.string(text, limit, label, required);
  p.require(!/[\r\n]/u.test(text), label + '请写在一行内。');
  return text.trim();
}

// A template is intentionally independent from projects and from the
// notebook format. Only the three fields shown in the editor can travel.
export function makeTemplate(name, sender, checks) {
  p.require(Array.isArray(checks) && checks.length && checks.length <= p.MAX_CHECKS,
    `模板需要 1 至 ${p.MAX_CHECKS} 条验收要求。`);
  const normalized = checks.map(v => line(v, 280, '验收要求'));
  p.require(new Set(normalized).size === checks.length, '模板中有重复的验收要求。');
  return {format:'caibao.template.v1', name:line(name, 50, '模板名称'),
    sender:line(sender, 60, '交付方', false), checks:normalized};
}

export function readTemplate(raw) {
  p.require(typeof raw === 'string' && new Blob([raw]).size <= TEMPLATE_LIMIT, '模板文件过大。');
  let t;
  try { t = JSON.parse(raw); } catch { throw new Error('无法读取模板文件，请检查 JSON 格式。'); }
  p.fields(t, ['format','name','sender','checks'], '请选择验收模板 JSON。私有存档请用「打开存档」读取。');
  p.require(t.format === 'caibao.template.v1', '无法识别验收模板版本。');
  return makeTemplate(t.name, t.sender, t.checks);
}

export function applyTemplate(draft, template, append = false) {
  p.require(draft, '请先创建可编辑的草稿。');
  const {checks, sender} = makeTemplate(template.name, template.sender, template.checks);
  const source = append ? draft.checks.map(v => v.trim()).filter(Boolean) : [];
  const merged = [...new Set([...source, ...checks])];
  p.require(merged.length <= p.MAX_CHECKS, `合并后超过 ${p.MAX_CHECKS} 项，请先删减验收要求。`);
  return {...draft, sender:draft.sender.trim() ? draft.sender : sender, checks:merged};
}

const EMPTY = '<script id="studio-preset" type="application/json">null</script>';
export function blankPortable(shell, entry) {
  p.require(/^[A-Za-z0-9+/]+=*$/u.test(shell) && /^data:text\/javascript;base64,[A-Za-z0-9+/]+=*$/u.test(entry),
    '离线版入口有误，请重新下载彩宝交付本。');
  const source = new TextDecoder('utf-8', {fatal:true}).decode(Uint8Array.from(atob(shell), ch => ch.charCodeAt(0)));
  p.require(source.includes(EMPTY) && source.includes('__CAIBAO_SHELL__') && source.includes('__CAIBAO_ENTRY__'),
    '离线版模板不完整。');
  return source.replace('__CAIBAO_SHELL__', shell).replace('__CAIBAO_ENTRY__', entry);
}

export function studioHtml(blank, template) {
  p.require(blank.includes(EMPTY), '离线版与当前版本不匹配，请刷新页面。');
  const safe = makeTemplate(template.name, template.sender, template.checks);
  const data = JSON.stringify(safe).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026');
  return blank.replace(EMPTY, () => '<script id="studio-preset" type="application/json">' + data + '</script>');
}

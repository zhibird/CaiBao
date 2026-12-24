import {newBook, addFiles} from './book.mjs';

// Fully local, synthetic data. The two CSVs are real files that can be
// extracted from the sample package and checked in the recipient's browser.
export async function example() {
  const book = newBook();
  const {files, handles} = await addFiles([], [
    new File(['\ufeff登记号,场次,人数\r\nA001,周六上午,2\r\nA002,周六上午,1\r\nA003,周日下午,4\r\n'], '报名明细.csv'),
    new File(['\ufeff场次,报名人数\r\n周六上午,3\r\n周日下午,4\r\n合计,7\r\n'], '场次汇总.csv'),
  ]);
  Object.assign(book.draft, {
    project: '青屿书店 · 阅读会报名统计', sender: '山间工作室', recipient: '青屿书店',
    summary: '请用表格软件打开两份 CSV，对照报名明细核验场次和总人数。所有记录均为示例数据。',
    checks: ['报名明细含 3 条登记记录，按登记号区分。', '周六上午 3 人、周日下午 4 人，合计 7 人。'],
    files,
  });
  book.privateNotes = '示例内部笔记：下次可增加空场次提醒。此行不会进入客户包。';
  return {book, handles};
}

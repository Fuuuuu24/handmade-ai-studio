import { errorText } from './api';

/* 界面上点一下就存、不等结果的修改（work-store 的 editWork）没存上时，在页面顶部提示原因，不吞掉错误（2026-12-09 S1）。
   本地数据库写入很少失败：浏览器存储满了、别的页面升级了数据库、作品已经被删掉等。提示一直留着，用户点「知道了」才收起。 */

let problem: string | null = null;
const listeners = new Set<() => void>();

const notify = () => listeners.forEach((fn) => fn());

export const saveProblem = () => problem;

export function subscribeSaveProblem(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function reportSaveProblem(e: unknown) {
  console.error('修改没存上', e);
  problem = errorText(e);
  notify();
}

export function dismissSaveProblem() {
  problem = null;
  notify();
}

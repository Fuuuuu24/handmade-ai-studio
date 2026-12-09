import { reportedInSaveStatus } from '@/data/save';
import { errorText } from './api';

/* 界面上点一下就存、不等结果的修改（work-store 的 editWork）没存上时，在页面顶部提示原因，不吞掉错误（2026-12-09 S1）。
   写入数据库这一步失败时，顶栏的保存状态（data/save.ts）已经说明原因、可以重试，这里不再重复；这里报的是写入之前就失败的
   （读不出作品、规则函数出错等）。作品已经删掉了不算失败。提示一直留着，用户点「知道了」才收起。 */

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
  if (reportedInSaveStatus(e) || (e instanceof Error && e.name === 'WorkGoneError')) return;
  problem = errorText(e);
  notify();
}

export function dismissSaveProblem() {
  problem = null;
  notify();
}

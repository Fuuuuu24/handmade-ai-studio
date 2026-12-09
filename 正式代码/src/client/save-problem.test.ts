import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTestDb } from '@/data/db';
import { getWork, saveWork } from '@/data/repo';
import { getSaveStatus, resetSaveStatus, tracked } from '@/data/save';
import { newWork, renameWork } from '@/domain/work';
import { dismissSaveProblem, reportSaveProblem, saveProblem, subscribeSaveProblem } from './save-problem';
import { editWork, mutateWork } from './work-store';

// 等 editWork 排队的那次修改跑完（它不返回结果）：同一件作品后面再排一次空修改
const settle = (workId: string) => mutateWork(workId, (c) => c.work).catch(() => undefined);

describe('界面上的修改没存上要提示（2026-12-09 S1）', () => {
  afterEach(() => {
    dismissSaveProblem();
    resetSaveStatus();
    vi.restoreAllMocks();
  });

  it('存上了：照常生效，不提示', async () => {
    useTestDb(`save-ok-${Math.random()}`);
    const w = newWork({ imageModel: 'img-a', chatModel: 'chat-a' });
    await saveWork(w);
    editWork(w.id, (c) => renameWork(c.work, '银杏叶耳坠'));
    await settle(w.id);
    expect((await getWork(w.id))?.name).toBe('银杏叶耳坠');
    expect(saveProblem()).toBeNull();
  });

  it('写入之前就失败（规则出错等）：顶部提示写明原因，订阅的界面会收到；点「知道了」收起', async () => {
    useTestDb(`save-bad-${Math.random()}`);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const w = newWork({ imageModel: 'img-a', chatModel: 'chat-a' });
    await saveWork(w);
    const seen: (string | null)[] = [];
    const off = subscribeSaveProblem(() => seen.push(saveProblem()));
    editWork(w.id, () => {
      throw new Error('规则出错了');
    });
    await settle(w.id);
    expect(saveProblem()).toBe('规则出错了');
    dismissSaveProblem();
    expect(seen).toEqual(['规则出错了', null]);
    off();
  });

  it('作品已经删掉了：存不上是正常的，不提示（代码审查 2026-12-09）', async () => {
    useTestDb(`save-gone-${Math.random()}`);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    editWork('work_missing', (c) => renameWork(c.work, '不会存上'));
    await settle('work_missing');
    expect(saveProblem()).toBeNull();
  });

  it('写入数据库失败：顶栏的保存状态已经说明原因、可以重试，这里不再重复', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const full = Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
    const e = await tracked('work:x', async () => {
      throw full;
    }).catch((x: unknown) => x);
    reportSaveProblem(e);
    expect(saveProblem()).toBeNull();
    expect(getSaveStatus()).toMatchObject({ state: 'error', message: '浏览器存储空间不足，内容没有保存' });
  });
});

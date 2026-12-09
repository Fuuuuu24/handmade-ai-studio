import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTestDb } from '@/data/db';
import { getWork, saveWork } from '@/data/repo';
import { newWork, renameWork } from '@/domain/work';
import { dismissSaveProblem, reportSaveProblem, saveProblem, subscribeSaveProblem } from './save-problem';
import { editWork, mutateWork } from './work-store';

// 等 editWork 排队的那次修改跑完（它不返回结果）：同一件作品后面再排一次空修改
const settle = (workId: string) => mutateWork(workId, (c) => c.work).catch(() => undefined);

describe('界面上的修改没存上要提示（2026-12-09 S1）', () => {
  afterEach(() => {
    dismissSaveProblem();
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

  it('没存上：顶部提示写明原因，订阅的界面会收到；点「知道了」收起', async () => {
    useTestDb(`save-bad-${Math.random()}`);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const seen: (string | null)[] = [];
    const off = subscribeSaveProblem(() => seen.push(saveProblem()));
    editWork('work_missing', (c) => renameWork(c.work, '不会存上'));
    await settle('work_missing');
    expect(saveProblem()).toBe('这件作品不存在或已删除');
    expect(seen).toEqual(['这件作品不存在或已删除']);
    dismissSaveProblem();
    expect(saveProblem()).toBeNull();
    off();
    reportSaveProblem(new Error('又一次'));
    expect(seen).toHaveLength(2); // 退订后不再收到
  });
});

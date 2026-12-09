import { describe, expect, it } from 'vitest';
import { SCENE_KEYS } from '@/config/style';
import { promptedWork, readyWork, stateOf, upload } from '@/test/fixtures';
import { sceneApprovalBlockers, sceneApprovalStatus, scenePromptStatus, sceneReminders } from './approval';
import { closeupDetail, detailPhotos, isCloseupFraming, shownSceneKeys } from './closeup';
import { diffSceneBasis, sceneBasisOf, sceneSnapshotOf } from './snapshot';
import type { Result, Work } from './types';
import { approveScene, reviseFrom, setDetailId, setStyle, writePrompt } from './work';

const closeup = (w: Work, focus = '扣头') => setStyle(setStyle(w, 'framing', '特写', 'user'), 'focus', focus, 'user');
const texts = (bs: { text: string }[]) => bs.map((b) => b.text);

describe('细节特写（技术写法 15.6 第一段）', () => {
  it('景别里有「特写」两个字才算特写：点的选项、自己写的都算；中景、近景、没写都按普通镜头', () => {
    expect(isCloseupFraming('特写')).toBe(true);
    expect(isCloseupFraming('半身特写，从侧上方看')).toBe(true);
    expect(isCloseupFraming('中景')).toBe(false);
    expect(isCloseupFraming('近景')).toBe(false);
    expect(isCloseupFraming('')).toBe(false);
    expect(isCloseupFraming(undefined)).toBe(false);
    // 否定的说法不算（代码审查 2026-12-09）
    expect(isCloseupFraming('全景，不用特写')).toBe(false);
    expect(isCloseupFraming('不要特写')).toBe(false);
    expect(isCloseupFraming('非特写')).toBe(false);
    expect(isCloseupFraming('特写，不要手')).toBe(true);
    expect(shownSceneKeys('全景')).toEqual(SCENE_KEYS.filter((k) => k !== 'focus'));
    expect(shownSceneKeys('特写')).toEqual([...SCENE_KEYS]);
  });

  it('特写用哪张细节照：选了的那张还在用就是它，没选或停用了用最近传的一张；不是特写、没有细节照时为空', () => {
    const { work, assets } = readyWork();
    const older = upload(work.id, 'detail', { createdAt: 1 });
    const newer = upload(work.id, 'detail', { createdAt: 2 });
    const all = [...assets, older, newer, upload(work.id, 'unsorted')];
    expect(detailPhotos(all, work.id).map((a) => a.id)).toEqual([older.id, newer.id]); // 和商品页、照片编号同一个顺序
    expect(closeupDetail(work, all)).toBeNull(); // 全景
    const c = closeup(work);
    expect(closeupDetail(c, assets)).toBeNull(); // 没有细节照
    expect(closeupDetail(c, all)?.id).toBe(newer.id);
    expect(closeupDetail(setDetailId(c, older.id), all)?.id).toBe(older.id);
    const removed = all.map((a) => (a.id === older.id ? { ...a, removed: true } : a));
    expect(closeupDetail(setDetailId(c, older.id), removed)?.id).toBe(newer.id);
  });

  it('特写要写特写部位（挡批准）；没有细节照只提醒、不挡批准', () => {
    const { work, assets } = promptedWork();
    const c = setStyle(setStyle(work, 'framing', '特写', 'user'), 'focus', '', 'user');
    const s = stateOf(c, assets);
    expect(texts(sceneApprovalBlockers(s))).toContain('景别是特写，还没写特写部位');
    expect(texts(sceneReminders(s))).toEqual(['特写还没有细节照，可能会编出细节；建议补一张这个部位的细节照']);
    const done = closeup(work);
    const withDetail = [...assets, upload(work.id, 'detail')];
    expect(texts(sceneApprovalBlockers(stateOf(done, withDetail)))).not.toContain('景别是特写，还没写特写部位');
    expect(sceneReminders(stateOf(done, withDetail))).toEqual([]);
    expect(sceneReminders(stateOf(work, assets))).toEqual([]); // 全景不提醒
  });

  it('提示词依据：特写记下用的细节照；全景时特写部位和细节照都不算进依据，改了也不让提示词过期', () => {
    const { work, assets } = readyWork();
    const detail = upload(work.id, 'detail', { createdAt: 5 });
    const all = [...assets, detail];
    expect(sceneBasisOf(work, all).detailId).toBeNull();
    expect(sceneBasisOf(closeup(work), all).detailId).toBe(detail.id);

    const wide = writePrompt(setStyle(work, 'focus', '扣头', 'user'), 'scene', '全景……', sceneBasisOf(work, all));
    expect(scenePromptStatus(setStyle(wide, 'focus', '耳钩', 'user'), sceneBasisOf(setStyle(wide, 'focus', '耳钩', 'user'), all))).toEqual({ kind: 'ok' });

    const c = closeup(work);
    const written = writePrompt(c, 'scene', '特写扣头……', sceneBasisOf(c, all));
    const other = upload(work.id, 'detail', { createdAt: 9 });
    const more = [...all, other];
    expect(diffSceneBasis(written.prompt!.basis, sceneBasisOf(written, more))).toEqual(['细节照']); // 新传的成了默认
    expect(diffSceneBasis(written.prompt!.basis, sceneBasisOf(setDetailId(written, detail.id), more))).toEqual([]);
  });

  it('点「全景」和不填一样，不让提示词和批准失效；从全景的旧结果修改，保留现在写着的特写部位（代码审查 2026-12-09）', () => {
    const { work, assets } = promptedWork();
    const a = approveScene(stateOf(work, assets));
    if (!a.ok) throw new Error('应当可以批准');
    const wide = setStyle(a.work, 'framing', '全景', 'user');
    expect(sceneApprovalStatus(stateOf(wide, assets, { approval: a.approval }))).toEqual({ kind: 'valid' });
    expect(scenePromptStatus(wide, sceneBasisOf(wide, assets))).toEqual({ kind: 'ok' });

    const later = closeup(a.work, '耳钩');
    const result = { id: 'res_1', round: 1, slot: 0, issues: [] } as unknown as Result;
    const revised = reviseFrom(later, result, a.approval, []);
    expect(revised.style.framing.value).toBe('');
    expect(revised.style.focus.value).toBe('耳钩');
  });

  it('改景别、特写部位、换细节照，合成批准都会失效；旧批准的快照没有细节照这一项，照样有效', () => {
    const { work, assets } = promptedWork();
    const a = approveScene(stateOf(work, assets));
    if (!a.ok) throw new Error('应当可以批准');
    const st = (w: Work, as = assets) => sceneApprovalStatus(stateOf(w, as, { approval: a.approval }));
    expect(st(a.work)).toEqual({ kind: 'valid' });
    expect(st(setStyle(a.work, 'framing', '特写', 'user')).kind).toBe('stale');
    const old = { ...a.approval, snapshot: { ...a.approval.snapshot } };
    delete old.snapshot.detailId;
    expect(sceneApprovalStatus(stateOf(a.work, assets, { approval: old }))).toEqual({ kind: 'valid' });

    const withDetail = [...assets, upload(work.id, 'detail')];
    const c = closeup(a.work);
    const b = approveScene(stateOf(writePrompt(c, 'scene', '特写扣头……', sceneBasisOf(c, withDetail)), withDetail));
    if (!b.ok) throw new Error('应当可以批准特写');
    expect(b.approval.snapshot).toEqual(sceneSnapshotOf(b.work, withDetail));
    expect(b.approval.snapshot.detailId).toBe(withDetail.at(-1)!.id);
    const st2 = (w: Work) => sceneApprovalStatus(stateOf(w, withDetail, { approval: b.approval }));
    expect(st2(setStyle(b.work, 'focus', '耳钩', 'user'))).toEqual({ kind: 'stale', changed: ['特写部位'] });
  });
});

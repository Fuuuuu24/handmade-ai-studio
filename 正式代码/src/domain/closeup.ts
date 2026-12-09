import { CLOSEUP_WORD, SCENE_KEYS, type SceneKey } from '@/config/style';
import { activeUploads } from './assets';
import type { Asset, Id, Work } from './types';

/* 细节特写（技术写法 15.6 第一段）：景别里有「特写」两个字（点的选项或自己写的）就是特写。
   特写要写特写部位；参考图换成「背景＋细节照＋正面、侧面三视图」，没有细节照时和全景一样，只提醒、不挡批准。 */

export const isCloseupFraming = (framing: string | undefined) => !!framing?.includes(CLOSEUP_WORD);

export const isCloseup = (work: Work) => isCloseupFraming(work.style.framing?.value);

// 这件作品在用的细节照，最近传的在前
export const detailPhotos = (assets: readonly Asset[], workId: Id): Asset[] =>
  activeUploads(assets, workId)
    .filter((a) => a.kind === 'detail')
    .sort((a, b) => b.createdAt - a.createdAt);

// 特写用哪张细节照：用户（或小间）选的那张还在用就是它，没选或停用了就用最近传的一张；不是特写、没有细节照时为空
export function closeupDetail(work: Work, assets: readonly Asset[]): Asset | null {
  if (!isCloseup(work)) return null;
  const list = detailPhotos(assets, work.id);
  return list.find((a) => a.id === work.detailId) ?? list[0] ?? null;
}

// 画布、方案卡、交接和小间的作品状态要列的摆放各项：不是特写时不列特写部位
export const shownSceneKeys = (framing: string | undefined): SceneKey[] =>
  SCENE_KEYS.filter((k) => k !== 'focus' || isCloseupFraming(framing));

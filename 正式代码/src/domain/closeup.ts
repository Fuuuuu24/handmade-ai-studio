import { CLOSEUP_WORD, SCENE_KEYS, type SceneKey } from '@/config/style';
import { activeUploads } from './assets';
import type { Asset, Id, Work } from './types';

/* 细节特写（技术写法 15.6 第一段）：景别里有「特写」两个字（点的选项或自己写的）就是特写，否定的说法除外。
   特写要写特写部位；参考图换成「背景＋细节照＋正面、侧面三视图」，没有细节照时和全景一样，只提醒、不挡批准。 */

// 否定的说法不算（「全景，不用特写」「不要特写」「非特写」）：「特写」前面紧挨着不、别、非、无、没（中间最多隔两个字）
const NOT_CLOSEUP = new RegExp(`(不|别|非|无|没)[^，。,；;、\\s]{0,2}${CLOSEUP_WORD}`);

export const isCloseupFraming = (framing: string | undefined) => !!framing?.includes(CLOSEUP_WORD) && !NOT_CLOSEUP.test(framing);

export const isCloseup = (work: Work) => isCloseupFraming(work.style.framing?.value);

// 这件作品在用的细节照，按上传先后排（和商品页、小间看到的照片编号顺序一致）
export const detailPhotos = (assets: readonly Asset[], workId: Id): Asset[] => activeUploads(assets, workId).filter((a) => a.kind === 'detail');

// 特写用哪张细节照：用户（或小间）选的那张还在用就是它，没选或停用了就用最近传的一张；不是特写、没有细节照时为空
export function closeupDetail(work: Work, assets: readonly Asset[]): Asset | null {
  if (!isCloseup(work)) return null;
  const list = detailPhotos(assets, work.id);
  return list.find((a) => a.id === work.detailId) ?? list.at(-1) ?? null;
}

// 画布、方案卡、交接和小间的作品状态要列的摆放各项：不是特写时不列特写部位
export const shownSceneKeys = (framing: string | undefined): SceneKey[] =>
  SCENE_KEYS.filter((k) => k !== 'focus' || isCloseupFraming(framing));

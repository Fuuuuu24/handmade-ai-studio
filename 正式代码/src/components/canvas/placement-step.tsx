'use client';

import { Fragment } from 'react';
import { RATIOS, RATIO_NOTES, type Ratio } from '@/config/ratios';
import { useBlobUrl } from '@/client/hooks';
import { editWork } from '@/client/work-store';
import { sceneApprovalStatus } from '@/domain/approval';
import { sceneConflicts } from '@/domain/conflicts';
import { sceneStyleOf } from '@/domain/snapshot';
import { closeupDetail, detailPhotos, shownSceneKeys } from '@/domain/closeup';
import type { Asset } from '@/domain/types';
import { cancelRevision, setDetailId, setRatio } from '@/domain/work';
import { PlanSummary } from '@/components/plan/plan-summary';
import { PromptSection } from '@/components/plan/prompt-section';
import { StyleRow } from '@/components/plan/style-row';
import { useWorkspace } from '@/components/workspace/context';
import { NextStep, StepHead } from './canvas';
import JellyRadio from '@/components/bits/JellyRadio/JellyRadio';

// 正在从某张结果修改（AC-09.4）：说明来源，可以取消、恢复修改前的方案。参考图仍是背景图和三视图（v0.6 取消房间参考）
function RevisionNote() {
  const { ctx, workId } = useWorkspace();
  const rev = ctx.work.revision;
  if (!rev) return null;
  const from = ctx.results.find((r) => r.id === rev.fromResultId);
  return (
    <div className="flex items-center gap-3 rounded-lg bg-white px-3.5 py-2.5 text-aux text-ink-2 shadow-[inset_0_0_0_1px_var(--color-line)]">
      <span className="min-w-0 flex-1">
        正在修改{from ? `第 ${from.round} 轮候选 ${from.slot + 1}` : '一张旧结果'}
        {rev.reasons.length ? `（不满意：${rev.reasons.join('、')}）` : ''}，改好后重新批准，原结果保留
      </span>
      <button type="button" className="btn btn-quiet btn-sm" disabled={ctx.busy.scene} onClick={() => editWork(workId, (c) => cancelRevision(c.work))}>
        取消修改
      </button>
    </div>
  );
}

// 特写用哪张细节照（技术写法 15.6）：点一张就用它，没选时用最近传的一张；没有细节照不挡批准，「还缺」下面会提醒
function DetailThumb({ asset, n, on, locked }: { asset: Asset; n: number; on: boolean; locked: boolean }) {
  const { workId } = useWorkspace();
  const url = useBlobUrl(asset.thumbId);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={`细节照 ${n + 1}`}
      disabled={locked}
      className={`grid size-11 place-items-center overflow-hidden rounded-md bg-white ${on ? 'shadow-[0_0_0_1.5px_var(--color-ink)]' : 'shadow-[0_0_0_1px_var(--color-line)] hover:shadow-[0_0_0_1px_var(--color-line-hover)]'}`}
      onClick={() => editWork(workId, (c) => setDetailId(c.work, asset.id))}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- 本地数据库里的照片 */}
      {url && <img src={url} alt="" className="size-full object-cover" />}
    </button>
  );
}

function DetailPicker({ locked }: { locked: boolean }) {
  const { ctx, workId, setViewing } = useWorkspace();
  const photos = detailPhotos(ctx.assets, workId);
  const chosen = closeupDetail(ctx.work, ctx.assets);
  return (
    <div className="grid grid-cols-[64px_1fr] items-start gap-3 border-b border-line py-2.5 last:border-b-0">
      <span id="detail-photo-label" className="pt-1 text-aux text-muted">
        细节照
      </span>
      {photos.length ? (
        <div role="group" aria-labelledby="detail-photo-label" className="flex flex-wrap gap-2">
          {photos.map((a, n) => (
            <DetailThumb key={a.id} asset={a} n={n} on={chosen?.id === a.id} locked={locked} />
          ))}
        </div>
      ) : (
        <p className="pt-1 text-aux text-muted">
          还没有{' '}
          <button type="button" className="text-ink-2 underline decoration-line-hover underline-offset-2 hover:text-ink" onClick={() => setViewing('product')}>
            去商品补一张
          </button>
        </p>
      )}
    </div>
  );
}

// 摆放（PRD FR-05、FR-07、FR-08）：摆放卡、比例、合成提示词；批准绑定快照，改动后旧批准失效
export function PlacementStep() {
  const { ctx, workId } = useWorkspace();
  const { work } = ctx;
  const locked = ctx.busy.scene;
  const conflicts = sceneConflicts(sceneStyleOf(work));
  const ap = sceneApprovalStatus(ctx);

  return (
    <div className="flex max-w-[760px] flex-col gap-5">
      <StepHead step="placement">
        {ap.kind === 'valid' && <span className="chip chip-ok">第 {ctx.approval!.version} 版已批准</span>}
        {ap.kind === 'stale' && <span className="chip chip-warn">批准已失效</span>}
      </StepHead>
      {ap.kind === 'stale' && <p className="-mt-3 text-aux text-warn">批准后改了：{ap.changed.join('、')}</p>}
      {locked && <p className="-mt-3 text-aux text-muted">正在生成这一轮，方案锁定中。</p>}
      <RevisionNote />

      <section className="flex flex-col gap-1" aria-labelledby="scene-card">
        <h3 id="scene-card" className="text-block font-semibold">
          摆放卡
        </h3>
        <div className="rounded-xl bg-white px-5 py-2">
          {shownSceneKeys(work.style.framing.value).map((k) => (
            <Fragment key={k}>
              <StyleRow k={k} locked={locked} />
              {k === 'focus' && <DetailPicker locked={locked} />}
            </Fragment>
          ))}
        </div>
        {conflicts.length > 0 && (
          <ul className="mt-1 list-disc pl-5 text-aux text-warn">
            {conflicts.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-wrap items-center gap-3">
        <h3 className="text-block font-semibold">比例</h3>
        <JellyRadio
          ariaLabel="主图比例"
          items={[...RATIOS]}
          value={work.ratio}
          disabled={locked}
          className="-mx-3"
          onChange={(r) => editWork(workId, (c) => setRatio(c.work, r as Ratio))}
        />
        <span className="text-aux text-muted">{RATIO_NOTES[work.ratio]}</span>
      </section>

      <section className="flex flex-col gap-2.5 rounded-xl bg-white px-5 py-[18px]">
        <h3 className="text-block font-semibold">合成方案</h3>
        <PlanSummary styleRows={false} />
      </section>

      <PromptSection kind="scene" locked={locked} />
      <NextStep step="placement" />
    </div>
  );
}

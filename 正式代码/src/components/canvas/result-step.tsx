'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState, type ReactNode } from 'react';
import { imageModel } from '@/config/models';
import type { Ratio } from '@/config/ratios';
import { STYLE_EMPTY, STYLE_SHORT } from '@/config/style';
import { ASSET_KINDS } from '@/config/upload';
import { ISSUES, VERDICT_SHORT } from '@/config/verdict';
import { useBackdropRef, useBlobFailed, useBlobUrl } from '@/client/hooks';
import { retrySlot } from '@/client/generation';
import { mutateWork } from '@/client/work-store';
import { db } from '@/data/db';
import { logEvent, patchResult } from '@/data/repo';
import { exportResult } from '@/client/export';
import { setVerdict } from '@/client/results';
import { sceneApprovalStatus } from '@/domain/approval';
import { activeUploads } from '@/domain/assets';
import { shownSceneKeys } from '@/domain/closeup';
import { lastSlotTask, passed, retryCheck, roundSlots, slotState } from '@/domain/generation';
import { diffSceneSnapshot } from '@/domain/snapshot';
import type { Approval, Asset, Result, SceneApproval, Verdict } from '@/domain/types';
import { reviseFrom } from '@/domain/work';
import { useWorkspace } from '@/components/workspace/context';
import { Modal } from '@/components/ui/dialog';
import { DraftInput } from '@/components/ui/draft-field';
import { Icon } from '@/components/ui/icon';
import { MissingImage } from '@/components/ui/missing-image';
import { StepHead } from './canvas';
import RefineFrame from '@/components/bits/RefineFrame/RefineFrame';
import { useToast } from '@/components/ui/toast';

const ratioClass = { '1:1': 'aspect-square', '3:4': 'aspect-[3/4]', '9:16': 'aspect-[9/16]' } as const;
const RATIO_CSS = { '1:1': '1 / 1', '3:4': '3 / 4', '9:16': '9 / 16' } as const;
// 刚生成出来的结果播一次细化动画（从马赛克到清晰）；之前的结果直接显示
const REVEAL_MS = 20_000;

// 导出时提醒发布时声明（PRD AC-10.5）：试用期关掉了模型自带的「AI生成」字样
export const AI_NOTICE = '这是 AI 生成的图，发布时请按平台要求声明';

function VerdictRow({ label, value, okText, badText, onPick, extra }: { label: string; value: Verdict; okText: string; badText: string; onPick: (v: Verdict) => void; extra?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <strong className="w-12 font-medium">{label}</strong>
      <button type="button" className="mini-btn ok" aria-pressed={value === 'ok'} onClick={() => onPick(value === 'ok' ? 'none' : 'ok')}>
        {okText}
      </button>
      <button type="button" className="mini-btn bad" aria-pressed={value === 'bad'} onClick={() => onPick(value === 'bad' ? 'none' : 'bad')}>
        {badText}
      </button>
      {extra}
    </div>
  );
}

// 对照时看的是原图，不是三视图（AC-09.1：三视图本身也是 AI 生成的）：正面、侧面、背面、细节（AC-09.1a），
// 同类有几张时编号，比如「细节 2」；还没分类的照片放最后
function comparePhotos(assets: readonly Asset[], workId: string) {
  const all = activeUploads(assets, workId);
  return all.map((a) => {
    const same = all.filter((b) => b.kind === a.kind);
    const kind = ASSET_KINDS[a.kind];
    return { asset: a, name: same.length > 1 ? `${kind} ${same.indexOf(a) + 1}` : kind };
  });
}

const linkClass = 'text-aux text-muted underline decoration-line-hover underline-offset-2 hover:text-ink';

// 对照原图（AC-09.1）：原图和候选并排看。商品照片可以切换（正面、侧面、背面、细节），
// 两边都能在新标签页打开原尺寸，看细链、开孔、透明边缘这类细节（UX-05）
function CompareModal({ open, onClose, result }: { open: boolean; onClose: () => void; result: Result }) {
  const { ctx } = useWorkspace();
  const photos = comparePhotos(ctx.assets, ctx.work.id);
  const [pick, setPick] = useState<string | null>(null);
  const ref = photos.find((p) => p.asset.id === pick) ?? photos[0];
  const refUrl = useBlobUrl(open ? ref?.asset.blobId : null);
  const url = useBlobUrl(open ? result.blobId : null);
  // 行列写成 minmax(0,1fr)（grid-*-1）：默认的 auto 行会按图片原高撑开，框比图矮时下沿被裁掉，看不全商品（BC-012）
  const frame = 'grid h-[min(64vh,640px)] grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-lg bg-soft';
  return (
    <Modal open={open} onClose={onClose} wide title={`对照原图：第 ${result.round} 轮候选 ${result.slot + 1}`} sub="看颜色、数量、轮廓、连接结构、纹样和材质有没有走样">
      {photos.length > 1 && (
        <div role="group" aria-label="对照哪张商品照片" className="mb-2.5 flex flex-wrap gap-1">
          {photos.map((p) => (
            <button key={p.asset.id} type="button" className="choice !h-6 !px-2.5 !text-aux" aria-pressed={p === ref} onClick={() => setPick(p.asset.id)}>
              {p.name}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-4">
        <figure className="m-0 flex flex-col gap-1.5">
          <div className={frame}>
            {refUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- 本地数据库里的原图
              <img src={refUrl} alt="原图" className="size-full object-contain" />
            )}
          </div>
          <figcaption className="flex items-center gap-2 text-aux text-muted">
            {ref && <span className="min-w-0 flex-1">原图：{ref.name}</span>}
            {ref && refUrl && (
              <a href={refUrl} target="_blank" rel="noreferrer" className={linkClass} aria-label={`看原尺寸：原图${ref.name}，${ref.asset.width}×${ref.asset.height}`}>
                看原尺寸 {ref.asset.width}×{ref.asset.height}
              </a>
            )}
          </figcaption>
        </figure>
        <figure className="m-0 flex flex-col gap-1.5">
          <div className={frame}>
            {url && (
              // eslint-disable-next-line @next/next/no-img-element -- 本地数据库里的生成结果
              <img src={url} alt={`候选 ${result.slot + 1}`} className="size-full object-contain" />
            )}
          </div>
          <figcaption className="flex items-center gap-2 text-aux text-muted">
            <span className="min-w-0 flex-1">候选 {result.slot + 1}</span>
            {url && (
              <a href={url} target="_blank" rel="noreferrer" className={linkClass} aria-label={`看原尺寸：候选 ${result.slot + 1}，${result.width}×${result.height}`}>
                看原尺寸 {result.width}×{result.height}
              </a>
            )}
          </figcaption>
        </figure>
      </div>
    </Modal>
  );
}

function Candidate({ result, ratio, approval, comparing: inCompare, onCompare }: { result: Result; ratio: Ratio; approval: SceneApproval | undefined; comparing: boolean; onCompare: () => void }) {
  const { ctx, workId, askAgent, busy, setViewing } = useWorkspace();
  const url = useBlobUrl(result.blobId);
  const missing = useBlobFailed(result.blobId);
  const noteRef = useRef<HTMLInputElement>(null);
  const [comparing, setComparing] = useState(false);
  // 挂载时算一次：刚生成出来的才播细化动画
  const [fresh] = useState(() => Date.now() - result.createdAt < REVEAL_MS);
  const ok = passed(result);
  const anyBad = result.verdict.real === 'bad' || result.verdict.style === 'bad';
  const locked = ctx.busy.scene;
  const parent = result.parentId ? ctx.results.find((r) => r.id === result.parentId) : undefined;
  // 每次只改自己的字段，基于数据库里的最新记录（连着点「像」「对」不会互相覆盖）
  const patch = (fn: (r: Result) => void) => void patchResult(result.id, fn);
  const saveNote = (note: string) =>
    patch((r) => {
      r.note = note;
      r.verdictAt = Date.now();
    });

  // 两项验收：和小间问过用户后代点的走同一个函数（技术写法 14.4）；两项都点完后停手一会儿再告诉小间（技术写法 13.12）
  const pick = (kind: 'real' | 'style', v: Verdict) => void setVerdict(result, { [kind]: v });
  const toggleIssue = (issue: string) =>
    patch((r) => {
      r.issues = r.issues.includes(issue) ? r.issues.filter((i) => i !== issue) : [...r.issues, issue];
      r.verdictAt = Date.now();
    });

  // 从这一版修改（AC-09.4）：恢复那一版的方案并记下父结果，原结果保留
  const revise = async () => {
    if (!approval || locked) return;
    await mutateWork(workId, (c) => reviseFrom(c.work, result, approval, c.backdrops));
    void logEvent('revise', workId, { round: result.round, slot: result.slot });
  };

  const toast = useToast();
  const [exportProblem, setExportProblem] = useState<string | null>(null);
  const download = async () => {
    setExportProblem(null);
    const r = await exportResult(ctx.work.name, result);
    if (!r.ok) setExportProblem(`没有导出：${r.reason}`);
    else toast('已开始下载', `第 ${result.round} 轮候选 ${result.slot + 1}，原图`);
  };

  return (
    <div className="flex min-w-0 flex-col gap-2.5" role="group" aria-label={`第 ${result.round} 轮候选 ${result.slot + 1}`}>
      <a href={url ?? undefined} target="_blank" rel="noreferrer" className={`grid ${ratioClass[ratio]} cursor-zoom-in place-items-center overflow-hidden rounded-lg bg-soft`} aria-label={`查看候选 ${result.slot + 1} 大图`}>
        {url &&
          (fresh ? (
            <RefineFrame status="complete" aspectRatio={RATIO_CSS[ratio]} width={1000} radius={0} stageDuration={160} labels={{ complete: '生成好了' }} ariaLabel={`候选 ${result.slot + 1}`} className="size-full">
              {/* eslint-disable-next-line @next/next/no-img-element -- 本地数据库里的生成结果 */}
              <img src={url} alt="" />
            </RefineFrame>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- 本地数据库里的生成结果
            <img src={url} alt={`候选 ${result.slot + 1}`} className="size-full object-cover" />
          ))}
        {missing && <MissingImage />}
      </a>
      {parent && (
        <p className="-mt-1 text-label text-muted">
          改自第 {parent.round} 轮候选 {parent.slot + 1}
        </p>
      )}
      <div className="flex flex-col gap-1.5 text-aux text-ink-2">
        <VerdictRow
          label="像实物"
          value={result.verdict.real}
          okText="像"
          badText="不像"
          onPick={(v) => pick('real', v)}
          extra={
            <button type="button" className={`ml-auto ${linkClass}`} onClick={() => setComparing(true)}>
              对照原图
            </button>
          }
        />
        <VerdictRow label="风格" value={result.verdict.style} okText="对" badText="不对" onPick={(v) => pick('style', v)} />
        {anyBad && (
          <>
            <div className="flex flex-wrap gap-1">
              {[...(result.verdict.real === 'bad' ? ISSUES.real : []), ...(result.verdict.style === 'bad' ? ISSUES.style : [])].map((i) => (
                <button key={i} type="button" className="choice !h-6 !px-2.5 !text-aux" aria-pressed={result.issues.includes(i)} onClick={() => toggleIssue(i)}>
                  {i}
                </button>
              ))}
            </div>
            <DraftInput
              ref={noteRef}
              className="field !min-h-7 !text-aux"
              name={`note-${result.id}`}
              aria-label="具体哪里不对"
              placeholder="具体哪里不对？比如：链子变长了"
              value={result.note}
              onCommit={saveNote}
            />
            <button
              type="button"
              className="btn btn-outline btn-sm self-start"
              disabled={busy || locked}
              onClick={async () => {
                const note = (noteRef.current?.value ?? result.note).trim();
                if (note !== result.note) saveNote(note);
                await revise();
                const parts = [
                  result.verdict.real === 'bad' ? '不像实物' : '',
                  result.verdict.style === 'bad' ? '风格不对' : '',
                  result.issues.length ? `问题在${result.issues.join('、')}` : '',
                  note,
                ].filter(Boolean);
                askAgent(`第 ${result.round} 轮候选 ${result.slot + 1}：${parts.join('，')}。帮我改一下方案。`);
              }}
            >
              告诉小间哪里不对
            </button>
          </>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {ok && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void download()}>
              <Icon name="download" />
              导出
            </button>
          )}
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            disabled={locked || !approval}
            title={locked ? '正在生成，等这一轮结束再改' : undefined}
            onClick={async () => {
              await revise();
              setViewing('placement');
            }}
          >
            从这一版修改
          </button>
          <button type="button" className="btn btn-quiet btn-sm" aria-pressed={inCompare} onClick={onCompare}>
            {inCompare ? '取消对比' : '加入对比'}
          </button>
        </div>
        {ok && <p className="text-label text-muted">{AI_NOTICE}</p>}
        {result.exports.length > 0 && (
          <label className="flex items-center gap-1.5 text-aux text-muted">
            <input
              type="checkbox"
              checked={!!result.published}
              onChange={(e) => {
                const on = e.target.checked;
                patch((r) => {
                  r.published = on ? Date.now() : undefined;
                });
                void logEvent(on ? 'publish' : 'unpublish', result.workId, { round: result.round, slot: result.slot });
              }}
            />
            已经拿去发布了
          </label>
        )}
        {exportProblem && (
          <p role="alert" className="text-aux text-bad">
            {exportProblem}
          </p>
        )}
      </div>
      <CompareModal open={comparing} onClose={() => setComparing(false)} result={result} />
    </div>
  );
}

// 补齐这一张：能不能补和 retrySlot 同一套条件（retryCheck），不能补时写明原因
function FailedSlot({ round, slot, error, ratio }: { round: number; slot: number; error?: string; ratio: Ratio }) {
  const { ctx, workId } = useWorkspace();
  const [pending, setPending] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const check = retryCheck(ctx.tasks, workId, 'scene', round, slot);
  const blocked = check.ok ? null : check.reason;
  return (
    <div className="flex flex-col gap-2">
      <RefineFrame
        status="error"
        aspectRatio={RATIO_CSS[ratio]}
        width={1000}
        radius={8}
        ariaLabel={`候选 ${slot + 1}：没有生成出来`}
        retryLabel={pending ? '提交中…' : '补齐这一张'}
        retryDisabled={pending || !!blocked}
        onRetry={async () => {
          setPending(true);
          const r = await retrySlot(workId, 'scene', round, slot);
          setPending(false);
          setReason(r.ok ? null : r.reasons.join('；'));
        }}
      />
      <p className="text-aux text-bad">候选 {slot + 1} 没有生成出来：{error ?? '原因未知'}</p>
      {(blocked ?? reason) && <p className="text-aux text-warn">{blocked ? `现在不能补齐：${blocked}` : reason}</p>}
    </div>
  );
}

// 这一轮批准时的方案：验收风格时对照（AC-09.1），也是结果的来历（AC-10.3）
function RoundPlan({ approval, backdropName }: { approval: SceneApproval; backdropName: string }) {
  const s = approval.snapshot;
  return (
    <details className="text-aux text-ink-2">
      <summary className="w-fit cursor-pointer select-none text-muted hover:text-ink">这一轮的方案</summary>
      <dl className="mt-2 grid max-w-[720px] grid-cols-[64px_1fr] gap-x-3 gap-y-1">
        <dt className="text-muted">背景图</dt>
        <dd>{backdropName}</dd>
        <dt className="text-muted">参考图</dt>
        <dd>{s.detailId ? '背景图＋细节照＋正面、侧面三视图（特写）' : '背景图＋三视图'}</dd>
        {shownSceneKeys(s.style.framing).map((k) => (
          <div key={k} className="contents">
            <dt className="text-muted">{STYLE_SHORT[k]}</dt>
            <dd>{s.style[k] || STYLE_EMPTY[k] || '—'}</dd>
          </div>
        ))}
        {s.summary && (
          <>
            <dt className="text-muted">想表达</dt>
            <dd>{s.summary.express}</dd>
            <dt className="text-muted">感受</dt>
            <dd>{s.summary.feel || '—'}</dd>
            <dt className="text-muted">避免</dt>
            <dd>{s.summary.avoid || '—'}</dd>
          </>
        )}
        <dt className="text-muted">提示词</dt>
        <dd className="whitespace-pre-wrap font-mono text-label leading-relaxed text-muted">{s.prompt}</dd>
      </dl>
    </details>
  );
}

function Round({ round, approval, isCurrent, compare, toggleCompare }: { round: number; approval: SceneApproval | undefined; isCurrent: boolean; compare: string[]; toggleCompare: (id: string) => void }) {
  const { ctx, workId } = useWorkspace();
  const ratio = approval?.snapshot.ratio ?? ctx.work.ratio;
  const backdrop = useBackdropRef(approval?.snapshot.backdropId);
  const backdropName = backdrop ? `「${backdrop.name}」${backdrop.deleted ? '（已从模板库删除）' : ''}` : '—';
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2 text-aux text-muted">
          <h3 className="text-block font-semibold text-ink">第 {round} 轮</h3>
          {approval && (
            <span>
              第 {approval.version} 版方案 · {ratio} · {imageModel(approval.snapshot.imageModel)?.label ?? approval.snapshot.imageModel} · 背景{backdropName}
            </span>
          )}
          {!isCurrent && <span className="chip">基于之前的方案</span>}
        </div>
        {approval && <RoundPlan approval={approval} backdropName={backdropName} />}
      </div>
      <div className="grid grid-cols-[repeat(2,minmax(0,320px))] gap-5">
        {roundSlots().map((slot) => {
          const result = ctx.results.find((r) => r.round === round && r.slot === slot);
          if (result) return <Candidate key={slot} result={result} ratio={ratio} approval={approval} comparing={compare.includes(result.id)} onCompare={() => toggleCompare(result.id)} />;
          const st = slotState(ctx.tasks, workId, 'scene', round, slot);
          const last = lastSlotTask(ctx.tasks, workId, 'scene', round, slot);
          if (st === 'failed') return <FailedSlot key={slot} round={round} slot={slot} error={last?.error} ratio={ratio} />;
          // 生成中（React Bits Refine Frame）：还没有图，只显示扫光和状态；结果出来后在 Candidate 里用真实结果做细化动画
          return (
            <RefineFrame
              key={slot}
              status={last?.status === 'queued' ? 'queued' : 'generating'}
              aspectRatio={RATIO_CSS[ratio]}
              width={1000}
              radius={8}
              labels={{ queued: '正在提交…', generating: '生成中，通常要一两分钟' }}
              ariaLabel={`候选 ${slot + 1}：${last?.status === 'queued' ? '正在提交' : '生成中'}`}
            />
          );
        })}
      </div>
    </section>
  );
}

// 两版对比（AC-09.5）：并排看图、比例、方案版本和验收，列出两版方案的差别
function CompareView({ ids, approvals, onClose }: { ids: string[]; approvals: SceneApproval[]; onClose: () => void }) {
  const { ctx } = useWorkspace();
  const items = ids.map((id) => ctx.results.find((r) => r.id === id)).filter((r): r is Result => !!r);
  if (items.length < 2) return null;
  const [a, b] = items;
  const ap = (r: Result) => approvals.find((x) => x.id === r.approvalId);
  const pa = ap(a);
  const pb = ap(b);
  const diff = pa && pb ? diffSceneSnapshot(pa.snapshot, pb.snapshot) : [];
  const col = (r: Result, p: SceneApproval | undefined) => (
    <CompareColumn key={r.id} result={r} approval={p} />
  );
  return (
    <section className="flex flex-col gap-3 rounded-xl bg-white px-5 py-[18px]">
      <div className="flex items-center gap-2">
        <h3 className="text-block font-semibold">两版对比</h3>
        <span className="text-aux text-muted">
          {pa && pb && pa.id === pb.id ? '两张来自同一版方案' : diff.length ? `方案差别：${diff.join('、')}` : '两版方案内容相同'}
        </span>
        <button type="button" className="btn btn-quiet btn-sm ml-auto" onClick={onClose}>
          关闭对比
        </button>
      </div>
      <div className="grid grid-cols-2 gap-5">
        {col(a, pa)}
        {col(b, pb)}
      </div>
    </section>
  );
}

function CompareColumn({ result, approval }: { result: Result; approval: SceneApproval | undefined }) {
  const url = useBlobUrl(result.blobId);
  const s = approval?.snapshot;
  const backdrop = useBackdropRef(s?.backdropId);
  const rows: [string, string][] = [
    ['来源', `第 ${result.round} 轮候选 ${result.slot + 1}`],
    ['方案', approval ? `第 ${approval.version} 版` : '—'],
    ['比例', s?.ratio ?? '—'],
    ['模型', s ? (imageModel(s.imageModel)?.label ?? s.imageModel) : '—'],
    ['背景图', backdrop?.name ?? '—'],
    ['景别', s ? s.style.framing || STYLE_EMPTY.framing! : '—'],
    ['摆放', s?.style.placement || '—'],
    ['构图', s?.style.composition || '—'],
    ['验收', `像实物 ${VERDICT_SHORT.real[result.verdict.real]} · 风格 ${VERDICT_SHORT.style[result.verdict.style]}`],
  ];
  if (result.issues.length) rows.push(['问题', result.issues.join('、')]);
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div className="grid max-h-[420px] place-items-center overflow-hidden rounded-lg bg-soft" style={{ aspectRatio: `${result.width} / ${result.height}` }}>
        {url && (
          // 限制图片本身的宽高：框被 420px 截短时，网格行仍按截短前的高度算，size-full 会让竖图下沿被裁掉（BC-012）
          // eslint-disable-next-line @next/next/no-img-element -- 本地数据库里的生成结果
          <img src={url} alt={`第 ${result.round} 轮候选 ${result.slot + 1}`} className="max-h-[420px] max-w-full" />
        )}
      </div>
      <dl className="grid grid-cols-[48px_1fr] gap-x-3 gap-y-1 text-aux text-ink-2">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

const isScene = (a: Approval): a is SceneApproval => a.kind === 'scene';

// 出图（PRD FR-08、FR-09）：背景图＋三视图合成两张，状态如实显示；每张分别验收还原度和风格，两项都满意才算完成
export function ResultStep() {
  const { ctx, workId } = useWorkspace();
  const approvals = (useLiveQuery(() => db().approvals.where('workId').equals(workId).toArray(), [workId]) ?? []).filter(isScene);
  const rounds = [...new Set(ctx.tasks.filter((t) => t.kind === 'scene' && t.round != null).map((t) => t.round!))].sort((a, b) => b - a);
  const valid = sceneApprovalStatus(ctx).kind === 'valid';
  const [compare, setCompare] = useState<string[]>([]);
  // 最多对比两张：再选一张时替换最早选的
  const toggleCompare = (id: string) => setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id].slice(-2)));

  return (
    <div className="flex flex-col gap-8">
      <StepHead step="result" />
      {ctx.results.length > 0 && (
        <p className="-mt-6 text-aux text-muted">
          {/* 验收只代表用户满意（AC-09.6） */}
          两项都满意才能导出。验收只代表你满意，不保证和实物一致、符合平台规则。
          {compare.length === 1 && ' 再选一张就能对比。'}
        </p>
      )}
      {compare.length === 2 && <CompareView ids={compare} approvals={approvals} onClose={() => setCompare([])} />}
      {rounds.length === 0 ? (
        <div className="flex min-h-[40vh] flex-col items-center justify-center gap-1.5 text-center text-muted">
          <Icon name="image" className="mb-1.5 size-7 text-faint [stroke-width:1.2]" />
          <strong className="text-block font-medium text-ink-2">还没有生成结果</strong>
        </div>
      ) : (
        rounds.map((r) => {
          const approval = approvals.find((a) => a.usedRound === r);
          return <Round key={r} round={r} approval={approval} isCurrent={valid && ctx.approval?.usedRound === r} compare={compare} toggleCompare={toggleCompare} />;
        })
      )}
    </div>
  );
}

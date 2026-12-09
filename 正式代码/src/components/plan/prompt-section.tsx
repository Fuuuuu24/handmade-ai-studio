'use client';

import { useState } from 'react';
import { errorText } from '@/client/api';
import { editWork } from '@/client/work-store';
import {
  backdropPromptStatus,
  backdropPromptWriteBlocker,
  PROMPT_NAMES,
  scenePromptStatus,
  scenePromptWriteBlocker,
} from '@/domain/approval';
import type { PromptKind } from '@/domain/types';
import { editPrompt, markPromptChecked, promptOf, revertPrompt } from '@/domain/work';
import { DraftTextarea } from '@/components/ui/draft-field';
import { Icon } from '@/components/ui/icon';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/components/workspace/context';
import WarmTooltip from '@/components/bits/WarmTooltip/WarmTooltip';
import { ApproveButton } from './approve-button';
import { BlockerList } from './plan-summary';

// 复制整段提示词（2026-12-09 ⑥）：成功时右下角轻提示；失败（比如浏览器不让这个页面写剪贴板）在原位置说明，不会自己消失
function CopyPrompt({ text, name }: { text: string; name: string }) {
  const toast = useToast();
  const [problem, setProblem] = useState<string | null>(null);
  const empty = !text.trim();
  return (
    <>
      <WarmTooltip content={`复制${name}`} disabled={empty}>
        <button
          type="button"
          className="icon-btn"
          aria-label={`复制${name}`}
          disabled={empty}
          onClick={async () => {
            setProblem(null);
            try {
              if (!navigator.clipboard) throw new Error('浏览器不让这个页面写剪贴板');
              await navigator.clipboard.writeText(text);
              toast(`已复制${name}`);
            } catch (e) {
              setProblem(`没复制上：${errorText(e)}`);
            }
          }}
        >
          <Icon name="copy" />
        </button>
      </WarmTooltip>
      {problem && (
        <span role="alert" className="text-aux text-bad">
          {problem}
        </span>
      )}
    </>
  );
}

// 提示词（背景、合成各一段，PRD AC-07.2、AC-07.2a）：由小间撰写，用户可以直接改；改后要核对，过期要重写或确认。
// 「批准并生成」的滑块放在标题行右边，批准前还缺什么紧贴在标题下面（2026-12-09 ④）：提示词再长也不用往下翻。
// 提示词的状态（过期、待核对、有矛盾）只在标题旁的标签和「还缺」里说一次
export function PromptSection({ kind, locked }: { kind: PromptKind; locked: boolean }) {
  const { ctx, workId, askAgent, busy } = useWorkspace();
  const prompt = promptOf(ctx.work, kind);
  const name = PROMPT_NAMES[kind];
  const ps = kind === 'backdrop' ? backdropPromptStatus(ctx.work, ctx.backdropBasis) : scenePromptStatus(ctx.work, ctx.basis);
  // 小间写不了的时候说明原因，「让小间写」先灰掉，不白发一次请求（UX-02）
  const wait = kind === 'backdrop' ? backdropPromptWriteBlocker(ctx.work) : scenePromptWriteBlocker(ctx);
  const basisOf = (c: typeof ctx) => (kind === 'backdrop' ? c.backdropBasis : c.basis);

  const chip = {
    missing: <span className="chip">还没写</span>,
    stale: <span className="chip chip-warn">可能过期</span>,
    unchecked: <span className="chip chip-warn">待核对</span>,
    conflict: <span className="chip chip-bad">有矛盾</span>,
    ok: <span className="chip chip-ok">有效</span>,
  }[ps.kind];

  return (
    <section className="flex flex-col gap-2.5 rounded-xl bg-white px-5 py-[18px]" aria-labelledby={`prompt-${kind}-title`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-h-10 flex-wrap items-center gap-2">
          <h3 id={`prompt-${kind}-title`} className="text-block font-semibold">
            {name}
          </h3>
          {chip}
          {prompt?.edited && <span className="chip">已手动修改</span>}
          <CopyPrompt text={prompt?.text ?? ''} name={name} />
        </div>
        <ApproveButton kind={kind} className="max-w-[280px] items-end" />
      </div>
      <BlockerList kind={kind} />
      {wait && (
        <p className="text-aux text-ink-2">
          {wait.text}，处理完小间才能{prompt?.text.trim() ? '改' : '写'}{name}。
        </p>
      )}
      <label htmlFor={`prompt-${kind}`} className="sr-only">
        完整{name}
      </label>
      <DraftTextarea
        id={`prompt-${kind}`}
        name={`prompt-${kind}`}
        className="field max-h-56 min-h-24 overflow-y-auto font-mono text-aux leading-[1.8] text-ink-2"
        placeholder={`方案定好后，小间会在这里写出完整${name}`}
        disabled={locked}
        value={prompt?.text ?? ''}
        onCommit={(text) => text.trim() && editWork(workId, (c) => editPrompt(c.work, kind, text, basisOf(c)))}
      />
      <div className="flex flex-wrap gap-2">
        {(ps.kind === 'missing' || ps.kind === 'stale') && (
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={busy || locked || !!wait}
            onClick={() => askAgent(ps.kind === 'missing' ? `请按现在的方案写${name}` : `方案改了，请按现在的方案重写${name}`)}
          >
            {ps.kind === 'missing' ? '让小间写' : '让小间重写'}
          </button>
        )}
        {/* 小间不可用时也能继续（AC-11.6）：自己对照改动，确认提示词仍然适用 */}
        {ps.kind === 'stale' && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={locked} onClick={() => editWork(workId, (c) => markPromptChecked(c.work, kind, basisOf(c)))}>
            我核对过，仍然适用
          </button>
        )}
        {(ps.kind === 'unchecked' || ps.kind === 'conflict') && (
          <>
            <button type="button" className="btn btn-outline btn-sm" disabled={busy || locked} onClick={() => askAgent(`我改了${name}，帮我核对一下和方案是否一致`)}>
              让小间核对
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={locked} onClick={() => editWork(workId, (c) => markPromptChecked(c.work, kind, basisOf(c)))}>
              我已核对，两者一致
            </button>
          </>
        )}
        {prompt?.edited && prompt.original && (
          <button type="button" className="btn btn-quiet btn-sm" disabled={locked} onClick={() => editWork(workId, (c) => revertPrompt(c.work, kind))}>
            撤销手改
          </button>
        )}
      </div>
    </section>
  );
}

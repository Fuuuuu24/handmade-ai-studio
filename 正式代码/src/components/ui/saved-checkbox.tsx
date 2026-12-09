'use client';

import { useRef, useState, type ReactNode } from 'react';
import { errorText } from '@/client/api';
import { describeStorageError, reportedInSaveStatus } from '@/data/save';

/* 勾了就存进作品的勾选框（「暂无明确故事」、信息的「未知」）。
   勾选值要在点的那一刻读：受控勾选框在事件处理完后会被 React 复原成旧值，等异步保存的回调里再读 e.target.checked
   只能读到旧值，存回去等于没改（2026-12-09 ①）。点了先显示新值，保存按顺序进行，连续快点以最后一下为准；
   数据库里的值跟上来后改回显示数据库的值。最后一下没存上时退回数据库里的值，并在旁边说明原因，不会自己消失。 */

type Pending = { value: boolean; saved: boolean };

export function SavedCheckbox({
  checked,
  disabled,
  onSave,
  className = '',
  children,
}: {
  checked: boolean; // 数据库里的值
  disabled?: boolean;
  onSave: (checked: boolean) => Promise<unknown>;
  className?: string;
  children: ReactNode;
}) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [prev, setPrev] = useState(checked);
  const seq = useRef(0);

  // 渲染时按上一次的值调整（不用副作用）：最后一下已经存好，数据库里的值跟上来了、或者又被别处（比如小间）改了，就以数据库为准
  if (prev !== checked) setPrev(checked);
  if (pending?.saved && (prev !== checked || pending.value === checked)) setPending(null);

  return (
    <span className="flex flex-col gap-0.5">
      <label className={className}>
        <input
          type="checkbox"
          checked={pending ? pending.value : checked}
          disabled={disabled}
          onChange={(e) => {
            const value = e.target.checked;
            const n = ++seq.current;
            setPending({ value, saved: false });
            setProblem(null);
            onSave(value).then(
              () => {
                if (seq.current === n) setPending((p) => (p ? { ...p, saved: true } : p));
              },
              (err: unknown) => {
                if (seq.current !== n) return;
                setPending(null);
                // 写入失败用顶栏保存状态的说法（存储满了、无痕模式等）；写入之前就失败的照原样说
                setProblem(reportedInSaveStatus(err) ? describeStorageError(err) : `没存上：${errorText(err)}`);
              },
            );
          }}
        />
        {children}
      </label>
      {problem && (
        <span role="alert" className="text-label text-bad">
          {problem}
        </span>
      )}
    </span>
  );
}

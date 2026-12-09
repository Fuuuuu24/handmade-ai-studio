import { describe, expect, it } from 'vitest';
import { doing, recordText } from './tool-record';

// message、changes 的写法照执行器（agent/executors.ts）的真实返回
describe('recordText：对话里的操作记录只写做了什么、改了哪些（AC-11.4）', () => {
  it('写给小间看的长句换成「做了什么：改动清单」', () => {
    const out = {
      ok: true,
      message: '已写成待确认建议：品类「耳饰」、材料「925 银」（用户接受或同意你代点后才生效）',
      changes: ['品类「耳饰」', '材料「925 银」'],
    };
    expect(recordText('update_info', out)).toBe('写信息建议，等你确认：品类「耳饰」、材料「925 银」');
    expect(recordText('use_backdrop', { ok: true, message: '已选用背景图「雨后清晨」（内置模板，暂无参数）；背景做法换成了「用模板库里的」', changes: ['背景图「雨后清晨」'] })).toBe(
      '选用模板库里的背景：背景图「雨后清晨」',
    );
  });

  it('代点的几样用分号隔开（每样里可能有顿号）', () => {
    const out = { ok: true, message: '替用户点了：正面三视图可以用；背面三视图可以用（用户说「可以」）', changes: ['正面三视图可以用', '背面三视图可以用'] };
    expect(recordText('confirm_for_user', out)).toBe('替你点：正面三视图可以用；背面三视图可以用');
  });

  it('改动清单只是重复工具名的，只写做了什么', () => {
    expect(recordText('draft_prompt', { ok: true, message: '已写好合成提示词，可以请用户批准了', changes: ['合成提示词'] })).toBe('写合成提示词');
    expect(recordText('draft_summary', { ok: true, message: '已起草共创总结；确认后生效：……或你用 ask_confirm 问过、他同意后代点', changes: ['共创总结（草稿）'] })).toBe(
      '起草共创总结',
    );
  });

  it('推进下一步和删除只写改动清单；推进下一步没有清单时只取第一行，不把整页内容放进对话', () => {
    const page = '已推进到「信息」，画布切过去了。「商品」这一页现在的内容：\n- 三视图：正面已确认';
    expect(recordText('next_step', { ok: true, message: page, changes: ['推进到「信息」'] })).toBe('推进到「信息」');
    expect(recordText('next_step', { ok: true, message: page })).toBe('已推进到「信息」，画布切过去了。「商品」这一页现在的内容：');
    expect(recordText('request_delete', { ok: true, message: '用户确认了，「苔绿晨光」已从模板库删除；已经选了它的作品照常可用', changes: ['删除背景图「苔绿晨光」'] })).toBe(
      '删除背景图「苔绿晨光」',
    );
  });

  it('不在表里的、被拒绝的、没有改动清单的，照常显示原句', () => {
    expect(recordText('rename_work', { ok: true, message: '作品改名为「银杏耳坠」', changes: ['作品名「银杏耳坠」'] })).toBe('作品改名为「银杏耳坠」');
    expect(recordText('update_info', { ok: false, message: '没写要建议或撤回的信息' })).toBe('没写要建议或撤回的信息');
    expect(recordText('request_delete', { ok: false, message: '用户取消了，「苔绿晨光」还在模板库里' })).toBe('用户取消了，「苔绿晨光」还在模板库里');
    expect(recordText('use_backdrop', { ok: true, message: '背景本来就是「雨后清晨」' })).toBe('背景本来就是「雨后清晨」');
  });

  it('替你点只点成一部分：没点成的也写进记录（代码审查 2026-12-09，不吞掉失败）', () => {
    const out = { ok: true, message: '替用户点了：正面三视图可以用（用户说「同意」）；没点成：选这张背景（背景正在生成）', changes: ['正面三视图可以用', '没点成：选这张背景（背景正在生成）'] };
    expect(recordText('confirm_for_user', out)).toBe('替你点：正面三视图可以用；没点成：选这张背景（背景正在生成）');
  });

  it('doing：没登记的工具名原样返回', () => {
    expect(doing('update_info')).toBe('写信息建议，等你确认');
    expect(doing('some_new_tool')).toBe('some_new_tool');
  });
});

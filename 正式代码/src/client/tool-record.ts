import type { ToolName, ToolOutput } from '@/agent/tools';

/* 小间每次调用工具，在对话里留的那一行记录（AC-11.4）：做了什么、改了哪些 */

const TOOL_DOING: Record<ToolName, string> = {
  update_info: '写信息建议，等你确认',
  rename_work: '改作品名',
  set_photo_kind: '给照片分类',
  propose_views: '准备生成三视图',
  record_story: '记下你说的',
  draft_summary: '起草共创总结',
  set_style: '调整风格',
  set_backdrop_mode: '换背景的做法',
  use_backdrop: '选用模板库里的背景',
  redesign_backdrop: '放开选定的背景',
  rename_backdrop: '给背景图改名',
  draft_backdrop_prompt: '写背景提示词',
  set_ratio: '设置比例',
  pick_detail_photo: '选特写用的细节照',
  draft_prompt: '写合成提示词',
  resolve_prompt_sync: '核对手改的提示词',
  request_approval: '准备批准卡片',
  propose_retry: '准备补齐',
  offer_picks: '准备几个方向',
  set_image_model: '换生图模型',
  note_feedback: '记下你的意见',
  offer_export: '准备下载',
  note_followup: '记下后续需求',
  ask_confirm: '准备问你',
  confirm_for_user: '替你点',
  next_step: '推进到下一步',
  show_step: '切换画布',
  request_delete: '等你确认',
};
export const doing = (name: string) => TOOL_DOING[name as ToolName] ?? name;

// 执行器的 message 是写给小间看的（「请用户……」「你代点后才生效」），这几样在对话里改用简短的改动清单（changes）：
// list 写「做了什么：改了哪些」；label 的改动清单只是重复工具名，只写做了什么；bare 只写改动清单。
// 不在表里的照常显示 message（「作品改名为……」「合成比例改为……」这类本来就是写给用户看的）
const BRIEF: Partial<Record<ToolName, 'list' | 'label' | 'bare'>> = {
  update_info: 'list',
  set_style: 'list',
  use_backdrop: 'list',
  confirm_for_user: 'list',
  draft_summary: 'label',
  redesign_backdrop: 'label',
  draft_backdrop_prompt: 'label',
  draft_prompt: 'label',
  pick_detail_photo: 'label',
  next_step: 'bare',
  request_delete: 'bare',
};

// 执行成功的记录文字；被拒绝时照常显示原因（message）
export function recordText(name: string, out: ToolOutput): string {
  const brief = BRIEF[name as ToolName];
  // 推进下一步的 message 里带着整页内容（给小间看的），没有改动清单时也只取第一行
  if (out.ok && name === 'next_step' && !out.changes?.length) return out.message.split('\n')[0];
  if (!out.ok || !brief || !out.changes?.length) return out.message;
  const list = out.changes.join(name === 'confirm_for_user' ? '；' : '、');
  return brief === 'label' ? doing(name) : brief === 'bare' ? list : `${doing(name)}：${list}`;
}

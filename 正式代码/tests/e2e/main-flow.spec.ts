import { expect, test, type Locator, type Page } from '@playwright/test';

/* 全流程（技术写法第 9 节、13.11）：假对话模型按「【测试：xxx】」标记调用工具，假生图网关按任务类型出测试图
   （TEST VIEW／TEST BACKDROP／TEST IMAGE），不调用模型、不花钱。v0.6 两套流程：
   首页开始＝商品 → 信息 → 背景 → 摆放 → 出图；套用模板＝背景 → 商品 → 信息 → 摆放 → 出图。 */

// 在浏览器里画一张测试图（不用第三方照片）。在空白页上画并缓存：开发服务器首次编译时会刷新页面，打断正在执行的脚本
let photo: Buffer | null = null;
async function testPhoto(page: Page): Promise<Buffer> {
  if (photo) return photo;
  const blank = await page.context().newPage();
  const dataUrl = await blank.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 900;
    const g = c.getContext('2d')!;
    g.fillStyle = '#e8e4dc';
    g.fillRect(0, 0, 1200, 900);
    g.strokeStyle = '#8a8a8a';
    g.lineWidth = 14;
    g.beginPath();
    g.arc(450, 450, 160, 0, Math.PI * 2);
    g.arc(750, 450, 160, 0, Math.PI * 2);
    g.stroke();
    return c.toDataURL('image/jpeg', 0.9);
  });
  await blank.close();
  photo = Buffer.from(dataUrl.split(',')[1], 'base64');
  return photo;
}

const chat = (page: Page) => page.getByRole('region', { name: '和小间对话' });
const canvas = (page: Page) => page.getByRole('region', { name: '画布' });
const step = (page: Page, name: string) => page.getByRole('navigation', { name: '流程进度' }).getByRole('button', { name: new RegExp(`^${name}`) });
const ANGLES = ['正面', '侧面', '背面'] as const;
const angle = (page: Page, name: string) => canvas(page).getByRole('group', { name });

// 批准是滑动确认（Slide Commit），只认真实指针；测试走键盘：聚焦后按 End
async function approveBy(slider: Locator) {
  await expect(slider).not.toHaveAttribute('aria-disabled', 'true');
  await slider.focus();
  await slider.press('End');
}

// 发一句话。浏览器会在小间空闲时代发交接和通知（技术写法 13.12），先等它回完再发；发出后确认这句出现在对话里。
// settle=false：不等小间回完（小间发起的确认框开着时，要等测试去点）
async function say(page: Page, text: string, { settle = true } = {}) {
  const box = chat(page).getByRole('textbox', { name: '和小间说' });
  const send = chat(page).getByRole('button', { name: '发送' });
  for (let i = 0; ; i++) {
    await expect(send).toBeVisible({ timeout: 30_000 });
    await box.fill(text);
    await box.press('Enter');
    try {
      await expect(chat(page).getByText(text, { exact: true }).last()).toBeVisible({ timeout: 3000 });
      break;
    } catch (e) {
      if (i >= 2) throw e;
    }
  }
  if (settle) await expect(send).toBeVisible({ timeout: 30_000 });
}

// 从首页开始（流程一）：只说一句话
async function startHome(page: Page, text = '这是我做的耳坠') {
  await page.goto('/');
  await page.getByRole('textbox', { name: '说说你的作品' }).fill(text);
  await page.getByRole('button', { name: '开始' }).click();
  await page.waitForURL(/\/works\/work_/);
  await expect(page.getByText('测试模式 · 对话和图片都不是 AI')).toBeVisible();
  await expect(chat(page).getByRole('button', { name: '发送' })).toBeVisible({ timeout: 30_000 });
}

// 在「商品」里把正面、侧面、背面三张照片传进各自的位置（点上传位，用文件选择框传）
async function uploadAngles(page: Page) {
  const buffer = await testPhoto(page);
  await step(page, '商品').click();
  for (const name of ANGLES) {
    const chooser = page.waitForEvent('filechooser');
    await angle(page, name).getByRole('button', { name: `上传${name}照片` }).click();
    await (await chooser).setFiles({ name: `${name}.jpg`, mimeType: 'image/jpeg', buffer });
    await expect(angle(page, name).getByRole('img', { name: `${name}照片` })).toBeVisible();
  }
}

// 对照确认一个角度的三视图（假网关几秒出图，查询间隔 6 秒）
async function confirmView(page: Page, name: string) {
  const open = angle(page, name).getByRole('button', { name: `对照${name}三视图` });
  await expect(open).toBeEnabled({ timeout: 60_000 });
  await open.click();
  const dialog = page.getByRole('dialog', { name: `对照${name}三视图` });
  await expect(dialog.getByRole('img', { name: `${name}原图` })).toBeVisible();
  await dialog.getByRole('button', { name: '可以用' }).click();
  await expect(dialog).toBeHidden();
  // 三张都确认后商品这一步完成，画布可能跟到当前该做的一步；回到「商品」再看
  if (!(await angle(page, name).isVisible())) await step(page, '商品').click();
  await expect(angle(page, name).getByText('已确认')).toBeVisible();
}

test.describe('商品：正面、侧面、背面和三视图（PRD FR-02、4.3）', () => {
  test('三张照片放进三个角度，生成三视图，逐张对照确认；不像的单独重做那一张', async ({ page }, info) => {
    await startHome(page);
    // 流程一：商品是第一步
    await expect(step(page, '商品')).toHaveAccessibleName(/当前/);
    // 缺照片时「生成三视图」不能点，写明缺哪张（AC-02.1）
    await expect(canvas(page).getByRole('button', { name: '生成三视图' })).toBeDisabled();
    await expect(canvas(page).getByText('还缺正面、侧面、背面照片，三张都有才能生成三视图')).toBeVisible();

    await uploadAngles(page);
    await expect(canvas(page).getByText('3 张白底图', { exact: true })).toBeVisible();
    await canvas(page).getByRole('button', { name: '生成三视图' }).click();
    for (const name of ANGLES) await confirmView(page, name);
    await expect(canvas(page).getByText('三视图 3/3', { exact: true })).toBeVisible();
    await expect(step(page, '商品')).toHaveAccessibleName(/完成/);
    await page.screenshot({ path: info.outputPath('product-confirmed.png') });

    // 不像的单独重做：新出的一张要重新确认，商品这一步回到没完成（AC-02.3）
    await angle(page, '侧面').getByRole('button', { name: '重做' }).click();
    await expect(angle(page, '侧面').getByText('重做中…')).toBeVisible();
    await expect(angle(page, '侧面').getByText('待确认')).toBeVisible({ timeout: 60_000 });
    await expect(canvas(page).getByText('三视图 2/3', { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('ask-partial.png') });
    await confirmView(page, '侧面');
    await expect(canvas(page).getByText('三视图 3/3', { exact: true })).toBeVisible();
  });

  test('小间只能提议生成三视图：缺照片时拒绝；卡片上点了才生成（PRD 4.2 第 1 条）', async ({ page }) => {
    await startHome(page);
    await say(page, '帮我生成三视图【测试：三视图】');
    await expect(chat(page).getByText('不能生成三视图：还缺正面、侧面、背面照片，三张都有才能生成三视图')).toBeVisible();

    await uploadAngles(page);
    await say(page, '照片都传好了【测试：三视图】');
    const card = chat(page).getByText('生成三视图？').locator('xpath=ancestor::div[contains(@class,"rounded-[14px]")]');
    await expect(card).toBeVisible();
    // 卡片放出来时还没有生成
    await expect(canvas(page).getByText('生成中')).toHaveCount(0);
    await card.getByRole('button', { name: '生成 3 张' }).click();
    await expect(chat(page).getByText('已开始生成三视图，出来后到「商品」里逐张对照确认')).toBeVisible();
    for (const name of ANGLES) await confirmView(page, name);
  });

  test('首页带过去的照片先放「未分类」，选了类型才进对应的角度；换进已有照片的角度，原来那张退回未分类', async ({ page }) => {
    const buffer = await testPhoto(page);
    await page.goto('/');
    await page.locator('input[type="file"]').setInputFiles({ name: 'test.jpg', mimeType: 'image/jpeg', buffer });
    await page.getByRole('textbox', { name: '说说你的作品' }).fill('这是我做的耳坠');
    await page.getByRole('button', { name: '开始' }).click();
    await page.waitForURL(/\/works\/work_/);
    await step(page, '商品').click();
    await expect(canvas(page).getByRole('img', { name: '未分类照片' })).toBeVisible();
    await canvas(page).getByRole('combobox', { name: '照片类型' }).click();
    await page.getByRole('option', { name: '正面' }).click();
    await expect(angle(page, '正面').getByRole('img', { name: '正面照片' })).toBeVisible();
    await expect(canvas(page).getByRole('img', { name: '未分类照片' })).toHaveCount(0);

    // 再传一张细节照，改成正面：原来的正面退回未分类
    const chooser = page.waitForEvent('filechooser');
    await canvas(page).getByRole('button', { name: '加细节照' }).click();
    await (await chooser).setFiles({ name: 'detail.jpg', mimeType: 'image/jpeg', buffer });
    await expect(canvas(page).getByRole('img', { name: '细节照片' })).toBeVisible();
    await canvas(page).getByRole('combobox', { name: '照片类型' }).click();
    await page.getByRole('option', { name: '正面' }).click();
    await expect(canvas(page).getByRole('img', { name: '未分类照片' })).toBeVisible();
    await expect(angle(page, '正面').getByRole('img', { name: '正面照片' })).toBeVisible();
  });
});

// 小间写的信息建议逐条接受（品类、材料、尺寸）
async function acceptInfo(page: Page) {
  await say(page, '是 925 银的耳饰，长 3 厘米【测试：信息】');
  await step(page, '信息').click();
  for (let i = 0; i < 3; i++) await canvas(page).getByRole('button', { name: '接受' }).first().click();
  await expect(step(page, '信息')).toHaveAccessibleName(/完成/);
}

// 自己生成背景：共创、背景风格、背景提示词、批准，等两张都出来
async function generateBackdropRound(page: Page) {
  await step(page, '背景').click();
  await canvas(page).getByRole('button', { name: '自己生成' }).click();
  await say(page, '灵感是雨后的石阶【测试：记录】【测试：总结】');
  await step(page, '背景').click();
  await expect(canvas(page).getByText('草稿，待确认')).toBeVisible();
  await canvas(page).getByRole('button', { name: '确认总结' }).click();
  await say(page, '就按你推荐的来【测试：背景风格】【测试：背景提示词】【测试：批准背景】');
  // 对话里的背景批准卡片：批准只能由用户滑
  const card = chat(page).getByText('确认这版背景方案').locator('xpath=ancestor::div[contains(@class,"rounded-[14px]")]');
  await approveBy(card.getByRole('slider', { name: /滑动批准并生成两张背景/ }));
  await step(page, '背景').click();
  await expect(canvas(page).getByRole('heading', { name: '第 1 轮背景' })).toBeVisible();
  await expect(canvas(page).getByRole('button', { name: '用这张' })).toHaveCount(2, { timeout: 60_000 });
}

// 生成两张后在画布上选第 1 张
async function generateBackdrop(page: Page) {
  await generateBackdropRound(page);
  await canvas(page).getByRole('button', { name: '用这张' }).first().click();
  await expect(canvas(page).getByRole('button', { name: '已选定' })).toBeVisible();
}

test.describe('背景与模板库（PRD FR-04、FR-06，技术写法 13.4）', () => {
  test('自己生成背景：共创 → 背景风格 → 批准 → 两张选一张 → 沉淀进模板库；模板库里改名、删除，删掉后已经用了它的作品照常可用', async ({ page }, info) => {
    await startHome(page);
    await acceptInfo(page);
    await generateBackdrop(page);
    await expect(canvas(page).getByRole('heading', { name: '背景', level: 2 })).toBeVisible();
    await expect(step(page, '背景')).toHaveAccessibleName(/完成/);
    // 选定后背景风格只读，以背景图为准；可以重新设计
    await expect(canvas(page).getByText('以选定的背景图为准', { exact: true })).toBeVisible();
    await expect(canvas(page).getByRole('button', { name: '重新设计背景' })).toBeVisible();
    await canvas(page).getByRole('textbox', { name: '背景图的名字' }).fill('苔绿晨光');
    await canvas(page).getByRole('button', { name: '沉淀进模板库' }).click();
    await expect(canvas(page).getByText('已沉淀进模板库「苔绿晨光」')).toBeVisible();
    await page.screenshot({ path: info.outputPath('backdrop-picked.png') });
    const workUrl = page.url();

    // 模板库：沉淀的背景图带参数、来源，可以改名、删除（AC-06.1、AC-06.4）
    await page.goto('/templates');
    const name = page.getByRole('textbox', { name: '背景图的名字' });
    await expect(name).toHaveValue('苔绿晨光');
    await expect(page.getByText('出自「未命名作品」')).toBeVisible();
    await expect(page.getByText('清冷晨光')).toBeVisible();
    await name.fill('苔绿晨光 2');
    await name.press('Enter');
    await expect(name).toHaveValue('苔绿晨光 2');
    await page.screenshot({ path: info.outputPath('templates.png') });
    await page.getByRole('button', { name: '删除背景图「苔绿晨光 2」' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '删除' }).click();
    await expect(page.getByRole('heading', { name: '我沉淀的' })).toHaveCount(0);

    await page.goto(workUrl);
    await step(page, '背景').click();
    await expect(canvas(page).getByText('已从模板库删除')).toBeVisible();
    await expect(step(page, '背景')).toHaveAccessibleName(/完成/);
  });

  test('套用模板进来是流程二；改成自己生成背景时切到流程一，选的模板清掉', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: '套用「雨后清晨」' }).click();
    await page.waitForURL(/\/works\/work_/);
    const order = page.getByRole('navigation', { name: '流程进度' }).getByRole('button');
    await expect(order.first()).toHaveAccessibleName(/^背景/);
    await expect(step(page, '背景')).toHaveAccessibleName(/完成/);
    await step(page, '背景').click();
    await canvas(page).getByRole('button', { name: '自己生成' }).click();
    const dialog = page.getByRole('dialog', { name: '改成自己生成背景？' });
    await dialog.getByRole('button', { name: '改成自己生成' }).click();
    await expect(order.first()).toHaveAccessibleName(/^商品/);
    await expect(step(page, '背景')).not.toHaveAccessibleName(/完成/);
    await expect(canvas(page).getByRole('heading', { name: '背景共创' })).toBeVisible();
  });

  test('小间只能选模板库里的背景图（use_backdrop）', async ({ page }) => {
    await startHome(page);
    await say(page, '用雨后那张背景吧【测试：用模板】');
    await expect(chat(page).getByText('选用模板库里的背景：背景图「雨后清晨」')).toBeVisible();
    await step(page, '背景').click();
    await expect(canvas(page).getByRole('button', { name: '用模板库里的' })).toHaveAttribute('aria-pressed', 'true');
    await expect(canvas(page).getByText('雨后清晨').first()).toBeVisible();
  });
});

// 流程一走到摆放：三视图都确认、信息接受、背景用内置模板
async function readyForPlacement(page: Page) {
  await startHome(page);
  await uploadAngles(page);
  await canvas(page).getByRole('button', { name: '生成三视图' }).click();
  for (const name of ANGLES) await confirmView(page, name);
  await acceptInfo(page);
  await say(page, '用雨后那张背景吧【测试：用模板】');
  await expect(step(page, '背景')).toHaveAccessibleName(/完成/);
}

const candidate = (page: Page, round: number, n: number) => canvas(page).getByRole('group', { name: `第 ${round} 轮候选 ${n}` });

test.describe('摆放与合成（PRD FR-07—FR-10，技术写法 13.5）', () => {
  test('流程一主线：摆放 → 批准 → 背景图＋三视图合成两张 → 验收 → 导出（提醒声明 AI 生成）→ 对照原图 → 两版对比 → 从这一版修改', async ({ page }, info) => {
    await readyForPlacement(page);
    await say(page, '平铺就好【测试：摆放】【测试：提示词】【测试：批准】');
    await step(page, '摆放').click();
    // 合成方案写明所用的背景图
    await expect(canvas(page).getByText('背景「雨后清晨」＋三视图')).toBeVisible();
    const card = chat(page).getByText('确认这版方案').locator('xpath=ancestor::div[contains(@class,"rounded-[14px]")]');
    await approveBy(card.getByRole('slider', { name: /滑动批准并生成两张/ }));

    await expect(canvas(page).getByRole('heading', { name: '第 1 轮' })).toBeVisible();
    await expect(canvas(page).getByText(/背景「雨后清晨」/).first()).toBeVisible();
    await expect(canvas(page).getByRole('img', { name: '候选 1' })).toBeVisible({ timeout: 60_000 });
    await expect(canvas(page).getByRole('img', { name: '候选 2' })).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: info.outputPath('result.png') });

    // 验收：候选 2 两项满意，候选 1 不像
    const c1 = candidate(page, 1, 1);
    const c2 = candidate(page, 1, 2);
    await c2.getByRole('button', { name: '像', exact: true }).click();
    await c2.getByRole('button', { name: '对', exact: true }).click();
    await expect(page.getByText('已完成')).toBeVisible();
    await expect(c2.getByText('这是 AI 生成的图，发布时请按平台要求声明')).toBeVisible();

    // 导出卡片（两项满意才能下载），卡片上也提醒（PRD AC-10.5）
    await say(page, '把第二张给我【测试：导出】');
    const download = page.waitForEvent('download');
    await chat(page).getByRole('button', { name: '下载' }).click();
    expect((await download).suggestedFilename()).toMatch(/第1轮-候选2\.(jpg|png)$/);
    await expect(chat(page).getByText('这是 AI 生成的图，发布时请按平台要求声明')).toBeVisible();

    // 对照原图（不是三视图），可以切换正面、侧面、背面（AC-09.1、AC-09.1a）
    await step(page, '出图').click();
    await c1.getByRole('button', { name: '不像' }).click();
    await c1.getByRole('button', { name: '对照原图' }).click();
    const cmp = page.getByRole('dialog', { name: '对照原图：第 1 轮候选 1' });
    await cmp.getByRole('button', { name: '侧面' }).click();
    await expect(cmp.getByText('原图：侧面')).toBeVisible();
    await page.keyboard.press('Escape');

    // 两版对比（AC-09.5）
    await c1.getByRole('button', { name: '加入对比' }).click();
    await c2.getByRole('button', { name: '加入对比' }).click();
    await expect(canvas(page).getByRole('heading', { name: '两版对比' })).toBeVisible();
    await expect(canvas(page).getByText('两张来自同一版方案')).toBeVisible();
    await canvas(page).getByRole('button', { name: '关闭对比' }).click();

    // 从这一版修改（AC-09.4）：回到摆放，原结果保留
    await c1.getByRole('button', { name: '从这一版修改' }).click();
    await expect(canvas(page).getByRole('heading', { name: '摆放', level: 2 })).toBeVisible();
    await expect(canvas(page).getByText(/正在修改第 1 轮候选 1/)).toBeVisible();

    // 生成完成和两项验收都告诉了小间（AC-11.3a、AC-11.3c）
    await expect(chat(page).getByText('通知：候选', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await expect(chat(page).getByText('通知：验收', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  });

  test('部分失败：成功的那张保留，失败的可以补齐（AC-08.5）', async ({ page }) => {
    await readyForPlacement(page);
    await say(page, '平铺就好【测试：摆放】【测试：提示词】');
    await step(page, '摆放').click();
    // 用户手改合成提示词（带上假网关的失败标记），自己核对后批准
    const prompt = canvas(page).getByRole('textbox', { name: '完整合成提示词' });
    await prompt.click();
    await prompt.press('End');
    await page.keyboard.type('【测试：失败一张】');
    await page.keyboard.press('Tab');
    await expect(canvas(page).getByText('已手动修改')).toBeVisible();
    await canvas(page).getByRole('button', { name: '我已核对，两者一致' }).click();
    await approveBy(canvas(page).getByRole('slider', { name: /滑动批准并生成两张/ }));

    const failedText = canvas(page).getByText(/候选 \d 没有生成出来：/);
    await expect(failedText).toBeVisible({ timeout: 60_000 });
    await expect(canvas(page).getByRole('img', { name: /^候选 \d$/ })).toHaveCount(1, { timeout: 60_000 });
    // 小间只能放「补齐这一张」卡片，用户点了才补（技术写法 14.6）
    const n = (await failedText.textContent())?.match(/候选 (\d)/)?.[1];
    await say(page, `补一张吧【测试：${n === '2' ? '补齐二' : '补齐'}】`);
    const card = chat(page).getByText('补齐这一张？').locator('xpath=ancestor::div[contains(@class,"rounded-[14px]")]');
    await expect(card).toBeVisible();
    await expect(canvas(page).getByRole('img', { name: /^候选 \d$/ })).toHaveCount(1);
    await card.getByRole('button', { name: '补齐这一张' }).click();
    await expect(chat(page).getByText(`已重新提交第 1 轮候选 ${n}`)).toBeVisible();
    await expect(canvas(page).getByRole('img', { name: /^候选 \d$/ })).toHaveCount(2, { timeout: 60_000 });
  });

  test('补齐到上限：按钮不能点，并写明原因（代码评审第 7 条）', async ({ page }) => {
    await readyForPlacement(page);
    await say(page, '平铺就好【测试：摆放】【测试：提示词】');
    await step(page, '摆放').click();
    const prompt = canvas(page).getByRole('textbox', { name: '完整合成提示词' });
    await prompt.click();
    await prompt.press('End');
    await page.keyboard.type('【测试：全部失败】');
    await page.keyboard.press('Tab');
    await canvas(page).getByRole('button', { name: '我已核对，两者一致' }).click();
    await approveBy(canvas(page).getByRole('slider', { name: /滑动批准并生成两张/ }));

    // 每张最多补 2 次（config/budget.ts）：补两次都失败后，按钮不能点，并在原位写明原因
    const failed = canvas(page).getByRole('img', { name: '候选 1：没有生成出来' });
    const retry = failed.getByRole('button', { name: '补齐这一张' });
    for (let i = 0; i < 2; i++) {
      await expect(retry).toBeEnabled({ timeout: 60_000 });
      await retry.click();
      await expect(failed).toHaveCount(0, { timeout: 10_000 });
    }
    await expect(retry).toBeDisabled({ timeout: 60_000 });
    await expect(canvas(page).getByText('现在不能补齐：这一张已经补齐过 2 次，先改方案再重新生成')).toBeVisible();
  });
});

test.describe('小间跟上画布（PRD AC-11.3a—c，技术写法 13.12）', () => {
  test('三视图生成完成告诉小间；做完一步画布不自己跳走；点「下一步」把这一页交接给小间、画布切到下一步', async ({ page }) => {
    await startHome(page);
    await uploadAngles(page);
    // 三视图没确认时「下一步」不能点，写明缺什么
    await expect(canvas(page).getByRole('button', { name: '下一步：信息' })).toBeDisabled();
    await expect(canvas(page).getByText('正面、侧面、背面的三视图还没确认')).toBeVisible();

    await canvas(page).getByRole('button', { name: '生成三视图' }).click();
    await expect(chat(page).getByText('通知：三视图', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(chat(page).getByText(/我理解的现状：收到「三视图」的通知/)).toBeVisible();
    for (const name of ANGLES) await confirmView(page, name);
    await expect(step(page, '商品')).toHaveAccessibleName(/完成/);
    await expect(canvas(page).getByRole('heading', { name: '商品', level: 2 })).toBeVisible();

    await canvas(page).getByRole('button', { name: '下一步：信息' }).click();
    await expect(canvas(page).getByRole('heading', { name: '信息', level: 2 })).toBeVisible();
    const note = chat(page).getByText('交接：商品', { exact: true });
    await expect(note).toBeVisible({ timeout: 30_000 });
    await expect(chat(page).getByText(/我理解的现状：收到「商品」的交接/)).toBeVisible();
    // 小卡片展开能看到交接的内容
    await note.click();
    await expect(chat(page).getByText(/三视图：正面已确认、侧面已确认、背面已确认/)).toBeVisible();
  });
});

test.describe('流程二（PRD 5.2）', () => {
  test('流程二主线：套用模板 → 交接背景 → 商品 → 信息 → 换一张模板 → 摆放 → 批准 → 合成两张', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: '套用「雨后清晨」' }).click();
    await page.waitForURL(/\/works\/work_/);
    await expect(chat(page).getByRole('button', { name: '发送' })).toBeVisible({ timeout: 30_000 });
    // 背景一进来就完成；从背景交接，画布切到商品
    await step(page, '背景').click();
    await canvas(page).getByRole('button', { name: '下一步：商品' }).click();
    await expect(canvas(page).getByRole('heading', { name: '商品', level: 2 })).toBeVisible();
    await expect(chat(page).getByText('交接：背景', { exact: true })).toBeVisible({ timeout: 30_000 });

    await uploadAngles(page);
    await canvas(page).getByRole('button', { name: '生成三视图' }).click();
    for (const name of ANGLES) await confirmView(page, name);
    await acceptInfo(page);

    // 背景这一步可以换一张模板（AC-06.6）
    await step(page, '背景').click();
    await canvas(page).getByRole('button', { name: /午后书桌/ }).click();
    await expect(canvas(page).getByRole('button', { name: /午后书桌/ })).toHaveAttribute('aria-pressed', 'true');

    await say(page, '平铺就好【测试：摆放】【测试：提示词】【测试：批准】');
    const card = chat(page).getByText('确认这版方案').locator('xpath=ancestor::div[contains(@class,"rounded-[14px]")]');
    await approveBy(card.getByRole('slider', { name: /滑动批准并生成两张/ }));
    await expect(canvas(page).getByText(/背景「午后书桌」/).first()).toBeVisible();
    await expect(canvas(page).getByRole('img', { name: '候选 1' })).toBeVisible({ timeout: 60_000 });
    await expect(canvas(page).getByRole('img', { name: '候选 2' })).toBeVisible({ timeout: 60_000 });
    // 流程二只批准一次（合成）；顶栏顺序仍是背景在前
    await expect(page.getByRole('navigation', { name: '流程进度' }).getByRole('button').first()).toHaveAccessibleName(/^背景/);
  });
});

// 「要我替你点吗」卡片（技术写法 14.4）
const askCard = (page: Page) => chat(page).getByText('要我替你点吗？').last().locator('xpath=ancestor::div[contains(@class,"rounded-[14px]")]');

test.describe('小间的操作权限（技术写法 14）', () => {
  test('三视图问过再代点：只同意一部分、卡片上点「同意」；点错了能取消确认；小间推进下一步，画布跟着走、不发交接', async ({ page }, info) => {
    await startHome(page);
    await uploadAngles(page);
    await canvas(page).getByRole('button', { name: '生成三视图' }).click();
    await expect(chat(page).getByText('通知：三视图', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(chat(page).getByText(/我理解的现状：收到「三视图」的通知/)).toBeVisible();

    // 用户先开口也要先问：卡片列出三样，还没代点
    await say(page, '帮我把三视图确认了【测试：问三视图】');
    await expect(askCard(page).getByText('侧面三视图可以用', { exact: true })).toBeVisible();
    await expect(canvas(page).getByText('三视图 0/3', { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('ask-card.png') });
    // 卡片上的「对照」打开和商品画布同一个对照弹窗
    await askCard(page).getByRole('button', { name: '对照' }).first().click();
    await expect(page.getByRole('dialog', { name: '对照正面三视图' })).toBeVisible();
    await page.keyboard.press('Escape');

    // 只同意一部分：只点那几样，卡片写明引用的原话
    await say(page, '正面和背面可以，侧面我再看看【测试：部分同意】');
    await expect(chat(page).getByText('替你点了：正面三视图可以用；背面三视图可以用（你说「正面和背面可以」）；其余 1 样没点')).toBeVisible();
    await expect(canvas(page).getByText('三视图 2/3', { exact: true })).toBeVisible();

    // 再问侧面，点卡片上的「同意」（等于打这两个字发出去）
    await say(page, '侧面也看过了【测试：问侧面】');
    await askCard(page).getByRole('button', { name: '同意' }).click();
    await expect(chat(page).getByText('替你点了：侧面三视图可以用（你说「同意」）')).toBeVisible();
    await expect(canvas(page).getByText('三视图 3/3', { exact: true })).toBeVisible();

    // 点错了能取消确认，不用花钱重做（技术写法 14.11 第 4 条）
    await step(page, '商品').click();
    await angle(page, '正面').getByRole('button', { name: '对照正面三视图' }).click();
    const dialog = page.getByRole('dialog', { name: '对照正面三视图' });
    await page.screenshot({ path: info.outputPath('cancel-confirm.png') });
    await dialog.getByRole('button', { name: '取消确认' }).click();
    await expect(dialog.getByRole('button', { name: '可以用' })).toBeVisible();
    await dialog.getByRole('button', { name: '可以用' }).click();
    await expect(canvas(page).getByText('三视图 3/3', { exact: true })).toBeVisible();

    // 小间推进下一步：画布切到信息，不发交接消息（技术写法 14.7）
    await say(page, '这一步好了【测试：推进商品】');
    await expect(canvas(page).getByRole('heading', { name: '信息', level: 2 })).toBeVisible();
    await expect(chat(page).getByText('推进到「信息」')).toBeVisible();
    await expect(chat(page).getByText('交接：商品', { exact: true })).toHaveCount(0);
  });

  test('信息建议问过再代点；背景候选选定并沉淀；小间发起从模板库删除，取消和确认各一次', async ({ page }, info) => {
    await startHome(page);
    await say(page, '是 925 银的耳饰，长 3 厘米【测试：信息】【测试：问信息】');
    await expect(askCard(page).getByText('材料用建议「925 银」')).toBeVisible();
    await askCard(page).getByRole('button', { name: '同意' }).click();
    await expect(chat(page).getByText(/替你点了：品类用建议「耳饰」；材料用建议「925 银」；尺寸用建议「长 3cm」/)).toBeVisible();
    await expect(step(page, '信息')).toHaveAccessibleName(/完成/);

    await generateBackdropRound(page);
    await expect(chat(page).getByText('通知：背景图', { exact: true })).toBeVisible({ timeout: 60_000 });
    await expect(chat(page).getByText(/我理解的现状：收到「背景图」的通知/)).toBeVisible();
    await say(page, '用第一张，存进模板库【测试：问选背景】');
    await expect(askCard(page).getByText('图里不能有饰品', { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('ask-backdrop.png') });
    await askCard(page).getByRole('button', { name: '同意' }).click();
    await expect(chat(page).getByText(/替你点了：用第 1 轮背景 1；第 1 轮背景 1 沉淀进模板库，起名「苔绿晨光」/)).toBeVisible();
    await step(page, '背景').click();
    await expect(canvas(page).getByText('已沉淀进模板库「苔绿晨光」')).toBeVisible();

    // 删除要用户在确认框里点（PRD 4.2 第 5 条）：取消就不删
    await say(page, '把苔绿晨光从模板库删掉【测试：删背景】', { settle: false });
    const confirmBox = page.getByRole('dialog', { name: '小间想从模板库删除「苔绿晨光」？' });
    await expect(confirmBox).toBeVisible();
    await page.screenshot({ path: info.outputPath('agent-delete-confirm.png') });
    await confirmBox.getByRole('button', { name: '取消' }).click();
    await expect(chat(page).getByText('用户取消了，「苔绿晨光」还在模板库里')).toBeVisible();
    await say(page, '还是删掉吧【测试：删背景】', { settle: false });
    await confirmBox.getByRole('button', { name: '删除' }).click();
    await expect(chat(page).getByText('删除背景图「苔绿晨光」', { exact: true })).toBeVisible();
    await step(page, '背景').click();
    await expect(canvas(page).getByText('已从模板库删除')).toBeVisible();
  });
});

// 本地数据库里这件作品现在存的值（不经界面），用来确认勾选真的存进去了
type StoredWork = { story: { noStory: boolean; notes: { text: string }[] }; info: Record<string, { unknown: boolean }>; style: Record<string, { value: string }>; detailId?: string };
async function storedWork(page: Page): Promise<StoredWork> {
  const id = page.url().match(/(work_[^/?#]+)/)![1];
  return page.evaluate(
    (id) =>
      new Promise<StoredWork>((resolve, reject) => {
        const req = indexedDB.open('yijian');
        req.onsuccess = () => {
          const db = req.result;
          const get = db.transaction('works').objectStore('works').get(id);
          get.onsuccess = () => {
            db.close();
            resolve(get.result);
          };
          get.onerror = () => reject(get.error);
        };
        req.onerror = () => reject(req.error);
      }),
    id,
  );
}

const BACKDROP_PROMPT = '一张不含任何饰品和文字的电商主图背景：苔绿手工纸，清冷晨光从左上方斜照，画面中下方留出放耳饰的位置。';

test.describe('勾选框、批准滑块与提示词（2026-12-09 飞书反馈 ①④⑤⑥、S3）', () => {
  test('「暂无明确故事」和「未知」点了就存：空记录、有主题记录、连续快点、刷新后保持，小间记下的同步到画布', async ({ page }) => {
    await startHome(page);
    await step(page, '背景').click();
    await canvas(page).getByRole('button', { name: '自己生成' }).click();
    const noStory = canvas(page).getByRole('checkbox', { name: '暂无明确故事' });

    // 空记录时勾上、取消
    await noStory.check();
    await expect.poll(async () => (await storedWork(page)).story.noStory).toBe(true);
    await noStory.uncheck();
    await expect.poll(async () => (await storedWork(page)).story.noStory).toBe(false);

    // 有主题记录时勾上，主题记录保留；连续快点三下以最后一下为准
    await say(page, '灵感是雨后的石阶【测试：记录】');
    await step(page, '背景').click();
    await expect(canvas(page).getByText('雨后石阶上的蝴蝶结')).toBeVisible();
    await noStory.check();
    await noStory.click();
    await noStory.click();
    await noStory.click();
    await expect(noStory).not.toBeChecked();
    await expect.poll(async () => (await storedWork(page)).story.noStory).toBe(false);
    await noStory.check();
    await expect.poll(async () => (await storedWork(page)).story.noStory).toBe(true);
    await page.reload();
    await step(page, '背景').click();
    await expect(noStory).toBeChecked();
    await expect(canvas(page).getByText('雨后石阶上的蝴蝶结')).toBeVisible();

    // 取消后由小间记下「暂无明确故事」：画布跟着勾上，之前的主题还在
    await noStory.uncheck();
    await expect.poll(async () => (await storedWork(page)).story.noStory).toBe(false);
    await say(page, '其实没什么特别的经历【测试：暂无故事】');
    await step(page, '背景').click();
    await expect(noStory).toBeChecked();
    expect((await storedWork(page)).story.notes.map((n) => n.text)).toEqual(['雨后石阶上的蝴蝶结', '暂时没有能讲的经历']);

    // 信息：核心字段的「未知」
    await step(page, '信息').click();
    const unknown = canvas(page).getByRole('checkbox', { name: '未知' }).first();
    await unknown.check();
    await expect(canvas(page).getByRole('textbox', { name: /^品类/ })).toBeDisabled();
    await expect.poll(async () => (await storedWork(page)).info.category.unknown).toBe(true);
    await page.reload();
    await step(page, '信息').click();
    await expect(unknown).toBeChecked();
    await unknown.uncheck();
    await expect(canvas(page).getByRole('textbox', { name: /^品类/ })).toBeEnabled();
    await expect.poll(async () => (await storedWork(page)).info.category.unknown).toBe(false);
  });

  test('提示词卡：批准滑块在标题行、还缺紧贴标题；一键复制；长提示词限高在框里滚动；画布上的方案卡不再重复风格项', async ({ page, context }, info) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await startHome(page);
    await step(page, '背景').click();
    await canvas(page).getByRole('button', { name: '自己生成' }).click();
    await say(page, '就按你推荐的来【测试：背景风格】【测试：背景提示词】【测试：批准背景】');
    await step(page, '背景').click();

    const card = canvas(page).getByRole('region', { name: '背景提示词' });
    const title = card.getByRole('heading', { name: '背景提示词' });
    const slider = card.getByRole('slider', { name: /滑动批准并生成两张背景/ });
    const box = card.getByRole('textbox', { name: '完整背景提示词' });
    await expect(slider).toBeVisible();
    await expect(canvas(page).getByRole('slider')).toHaveCount(1); // 原来卡片下面那个不在了
    const [t, s] = [(await title.boundingBox())!, (await slider.boundingBox())!];
    expect(Math.abs(t.y + t.height / 2 - (s.y + s.height / 2))).toBeLessThan(12); // 和标题在同一行
    const missing = card.getByText('还缺：共创总结还没确认');
    await expect(missing).toBeVisible();
    expect((await missing.boundingBox())!.y).toBeLessThan((await box.boundingBox())!.y); // 还缺在输入框上面
    await card.screenshot({ path: info.outputPath('backdrop-prompt-card.png') });

    // 一键复制
    await card.getByRole('button', { name: '复制背景提示词' }).click();
    await expect(page.getByText('已复制背景提示词')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(BACKDROP_PROMPT);

    // 长提示词：输入框最高约 10 行，超出在框里滚动
    await box.fill(BACKDROP_PROMPT.repeat(40)); // 各平台字体宽度不同（CI 是 Linux），写长一点，保证明显超过 10 行
    const h = (await box.boundingBox())!.height;
    expect(h).toBeGreaterThan(150);
    expect(h).toBeLessThanOrEqual(230);
    expect(await box.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    await page.setViewportSize({ width: 1440, height: 2000 });
    await canvas(page).screenshot({ path: info.outputPath('backdrop-step-long-prompt.png') });
    await page.setViewportSize({ width: 1440, height: 900 });
    await box.press('Escape');

    // 画布上的背景方案卡不再重复背景风格各项；对话里的批准卡片照旧列全
    const plan = canvas(page).getByRole('heading', { name: '背景方案' }).locator('xpath=ancestor::section[1]');
    await expect(plan.getByText('固定', { exact: true })).toBeVisible();
    await expect(plan.getByText('色调', { exact: true })).toHaveCount(0);
    const chatCard = chat(page).getByText('确认这版背景方案').locator('xpath=ancestor::div[contains(@class,"rounded-[14px]")]');
    await expect(chatCard.getByText('色调', { exact: true })).toBeVisible();

    // 摆放：合成提示词的滑块也在标题行；合成方案卡不再重复摆放卡的几项
    await step(page, '摆放').click();
    await expect(canvas(page).getByRole('region', { name: '合成提示词' }).getByRole('slider', { name: /滑动批准并生成两张/ })).toBeVisible();
    const scenePlan = canvas(page).getByRole('heading', { name: '合成方案' }).locator('xpath=ancestor::section[1]');
    await expect(scenePlan.getByText('保真', { exact: true })).toBeVisible();
    await expect(scenePlan.getByText('构图', { exact: true })).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 1400 });
    await canvas(page).screenshot({ path: info.outputPath('placement-step.png') });
  });

  test('光位和商品补光（②，技术写法 15.5）：背景风格里选光位、摆放卡里选商品补光，都存进去；改了光位，背景提示词标为可能过期', async ({ page }) => {
    await startHome(page);
    await step(page, '背景').click();
    await canvas(page).getByRole('button', { name: '自己生成' }).click();
    await say(page, '就按你推荐的来【测试：背景风格】【测试：背景提示词】');
    await step(page, '背景').click();
    const card = canvas(page).getByRole('region', { name: '背景提示词' });
    await expect(card.getByText('有效', { exact: true })).toBeVisible();

    const dir = canvas(page).getByRole('group', { name: '光位' });
    await expect(dir.getByRole('button')).toHaveText(['左侧光', '右侧光', '正面光']);
    await dir.getByRole('button', { name: '左侧光' }).click();
    await expect(dir.getByRole('button', { name: '左侧光' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await storedWork(page)).style.lightDir.value).toBe('左侧光');
    await expect(card.getByText('可能过期', { exact: true })).toBeVisible();
    await expect(card.getByText(/背景提示词写完后改了：光位/)).toBeVisible();

    await step(page, '摆放').click();
    const fill = canvas(page).getByRole('group', { name: '商品补光' });
    await fill.getByRole('button', { name: '正面柔和补光' }).click();
    await expect(fill.getByRole('button', { name: '正面柔和补光' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await storedWork(page)).style.fillLight.value).toBe('正面柔和补光');
  });

  test('细节特写（③第一段，技术写法 15.6）：景别选特写才出现特写部位和细节照；自己写的景别也认；没写部位挡批准，没细节照只提醒；补了细节照自动用上', async ({ page }, info) => {
    await startHome(page);
    await step(page, '摆放').click();
    const framing = canvas(page).getByRole('group', { name: '景别' });
    await expect(framing.getByRole('button')).toHaveText(['全景', '特写']);
    await expect(canvas(page).getByRole('group', { name: '特写部位' })).toHaveCount(0);

    await framing.getByRole('button', { name: '特写' }).click();
    const focus = canvas(page).getByRole('group', { name: '特写部位' });
    await expect(focus).toBeVisible();
    await expect(canvas(page).getByRole('button', { name: '去商品补一张' })).toBeVisible();
    const card = canvas(page).getByRole('region', { name: '合成提示词' });
    await expect(card.getByText('还缺：景别是特写，还没写特写部位')).toBeVisible();
    await expect(card.getByText(/提醒：特写还没有细节照/)).toBeVisible();
    await focus.getByRole('button', { name: '扣头' }).click();
    await expect(card.getByText('还缺：景别是特写，还没写特写部位')).toHaveCount(0);

    // 景别自己写：「中景」不算特写，特写部位收起来；写「半身特写」又算，之前写的部位还在
    const own = canvas(page).getByRole('textbox', { name: '景别' });
    await own.fill('中景，从侧上方看');
    await own.press('Enter');
    await expect.poll(async () => (await storedWork(page)).style.framing.value).toBe('中景，从侧上方看');
    await expect(focus).toHaveCount(0);
    await own.fill('半身特写');
    await own.press('Enter');
    await expect(focus.getByRole('button', { name: '扣头' })).toHaveAttribute('aria-pressed', 'true');

    // 补一张细节照：自动用上，提醒消失
    await canvas(page).getByRole('button', { name: '去商品补一张' }).click();
    const chooser = page.waitForEvent('filechooser');
    await canvas(page).getByRole('button', { name: '加细节照' }).click();
    await (await chooser).setFiles({ name: 'detail.jpg', mimeType: 'image/jpeg', buffer: await testPhoto(page) });
    await step(page, '摆放').click();
    const detail = canvas(page).getByRole('group', { name: '细节照' });
    await expect(detail.getByRole('button', { name: '细节照 1' })).toHaveAttribute('aria-pressed', 'true');
    await expect(card.getByText(/提醒：特写还没有细节照/)).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 1500 });
    await canvas(page).screenshot({ path: info.outputPath('closeup-placement.png') });
    await page.setViewportSize({ width: 1440, height: 900 });

    // 小间也能设特写、选细节照（设置，直接生效）
    await say(page, '【测试：选细节照】');
    await expect.poll(async () => (await storedWork(page)).detailId ?? '').toMatch(/^asset_/);
  });
});


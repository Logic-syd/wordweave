# 论坛正文与词卡回归

Python 论坛和 Hacker News 的正文提取修复已合入插件代码。两站的词卡质量仍需独立验收。请在 [WW-TERM-001 · GitHub #5](https://github.com/Logic-syd/wordweave/issues/5) 跟踪共用的引用和替换问题，引用下列站点编号。原始实测、模型耗时和历史结果保留在[最初的复盘](https://github.com/Logic-syd/wordweave/blob/6234f19/docs/extension-prelaunch-bugs.md)。

## WW-FORUM-001

**Python 论坛 · 裁剪的读屏标题。** 在[原帖](https://discuss.python.org/t/confused-about-input-inside-of-a-function/110461)等待交互页面加载，核对可见正文与 `h2.sr-only[id^="post-heading-"]`。旧版把 19 个仅供读屏的标题当成可翻译内容。它们仍有 1 × 1 像素的布局框，单看 `visibility` 无法排除。

[修复 #3](https://github.com/Logic-syd/wordweave/pull/3) 在[提取阶段](../extension/src/extract.ts)结合布局、溢出和完全裁剪规则检查元素与祖先，保留无障碍节点。

- PY01–PY04 应排除明确裁剪的标题，保留同类名的可见标题、小字和视口外正文。折叠内容和私人草稿不得进入翻译请求。
- 翻译后核对专业词与原句对应。无效的原句编号或其他段落的编号不能生成错卡。模型候选和本地补词分别记录，见[补词测试](../tests/extension-draft-supplement.test.ts)。

## WW-FORUM-002

**Hacker News · 评论开头漏读。** 在 [Dropbox 讨论](https://news.ycombinator.com/item?id=8863)和[短讨论](https://news.ycombinator.com/item?id=1)分别找单行回复和多段回复。旧版只读取后面的段落，漏掉 `.commtext` 中直接挂在父元素下的开头。即使提取到的段落都已翻译，用户仍会看到英文夹在中间。

```html
<div class="commtext c00">Opening <a href="/item?id=1">link</a><p>Detail</p></div>
```

[修复 #4](https://github.com/Logic-syd/wordweave/pull/4) 针对讨论页单独识别开头文本和行内节点。[渲染](../extension/src/render.ts)前核对末节点与原文快照，[阅读位置](../extension/src/reading-position.ts)按实际范围判定。原链接、子段落和交互仍留在页面。

- HN01–HN05 检查纯文本、链接、行内代码、操作区和相似域名。固定长讨论有 71 个开头和 69 个后续段落，应按顺序出现 140 块。实时网页数量可能变动。
- 检查仅选中后段、折叠、链接变化、翻译重试和恢复。开头不得遗漏、重复、错位或覆盖后续回复。
- 核对是否有整句替换短语、重复谓语和错误原句。见[嵌词案例 P1–P5](extension-term-alignment.md)。

## 复测和关闭条件

| 验证内容 | 命令或用例 |
| --- | --- |
| 离线提取，含 Stack Overflow、Discourse、GitHub Discussions、ubuntuusers 等对照 | `npm run test:extension:forums -- --strict` |
| 分批、行内链接、渲染和恢复 | `npm run test:extension:dom` |
| 模拟翻译响应，核对候选范围、原句和请求数 | `node --import tsx --test extension/tests/forum-draft-quality.ts` |
| 联网匿名检查两站可见正文，仅提取 | `npm run test:extension:forums:live` |
| 原站完整显示、词卡和还原 | [S03、S04](extension-core-regression.md#历史问题页) |

使用[自写样本](../extension/tests/fixtures/forums.mjs)先复现，再做原站检查。遇到登录墙、页面结构变化或缺少对照节点时标为无法核实。分别记录提取是否完整、译文能否还原、词卡是否正确。关联修复提交和脱敏证据后，按实际复测结果更新问题单。

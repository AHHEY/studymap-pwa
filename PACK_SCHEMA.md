# StudyMap 知识包格式规范（`studymap-pack/v1`）

以后每次你发新的讲义照片或笔记给我，我都会按这个格式生成一份独立的 `.json` 知识包（或者 Markdown 大纲），你直接在手机 App 的 **书库 → 导入新大纲** 里上传文件或粘贴内容，就能立刻拥有对应的思维导图、易错纠错、高频考点、对比表、闪卡和自测题。

## JSON 顶层结构

```json
{
  "schema": "studymap-pack/v1",
  "id": "unique-pack-id",
  "title": "章节标题",
  "subject": "科目 / 分类（例如：专升本计算机 · 数据库技术）",
  "version": "1.0",
  "updatedAt": "2026-12-21",
  "description": "一句话简介",
  "root": { ...导图根节点... },
  "tables": [ ...示例数据表，可选... ],
  "comparisons": [ ...易混对比表，可选... ],
  "flashcards": [ ...记忆翻卡，可选... ],
  "quiz": [ ...自测题，可选... ]
}
```

## 节点结构（`root` 及其 `children`）

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 包内唯一字符串，用于保存学习进度、星标和个人备注 |
| `title` | 是 | 节点标题 |
| `subtitle` | 否 | 副标题 / 一句话概括 |
| `branchColor` | 否 | 仅一级分支常用，支持 `blue` / `teal` / `amber` / `violet` / `rose` / `emerald` 或 CSS 颜色 |
| `badge` | 否 | `fix`（批注纠错/易错）、`exam`（高频考点）、`note`（手写笔记）、`example`（例题） |
| `badgeLabel` | 否 | 显示在徽章上的短文字（如 `批注纠错`、`必背`、`例1`） |
| `syntax` | 否 | 代码/公式/语法块（支持多行与一键复制） |
| `points` | 否 | 核心要点字符串数组；以 `⚠` 开头的条目会自动按纠错警告高亮显示 |
| `children` | 否 | 子节点数组 |

## 扩展字段

- **`tables`**：参考数据表 `{ id, title, subtitle, columns[], rows[][], note }`
- **`comparisons`**：易混对比表 `{ id, title, columns[], rows[][], tip }`
- **`flashcards`**：记忆翻卡 `{ id, nodeId?, category, front, back, code? }`
- **`quiz`**：自测题
  - 单选题：`{ id, nodeId?, type: "single", tag, question, options[], answer: 0, explanation }`（`answer` 为正确选项索引，从 0 开始）
  - 判断题：`{ id, nodeId?, type: "judge", tag, question, answer: true, explanation }`

## Markdown 大纲快速导入规则

App 也支持直接粘贴 / 导入 `.md` 或 `.txt` 大纲：
- 使用 `#` 标题或 `-` / `*` 缩进列表表示层级；
- 标题或行内包含 `[纠错]`、`[易错]`、`[批注纠错]`、`⚠` 会自动标为 **纠错**；
- 包含 `[考点]`、`[高频考点]`、`[必背]` 会自动标为 **考点**；
- 包含 `[手写笔记]`、`[笔记]` 会自动标为 **笔记**；
- 包含 `[例题]` 或以 `例1：` 开头会自动标为 **例题**；
- 反引号 `` `语法` `` 或 `语法：...` 会自动提取为代码块；
- 导入后会自动为所有带 `纠错` / `考点` / 代码块的节点生成默认记忆翻卡，方便马上开始背诵。

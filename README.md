# 试卷目录 / Exam Organizer

[中文](#中文) · [English](#english) · [使用截图 / Screenshots](#screenshots)

在 ChatGPT 或 Gemini 里按题目整理试卷讲解和追问，整份试卷留在同一条对话中。

Organize exam explanations and follow-up questions by topic within a single ChatGPT or Gemini conversation.

## 中文

### 安装与更新

1. 在 [GitHub 仓库](https://github.com/Leochen219/exam_extention) 点击 **Code → Download ZIP**，下载后解压。
2. 在 Edge 地址栏打开 `edge://extensions`，或在 Chrome 地址栏打开 `chrome://extensions`。
3. 开启「开发人员模式」，点击「加载解压缩的扩展」，选择解压出来的 **`extension` 子文件夹**。这个文件夹里应直接看得到 `manifest.json`。
4. 刷新已打开的 ChatGPT 或 Gemini 网页，右侧会显示「主题导航」面板。

更新时，把新版文件解压到原来加载的 `extension` 路径。在扩展管理页点扩展卡片的「重新加载」，再刷新聊天网页。 [Edge 安装说明](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading) · [Chrome 安装说明](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

### 从附件生成并导入目录

1. 在 ChatGPT 或 Gemini 新开一个对话，用网页自带的附件按钮上传 PDF 或流程图图片。
2. 点右侧 **「填入大纲提示」**。提示词会出现在空白输入框里，可直接修改。输入框里已有草稿时会保留原文。确认后点网页的**发送**按钮。
3. 等模型生成大纲，选中想导入的几行文字，点 **「导入所选大纲」**。
4. 按原卷核对预览里的题号，每行保留一个题目。可以改名、删行或补题，然后点「导入」。[查看操作截图](#screenshots)

大纲适合使用下面这种格式。短标题便于导入，详细公式可以留在回答正文。

```text
第 2 题 配方法解二次方程
第 5 题 计算定积分
第 6 题 读懂流程图的判断条件和分支
```

### 按题目追问

- **当前题目标签**　默认开启「发送时附带当前题目」：选择题目后输入文字，输入框会出现可编辑的 `【当前题目：题名】` 标签。发送前可修改或删除；选择「全部对话」、关闭目录或取消勾选后发送普通文本。设置按对话保存在本地。页面完全刷新后，已恢复草稿中的标签会作为用户文本保留，请在发送前检查。
- **自动归类**　点右侧目录里的题目，再用网页原生输入框发送文字追问。确认新提问及其回复后，扩展把这组问答归到发送时的题目。回复生成期间可以切到别的题。归属无法确认时，可用「归类问答」。
- **手动归类**　点「归类问答」，选择这组问答开头的提问和目标题目，再点「保存归类」。可改归到别题，也可选「取消归类」。列表缺少某条提问时，先滚动到那条消息。
- **管理题目**　用「添加题目」补充题目，选中某题后可点击「重命名」或「删除题目」。删除后相关问答仍在「全部对话」中，并取消归类。题目较多时可向下滚动目录找到操作按钮。选「全部对话」可以看到按原顺序排列的所有问答。
- **关闭目录**　点目录右上角的 `×` 恢复完整对话。需要时再点右侧「主题导航」。如果想暂停整个扩展，可以在浏览器扩展管理页关掉它，再刷新聊天页面。

### 数据与常见情况

- 题目、问答归属和目录状态保存在浏览器本地，按站点和对话区分。Gemini 的账号路径也会区分。Edge 和 Chrome 各自保存数据。
- PDF、图片、发出的消息和模型回复由聊天网站处理。扩展只隐藏或显示已有问答，公式、图片和代码块继续由网站渲染。
- 自动归类适用于文字追问。只发送附件时，使用「归类问答」。网页结构无法识别时，会恢复完整聊天并显示提示。
- 大纲由网站上的模型生成。如果 Gemini 的当前模式没有生成目录，可以在同一对话切换到「自动」模式再试。

## English

### Install and update

1. Go to the [GitHub repository](https://github.com/Leochen219/exam_extention), select **Code → Download ZIP**, and unzip the download.
2. Open `edge://extensions` in Edge or `chrome://extensions` in Chrome.
3. Turn on **Developer mode**, select **Load unpacked**, and choose the **`extension` subfolder** containing `manifest.json`.
4. Refresh ChatGPT or Gemini. The topic navigation panel (主题导航) appears on the right.

To update, put the new files in the folder you originally loaded. Click **Reload** on the extension card, then refresh the chat page. [Edge installation guide](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading) · [Chrome installation guide](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)

### Generate and import an outline

1. In a ChatGPT or Gemini conversation, use the site's attachment button to add an exam PDF or an image of a flowchart.
2. Before sending the attachment, click **Fill outline prompt (填入大纲提示)**. You can edit the prompt in the chat input. If you already have a draft, the extension keeps it. Review the message, then click the site's Send button.
3. Once the model produces an outline, select the lines you want and click **Import selected outline (导入所选大纲)**.
4. Check the numbering against the original exam. Add, edit, or remove items in the preview, keeping one per line, then click **Import (导入)**. [See the screenshots](#screenshots)

The built-in prompt uses this outline format.

```text
第 2 题 Solve a quadratic by completing the square
第 5 题 Evaluate a definite integral
第 6 题 Read the decision and branches in a flowchart
```

### Ask follow-up questions by topic

- **Current topic label** The **Include current topic when sending (发送时附带当前题目)** setting is on by default. When you type with a topic selected, an editable `【当前题目：题名】` label appears in the native input. You can edit or remove it before sending. Select **All messages**, close the panel, or uncheck the setting to send plain text. The setting is stored locally per conversation. After a full page reload, any restored label is treated as user text; review it before sending.
- **Automatic assignment** Select a topic and send a text follow-up from the site's chat input. Once the extension confirms the new question and its reply, it assigns the Q&A to the topic selected at send time. You can switch topics while an answer is streaming. Use **Assign Q&A (归类问答)** if automatic assignment cannot be confirmed.
- **Manual assignment** Click **Assign Q&A (归类问答)**, pick the opening question and the target topic, then click **Save assignment (保存归类)**. You can reassign or unassign the Q&A. If a question is missing from the list, scroll to it in the conversation first.
- **Manage topics** Use **Add topic (添加题目)** or select a topic and click **Rename (重命名)** or **Delete topic (删除题目)**. Deleted topics' Q&A remain unassigned in **All messages (全部对话)**. Scroll down the panel to find the actions when there are many topics. Click **All messages** to see the original conversation in order.
- **Close the panel** Click `×` to restore the full conversation and click **Topic navigation (主题导航)** to reopen it. To pause the extension, turn it off in your browser's extensions page and refresh the chat.

### Data and troubleshooting

- The extension stores outlines, Q&A assignments, and panel state locally by site and conversation. Gemini account paths are kept separate, and each browser has its own local data.
- ChatGPT and Gemini handle uploads, message sending, replies, and context. The extension filters the original messages on the page, so the site continues to render formulas, images, and code blocks.
- Use manual assignment for attachment-only messages. If the extension cannot identify the page structure, it restores the full conversation and shows a notice.
- The site's model generates the outline. If Gemini does not produce one in its current mode, switch to **Auto (自动)** and retry in the same conversation.

## Screenshots

使用截图取自 Edge 中实际加载的扩展和本地示例对话。 Captured in Edge with the extension loaded on local demo conversations.

**1. 预览并编辑选中的大纲 / Preview and edit the selected outline**

![ChatGPT 示例中选中的题目和右侧导入预览 / ChatGPT demo with selected questions and the import preview](docs/screenshots/01-import-outline.png)

**2. 按题目查看原生问答 / View the original Q&A for one topic**

![Gemini 示例中选中第 1 题，聊天区展示该题问答和公式 / Gemini demo filtered to question 1 with its Q&A and formula](docs/screenshots/02-question-view.png)

## 本地验证 / Local verification

需要 Node.js 22 或更新版本，以及支持加载解压扩展的 Edge 或 Chrome。在仓库根目录运行以下命令。

Requires Node.js 22 or later and a version of Edge or Chrome that can load unpacked extensions. Run from the repository root.

```sh
node verify/verify.mjs
```

测试在隔离的浏览器配置中模拟两个网站，覆盖一键填词、草稿保护、原生发送、流式切题、刷新恢复、公式显示、手动归类和数据隔离。默认使用 Edge，可以将浏览器可执行文件路径作为第一个参数。

The tests simulate both sites in an isolated browser profile. They cover prompt insertion, draft preservation, native sending, topic switching during a streamed reply, reload persistence, formulas, manual assignment, and data isolation. Edge is the default. To use another browser, pass its executable path as the first argument.

真实网页实测使用 Windows Edge，覆盖 ChatGPT 和 Gemini 的附件大纲生成、导入和刷新恢复，以及 ChatGPT 在同一对话内切题和归类追问。

Live testing on Windows Edge covered generating and importing outlines from attachments on both sites, restoring the outline after refresh, and switching topics and assigning follow-ups within one ChatGPT conversation.

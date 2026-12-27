# Avela

A personal language teacher with a live voice classroom, text chat, and a learning plan you can change.

**Avela 是一间私人语言教室。** 你可以直接开口，也可以让 Elena 先来。她能带你聊一件真正在意的事，听听你在哪里卡住，再决定要给一句提示、换种问法，还是把话留给你说。

![海岸列车上的 Avela 课堂](docs/a15-train.jpg)

## 在本机开始

需要 Node.js 24 和现代浏览器。启动课堂无需安装第三方运行依赖。

```sh
git clone https://github.com/Geeprox/Avela.git
cd Avela
npm start
```

macOS 会自动打开浏览器，其他平台请打开终端显示的完整本机链接。链接里有访问凭据，请留在自己的设备上。按 Ctrl+C 关闭服务。

在 Mac 上打开「设置」，使用系统对话框将自己的 OpenAI API Key 存入钥匙串。也可以在启动服务前通过安全的方式设置环境变量 `OPENAI_API_KEY`。请勿把密钥写入源文件。其他平台使用环境变量。

文字、实时语音、生成图片和课后分析需要相应的 API 权限，会产生费用。默认模型见[服务端配置](server/provider.mjs)，可用 `AVELA_TEACHER_MODEL`、`AVELA_LIVE_MODEL` 和 `AVELA_IMAGE_MODEL` 指定兼容的模型。

## 和 Elena 上第一堂课

点「和 Elena 见面」，选择访客或建立个人档案。想先说的话可以留空。试试告诉她「我能听懂开头，但不知道下一句该怎么接」。她可以用文字或语音和你一起练，也能当场换话题。

有时 Elena 会在文字里[轻轻画一道线](docs/a20-margin.jpg)。可以顺着她的话直接说，也可以点开那几个词，看一小句提示。再点一下就能收起，打到一半的话还在。

想先听再看时，点 Elena 回答下方的[「先听听」](docs/a18-invitation.jpg)，确认接通后再开麦。也可以继续打字。自己开课时，可在「本次偏好」勾选「接通时先隐藏字幕」。随时点「显示字幕」看原句。

点开车窗旁的本子，能翻到这堂课里你们各自说过的话。左右键翻页，Esc 合上。下图是虚构学员 Lin 的一次练习。

![随堂本里，Elena 说邻居在小厨房造了一艘独木舟，Lin 追问她是怎么把船弄出门的](docs/a15-reply.jpg)

退出扮演后可以接着问上一句是什么意思。你在本课中说过的「这次别记录」会继续生效。角色台词可以用来观察表达，不能作为个人经历的依据。

### 第二次见面

课后遇到断线时，点「核对进度」可以查原来的整理结果。确认失败后，在原课点「再试一次」会保留你当时的选择。可以随时停止整理。

每个人使用自己的档案。启用「记住学习进展，自动调整课程」后，结束语音或点文字课的「回顾」，老师可以在课后根据这次表现调整建议。打开「我的学习」，能看到她为什么这样安排，也可以更正或撤回依据。语言可以切换，学习记录按语言区分。

只听开场就离开，不会触发备课。已交给本机服务的回顾可以在关页后继续。连续上课时，后一课会等上一课完成再提交，关页会放弃尚未提交的内容。

语音课里的同一句追问，有时能看字幕，有时只能听。保存这次表现时，老师可以同时保留当时的文字和播放条件。字幕关闭或有声音信号，都不能单凭这一点判断听懂了。撤回这条依据，相关条件也一起撤回。

### 数据与边界

- 课堂服务默认只监听本机。档案保存在本机的 `~/Library/Application Support/Avela`，可通过 `AVELA_DATA_DIR` 更改数据目录。共用设备时请退出个人档案。
- 模型调用会把相关课堂内容和获准使用的学习资料发送给 OpenAI。Live 音频通过 WebRTC 与 OpenAI 交换。请勿将密钥、真实课堂记录或带有个人信息的截图提交到 GitHub。
- 这个仓库提供独立运行的课堂及测试。配对服务的协议测试使用虚构数据，不需要 NAS 或任何家庭网络配置。

## 开发与验证

```sh
npm test
```

单元和集成测试调用本机服务及模拟模型，无需 API Key。可选的浏览器测试还需要 Playwright 和 Chromium。安装到开发环境后运行 `npm run test:browser -- --native --silent-device`。它使用虚拟麦克风、两个本机 WebRTC 端点和模拟回复。可用 `PLAYWRIGHT_PATH` 和 `CHROMIUM_PATH` 指定已有安装。

[GitHub Actions](https://github.com/Geeprox/Avela/actions) 在 macOS 和 Ubuntu 运行 `npm test`。Ubuntu 还会通过 Chrome 检查初次上课、退出扮演、关闭记录和刷新后的学习计划。这组测试可以用 `npm run test:browser -- --arrival-only --silent-device` 单独运行。

从[教师指引](server/teacher.md)了解 Elena 可以自主做哪些选择。[研究与产品设计](docs/研究与产品设计.md)记录了可尝试的方法和证据限制。[技术方案](docs/技术方案.md)和[教学验收](docs/教学验收.md)说明如何检查一项改动。自动测试可以复查交互和数据隔离，学习效果仍需真人和长期验证。

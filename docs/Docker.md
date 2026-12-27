# 用 Docker 运行 Avela

一套容器负责网页、语音会话建立、模型调用、个人档案和长期计划。服务不需要桌面应用、特定门户、指定域名或外部数据库。适合同一户受信任的使用者。能进入课堂的人可以切换和修改全部学习档案，也能使用服务端的 API 额度。请把访问控制放在课堂入口。

## 先在主机上打开

需要 Docker 与 Compose v2。在项目目录创建私有目录 `secrets`，将 OpenAI 项目密钥单独保存在 `secrets/openai.key`。也可用 `AVELA_OPENAI_FILE` 指定宿主机上的现有密钥文件。只放密钥本身。确保容器内的 node 用户可读，并限制其他用户的访问。构建上下文排除该目录。不要把密钥放进镜像、命令参数、页面或 Git。

```sh
docker compose config --quiet
docker compose up --build -d --wait
docker compose ps
```

在这台主机上打开 `http://127.0.0.1:41737/`。首次点「和 Elena 见面」即可添加或选择学习者。默认只发布到宿主机回环地址，不带登录流程。只能在可信主机和隔离的容器网络里使用这个模式。请勿直接对外发布该端口。

要让模型请求走 HTTP 代理，把 `AVELA_HTTPS_PROXY` 设置成容器能够到达的代理地址，比如 `http://proxy:8080`。未设置时直连。仅支持不含账号密码的 HTTP CONNECT 代理，隧道目的地固定为 OpenAI，TLS 校验证书。配置代理后失败就返回错误，不会换出口重发。容器内的回环地址只指向它所在的网络命名空间。

## 从手机或其他设备打开

使用已有访问认证的 HTTPS 反向代理。浏览器要允许麦克风权限。下面以 `https://example.org/study/` 为例，也可以使用域名根路径。外部地址须带末尾斜杠。建议给课堂独立的受信任来源。同源的其他应用也可以访问浏览器存储。

1. 准备独立的随机网关令牌，至少 32 个 ASCII 字符。保存为 `secrets/gateway.key`，同一值交给网关的私密配置。它只用于验证上游身份，和模型密钥分开。不要交给客户端。
2. 设好 `AVELA_PUBLIC_URL`，同时使用两份 Compose 文件。

```sh
export AVELA_PUBLIC_URL=https://example.org/study/
docker compose -f compose.yaml -f compose.gateway.yaml up --build -d --wait
```

3. 仅在登录及权限检查通过后，将 `/study/*` 反代给 `http://127.0.0.1:41737`，保留路径、外部 Host 和原始 Origin。将 `/study` 重定向至 `/study/`。清除上游 Cookie 和 Authorization，覆盖客户端自带的 `X-Avela-Gateway` 并填入私密网关令牌。保留课堂发出的 `X-Avela-Request`。对表单、脚本、静态文件、配图和 API 使用相同访问保护。关闭缓存，不记录请求内容、认证头或令牌，允许图片请求等待至少 120 秒。
4. 退出登录后应无法看到页面和档案。登录后检查档案选择、重开、文字、语音和自动配图。浏览器通过 WebRTC 和语音服务交换音频。容器代理只控制服务端 HTTPS，无法保证手机的音频链路也通过代理。

## 持久化与更新

挂载 `/data`，保留完整目录及权限。默认使用命名卷 `classroom`。换入口后第一次要选一次名字，原有计划、教师记忆和档案留在服务端。私人手记、字幕偏好和最近选择按浏览器来源分别保存。停止写入后备份整个数据卷。更新使用原来的项目名、数据卷和 Compose 文件组合。先校验，更新后核对原档案。停止用 `docker compose down`，不要加删除卷的选项。替换密钥或网关令牌后重新创建容器。

自行编排时使用 [Dockerfile](../Dockerfile)。入口为 `node server/container.mjs`。默认内部端口 41737，数据目录可由 `AVELA_DATA` 指定。优先使用 `OPENAI_API_KEY_FILE` 和 `AVELA_GATEWAY_TOKEN_FILE` 挂载只读文件。服务也支持注入对应的无后缀变量，两种方式只选一种。调整模型可以传入 `AVELA_LIVE_MODEL`、`AVELA_TEACHER_MODEL`、`AVELA_STUDIO_MODEL` 和 `AVELA_IMAGE_MODEL`。默认不记录对话与模型请求体。更换镜像时保留非特权用户、只读应用和持久化卷。

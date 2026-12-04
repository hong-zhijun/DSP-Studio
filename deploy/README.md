# DSP-Studio 部署说明

参考 `try-catch` 的同一套服务器部署方案（Debian 12 + 宝塔 + pm2）：

- **推送 `main` 自动部署。** GitHub Actions 在 GitHub 的机器上跑测试、构建、打包，通过 SSH 传到服务器，再执行服务器上的部署脚本。
- **服务器上不拉代码、不构建、不用 `npm/pnpm install`。** 服务端使用 Node 内置的 `node:sqlite`，无原生 C++ 编译依赖，包里仅附带 `hono` 和 `@hono/node-server`（约 1~2MB）。
- **只传有改动的文件。** 用 rsync 传到服务器上一直保留的 `upload/` 目录，断了能接着传，卡住会自动重试。
- 一个 Node 进程同时提供前端静态页面（`dist/`）和 `/api` 接口，只监听 `127.0.0.1:8791`，由宝塔的 nginx 对外提供 HTTPS。
- 数据库是一个 SQLite 文件（默认 `/www/wwwroot/dsp-studio/data/dsp.db`）。

部署脚本 `deploy/server/deploy.sh` 每次做的事：

1. 检查服务器 Node 运行环境（支持原生 TypeScript 入口与内置 `node:sqlite`），并热备份数据库；
2. 切换到新版本，旧版本留作 `app.prev`；
3. 用 pm2 重启（首次启动自动以 `node` 解释器运行 `app/server/index.ts --prod`）；
4. 请求 `http://127.0.0.1:<PORT>/api/health` 做健康检查。

重启或健康检查失败时，代码切回旧版本，数据库恢复到部署前的备份，服务照常运行。

---

## 一、第一次部署前（只做一次）

### 1. 服务器

Node 和 pm2 复用宝塔「Node.js 版本管理器」安装的版本（需 **Node 24**，或至少支持内置 `node:sqlite` 与原生 TS 运行的 Node 22.18+），在 `/www/server/nodejs/v版本号/bin` 下面。部署脚本会自动挑选最新版本，无需额外配置。

确保装有 `rsync`，并创建项目目录：

```bash
apt install -y rsync
mkdir -p /www/wwwroot/dsp-studio
```

- 配置文件 `/www/wwwroot/dsp-studio/.env` 第一次部署时自动生成，不用自己写。
- 部署脚本找不到 `node` 或 `pm2` 时会报错，并提示你在 `/www/wwwroot/dsp-studio/deploy.env` 里补 PATH，例如：
  ```bash
  export PATH="/www/server/nodejs/v24.21.0/bin:$PATH"
  ```

### 2. 宝塔站点（反向代理 + HTTPS）

1. 网站 → 添加站点：填 DSP-Studio 的域名，PHP 版本选「纯静态」。
2. 站点设置 → 反向代理 → 添加：目标 URL `http://127.0.0.1:8791`，发送域名 `$host`。
3. 站点设置 → SSL → Let's Encrypt 申请证书，打开「强制 HTTPS」。
   > 注意：生产环境（`NODE_ENV=production`）下登录会话 Cookie 启用了 `Secure` 属性，必须通过 HTTPS 访问，否则浏览器不会发送登录 Cookie。
4. 防火墙和安全组**不要**放行 `8791`：服务只监听本机，统一由 nginx 对外。

### 3. GitHub 仓库设置

打开 `DSP-Studio` 仓库的 **Settings → Secrets and variables → Actions**，填这几项：

| 类型 | 名称 | 值 |
|---|---|---|
| Secret | `SERVER_HOST` | 服务器 IP 或域名 |
| Secret | `SERVER_USER` | 部署用户，例如 `root` |
| Secret | `SERVER_SSH_KEY` | SSH 私钥文件的完整内容（可复用 `try-catch` 同一把私钥） |
| Secret | `SERVER_PORT` | SSH 端口，是 `22` 可以不填 |
| Variable | `DEPLOY_SERVER` | `true` |
| Variable | `SERVER_APP_DIR` | `/www/wwwroot/dsp-studio`（就是这个值可以不填） |

- `DEPLOY_SERVER` 没设成 `true` 之前，推送 `main` 只会跳过部署，不会报错。
- 如果想复用已有私钥，把本地私钥文件内容复制到 `SERVER_SSH_KEY` 即可；若重新生成：
  ```bash
  ssh-keygen -t ed25519 -f dsp_studio_deploy -N "" -C "github-deploy"
  ```
  再把 `dsp_studio_deploy.pub` 追加到服务器上部署用户的 `~/.ssh/authorized_keys`。

### 4. 第一次部署

上面都配好后，推送一次 `main`；或在 GitHub 的 **Actions → Deploy → Run workflow** 手动触发。

部署成功后：

- 打开 `https://你的域名/` 应能看到 DSP-Studio 页面；
- 打开 `https://你的域名/api/health` 应返回 `{"ok":true,"timestamp":...}`。

---

## 二、日常运维

- **更新**：推送 `main` 即可，部署进度在 GitHub 的 Actions 页面查看。
- **日志**：`pm2 logs dsp-studio`
- **在服务器命令行里使用 node / pm2**：宝塔装的 Node 不在默认 PATH 里，先执行一次：
  ```bash
  export PATH="/www/server/nodejs/v24.21.0/bin:$PATH"
  ```
- **重启**：`pm2 restart dsp-studio`

### 备份与恢复数据库

每次部署前都会通过 SQLite `VACUUM INTO` 自动热备份到 `/www/wwwroot/dsp-studio/backups/`，默认保留最近 14 份。

如需手动恢复某份备份（会丢掉备份时间之后的数据）：

```bash
cd /www/wwwroot/dsp-studio
ls -lt backups
pm2 stop dsp-studio
mkdir -p data/broken && mv data/dsp.db* data/broken/   # 连同 -wal、-shm 一起挪走留底
cp backups/某个备份.db data/dsp.db
pm2 start dsp-studio
```

- 数据库是 WAL 模式，`-wal`、`-shm` 必须和主文件一起挪走，不能只覆盖 `dsp.db`。
- 确认恢复正常后，`data/broken/` 可以删掉。

### 手动回滚代码

```bash
cd /www/wwwroot/dsp-studio && mv app app.bad && mv app.prev app && pm2 restart dsp-studio
```

### 配置（`.env`）

第一次部署自动生成 `/www/wwwroot/dsp-studio/.env`：

```env
NODE_ENV=production
PORT=8791
HOST=127.0.0.1
DB_PATH=/www/wwwroot/dsp-studio/data/dsp.db
```

- `DB_PATH` 请保持使用**绝对路径**（因为 pm2 运行目录为 `app/`，方便服务托管 `app/dist` 静态文件）。
- 修改端口后记得同步修改宝塔反向代理目标端口，并执行 `pm2 restart dsp-studio --update-env` 生效。

---

## 三、服务器目录结构

```text
/www/wwwroot/dsp-studio/
  .env                运行配置
  deploy.env          （可选）给部署脚本补 PATH
  app/                当前版本（dist/ 前端页面、server/ 服务端、node_modules/、package.json、deploy.sh）
  app.prev/           上一个版本
  upload/             rsync 增量上传中转目录，不要删
  data/dsp.db         SQLite 数据库
  backups/            每次部署前的数据库热备份（保留最近 14 份）
```

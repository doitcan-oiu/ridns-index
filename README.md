# Ri DNS 用户门户

这是一个独立部署的 React 19、TypeScript、Tailwind CSS 4 用户门户。[New API](https://github.com/QuantumNous/new-api) 继续处理账户、鉴权、模型路由和计费。管理员可查看全站用量和使用日志，在门户管理赠金活动。赠金服务使用 Node.js 和 SQLite，直接调用 New API 已有的订阅接口。

| 页面 | 地址 |
| --- | --- |
| 首页、模型库、接入文档 | `/`、`/models`、`/docs` |
| 新闻、关于我们 | `/news`、`/news/:slug`、`/about` |
| 控制台新闻 | `/console/news`、`/console/news/:slug` |
| 在线对话 | `/console/chat`，旧链接 `/playground` 会保留查询参数并重定向 |
| 登录与注册 | `/login`、`/register` |
| 用量概览、密钥管理、使用日志 | `/console`、`/console/keys`、`/console/logs` |
| 账单、订阅、推广联盟 | `/console/wallet`、`/console/subscriptions`、`/console/invites` |
| 赠金管理（管理员、超级管理员） | `/console/admin/bonuses` |
| 通知与偏好、账户绑定 | `/console/settings`、`/console/settings/bindings` |
| 账户安全、登录会话、访问令牌 | `/console/settings/security`、`/console/settings/sessions`、`/console/settings/tokens` |

## Docker Compose 启动

在项目根目录运行以下命令。默认启动门户和赠金服务，使用现有的 `https://api.ridns.com`，不需要在宿主机安装 Node.js 或另起 New API。未配置管理员令牌时关闭活动管理和发券，普通订阅仍可用。

```sh
docker compose up -d --build
docker compose ps
```

打开 [http://127.0.0.1:8088](http://127.0.0.1:8088)。[Dockerfile](Dockerfile) 在 Node.js 24 中构建前端，运行时由 Nginx 提供页面和同源反代。`/healthz` 只检查本地页面，`/api/status` 可用来验证到 New API 的连通性。**默认连接真实后端**，登录后创建密钥、调用模型、充值等均会操作真实账户。

建议在项目根目录的 `.env` 中设置地址和端口。直接编辑 [docker-compose.yml](docker-compose.yml) 时保留两个服务共用的 YAML 锚点。以下示例使用独立的门户和 API 域名。

```yaml
environment:
  NEW_API_ORIGIN: &new_api_origin "https://api.ridns.com"
  SDK_ORIGIN: ""
  PORTAL_ORIGIN: &portal_origin "https://ridns.com"
  VITE_SITE_NAME: "Ri DNS"
  PORTAL_TRUSTED_PROXY: ""
ports:
  - "127.0.0.1:8088:8080"
```

只改这些配置时，执行 `docker compose up -d` 即可应用，刷新浏览器查看。更新源码或首次从旧的构建参数版本升级时，执行 `docker compose up -d --build`。保留文件里的 `${变量:-默认值}` 写法时，也可以用宿主机环境变量或根目录 `.env` 覆盖默认值，参考 [.env.example](.env.example)。Compose 不读取 Vite 的 `.env.local`。

地址只填协议、主机和可选端口，不带路径、查询参数或凭据。页面会为 SDK 地址补上 `/v1`。例如 New API 在容器内网时，可将 `NEW_API_ORIGIN` 设为 `http://new-api:3000`，并将 `SDK_ORIGIN` 设为用户可访问的 `https://api.ridns.com`。两个服务需要能够通过该内网地址通信。

若主域名和 `www` 入口都能领券，在服务器项目根目录的 `.env` 中用英文逗号分隔，每项都要写协议。

```dotenv
PORTAL_ORIGIN=https://ridns.com,https://www.ridns.com
```

单域名配置保持现有写法。只列出自己控制的门户入口，非默认端口也要写上。留空项、使用通配符或填写路径会导致启动失败。首次升级执行 `docker compose up -d --build`，之后只调整域名列表时执行 `docker compose up -d`。可用 `docker compose exec bonus printenv PORTAL_ORIGIN` 核对生效的列表。

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `PORTAL_BIND`、`PORTAL_PORT` | `127.0.0.1`、`8088` | 仅监听本机，方便宿主机反代。 |
| `PORTAL_ORIGIN` | `https://ridns.com` | 门户和赠金服务共用的来源列表。Nginx 按请求的 Host 选择转发协议、主机和 Cookie 域名，未匹配时用第一项。赠金服务按完整来源校验领券请求。 |
| `NEW_API_ORIGIN` | `https://api.ridns.com` | Nginx 连接的 New API 上游，不能指向门户自身。 |
| `SDK_ORIGIN` | 空 | 对外展示的 SDK 来源。留空时公开使用 `NEW_API_ORIGIN`。 |
| `PORTAL_TRUSTED_PROXY` | 空 | 可选，仅限一个受信任的前置代理 IP。留空时忽略来访者自带的真实 IP 头。 |
| `VITE_SITE_NAME` | 空 | 从 New API 获取站点名。Docker 构建固定关闭演示模式。 |
| `BONUS_ADMIN_TOKEN` | 空 | 仅传给赠金服务的 New API 管理员个人访问令牌，填原值，省略 Bearer 前缀。 |
| `BONUS_ADMIN_USER_ID` | 空 | 仅上游要求 `New-Api-User` 时填写令牌所属管理员 ID。 |

### 接到现有 OpenResty

在宿主机的每个门户 HTTPS 站点内使用以下配置，转发到同一个门户容器并保留浏览器原始 `Host`（含非默认端口）和 `Origin`。由容器统一处理静态资源、页面回退和 API 允许列表，避免旧的 `/api/` 或 `/pg/` 规则截走请求。若使用安全会话 Cookie，请将各个 HTTPS 门户来源也加入 New API 的 [`SESSION_COOKIE_TRUSTED_URL`](#new-api-会话设置)，用于登录和续期。

```nginx
location / {
    proxy_pass http://127.0.0.1:8088;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header Connection "";
    proxy_cache off;
    proxy_next_upstream off;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 600s;
    client_max_body_size 64m;
}
```

经 HTTPS 门户访问 `/api/status`，在 `docker compose logs --tail=20 portal` 中确认容器实际看到的上一跳来源。如果是受控且会覆盖 `X-Real-IP` 的宿主机入口，将该地址填入 `PORTAL_TRUSTED_PROXY` 后执行 `docker compose up -d`。保持端口仅供该入口访问。再按下文的[两台服务器配置](#门户和-api-分属两台服务器未开启-cdn)设置 API 服务器 B 的真实 IP 传递，避免多人共享代理限额。

### 配置赠金活动

1. 在 New API 原站完成[支付合规确认](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/subscription.go#L338-L352)。用管理员账号创建单独的个人访问令牌，勾选 [`billing:read` 和 `billing:write`](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/middleware/access_token_routes.go#L118-L134)。两项都需要。请勿使用模型调用密钥。
2. 在服务器的 `.env` 中填入 `BONUS_ADMIN_TOKEN`，并将用户实际访问的所有门户来源写入 `PORTAL_ORIGIN`，多个来源用英文逗号分隔。通过本机 HTTP 直连 Compose 时填 `http://127.0.0.1:8088`。将 `NEW_API_ORIGIN` 指向正确的 New API 实例，跨主机使用 HTTPS。执行 `docker compose up -d --build`。令牌只用于服务端，不能带 `VITE_` 前缀、写在页面里或提交到 Git。
3. 在 New API 中创建一个从未对外售卖的专用订阅套餐并下架。填写有限的总额度和有效期，不重置额度，不变更用户分组。建议允许钱包回退。套餐的[每人限购次数](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/model/subscription.go#L462-L481)应不低于活动的每人限领次数，填 0 代表套餐不限购。面额按套餐的 `total_amount` 和站点额度换算规则显示，套餐售价不决定赠金。比如推广 5 元、7 天有效，就按站点换算设置价值 5 元的总额度和 7 天时长。
4. 用管理员或超级管理员登录门户，进入「管理员 → 赠金管理 → 新增活动」，选择套餐或输入 ID，填写名称、说明、总领取人数、每人限领次数和领取时间，勾选「上线活动」。时间按浏览器本地时区填写，留空不限。每个活动独占一个套餐 ID，创建后不能换绑。可编辑活动、暂停或恢复发放。暂停或结束只影响新领取，已发放的券按各自的有效期使用。
5. 用户进入「账单 → 账户钱包」确认领取，可查看本人已领次数、剩余人数、可用赠金、领取记录和到期时间。每次领取对应一张独立生效的券。钱包按有效赠金订阅的剩余额度求和，不增加充值余额。门户的普通订阅列表和历史记录始终排除所有绑定过的套餐 ID。请勿将原有付费套餐改作赠金，或将赠金套餐重新上架。

每个活动的「总领取人数」按不同账号计数。「每人限领次数」默认 1 次，按活动累计，不随券到期或用完重置。例如总人数 100、每人 3 次，最多发放 300 张。第一次领取时预留一个名额，后续领取不再占新名额。满员后已有参与者可以继续领到个人上限。管理员可调整两项上限，总人数不能低于已占人数，降低每人次数不会撤回已发的券。若旧套餐原先限购 1 次，请先到 New API 提高套餐限购，再刷新赠金管理并编辑活动。

默认保留原有扣费偏好。使用「余额优先」或「仅余额」的用户可勾选「领取后设为订阅优先」，也可在到账后从钱包单独修改。这会影响该账号的全部订阅。「仅订阅」用户保持原设置。[New API 按到期时间和 ID 选择可覆盖本次预扣的订阅](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/model/subscription.go#L1280-L1305)，不能单独指定赠金先于所有付费订阅，也不能将一笔预扣拆到多张券和余额中。订阅优先模式下，只有[所有生效订阅都允许回退](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/model/subscription.go#L846-L862)时才能使用钱包兜底。扣费由原有 New API 执行，SDK 地址、密钥和模型请求路径保持不变。

赠金服务只在 Compose 内网监听，Nginx 将 `/api/bonus/*` 转给它。服务通过 `/api/user/self` 验证用户 ID 和角色，核对当前套餐及用户订阅历史后，在 SQLite 事务中预留名额，再由服务端[绑定套餐](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/model/subscription.go#L686-L716)。更改额度、时长、钱包回退规则或重新上架会阻止继续发放。需要不同条款时请新建套餐和活动。

同一账号对同一次领取重复提交只处理一次。上游明确拒绝时撤销当次预留，仅首次领取失败会腾出人数名额。超时或返回结果不确定时保留「处理中」，不自动重发。用户刷新钱包时会再次核对同套餐的新增订阅编号和记录数量，确认已经发放后更新状态。待确认期间无法继续领取该活动。长期未确认时，可在门户 SQLite 中只读查询 `SELECT campaign_id, user_id, plan_id, claim_no, created_at FROM bonus_claims JOIN bonus_campaigns ON id = campaign_id WHERE status = 'pending'`，对照 New API 的订阅记录和请求日志。确认未到账且原请求已结束后，可由管理员在 New API 原站为该用户补发同一套餐，再刷新钱包核对。不要直接清空领取表。

### SQLite 持久化与检查

```sh
docker compose run --rm --build sqlite-init
```

该命令可选，用于检查数据库完整性。赠金服务启动时自动在命名卷 `portal-data` 的 `/data/portal.sqlite` 建表，使用 UID 1000。只有赠金服务和检查工具挂载数据卷。数据库记录活动、套餐映射和领取状态，用户余额和消费仍存放在 New API。旧版数据库在赠金服务启动时自动迁移，保留原有领取人数上限，已有领取和待确认的记录均作为首次领取处理，旧活动默认每人限领 1 次。升级前请备份数据卷。

同一个门户只使用一份持久库，切换 New API 实例时隔离各自的数据卷。保留相同的 Compose 项目名以复用原卷。请使用 SQLite 在线备份或停服后备份整个卷，包括 WAL 文件。丢失该库会丢失活动、套餐分类和限领记录。`docker compose down` 会保留数据卷，勿用 `down -v`。

## 本地开发

推荐 Node.js 24 和 npm。测试会直接导入 TypeScript 源文件，使用 Node.js 22 时请选择 [22.18.0 或更新的小版本](https://nodejs.org/en/blog/release/v22.18.0/)。

在 macOS 或 Linux 上，运行以下命令安装依赖并启动本地演示。

```sh
npm ci
VITE_DEMO=true npm run dev
```

打开终端显示的本机地址，通常为 `http://127.0.0.1:5173`。普通演示账号为 `demo`，管理员演示账号为 `demo-admin`，密码均为 `demo123456`，一次性演示兑换码为 `RIDNS-DEMO`。可以用管理员创建活动，再在同一浏览器退出并换普通账号领取。演示模式使用本地存储，不需要单独启动赠金服务。请勿输入真实账号、密码或密钥。

联调时可以复制 [`.env.example`](.env.example) 为 `.env.local`，按需修改后运行 `npm run dev`。**默认连接真实后端**，创建密钥、兑换、充值和订阅会操作真实账户。余额购买套餐会扣费，调试请求也可能产生费用。只在本机运行开发服务器。

非演示模式还需单独启动赠金服务以提供订阅分类。将 `.env.local` 中的 `PORTAL_ORIGIN` 改为 Vite 的实际访问来源，设置 `BONUS_DB_PATH` 指向静态目录外、父目录可写的 SQLite 文件。另开终端执行 `node --env-file=.env.local server/bonus.mjs`，默认仅监听 `127.0.0.1:8787`。不填管理员令牌可测试普通订阅。请使用独立测试实例验证发放。

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `NEW_API_ORIGIN` | `https://api.ridns.com` | 本机反代上游及页面展示的 SDK 来源，包含协议和可选端口，不带路径。 |
| `VITE_SITE_NAME` | 空 | 留空时从站点设置取名称，缺省使用 Ri DNS。 |
| `VITE_DEMO` | `false` | 设为 `true` 使用本地演示数据。 |

修改配置后重启开发服务。手动发布静态文件时需重新构建。[`VITE_*` 变量会进入浏览器代码](https://vite.dev/guide/env-and-mode)，Vite 构建也会公开展示 `NEW_API_ORIGIN`。不要在这些变量、静态文件或反向代理中放入管理密钥、固定用户密钥或后端会话密钥。

## 测试与构建

```sh
npm test
VITE_DEMO=false npm run build
VITE_DEMO=false npm run preview
```

`npm test` 使用模拟响应检查客户端逻辑，并在临时 SQLite 库验证权限、库存和异常发放。构建先运行 TypeScript 检查，再将生产静态文件写入 `dist/`。最后一行是可选的[本地构建预览](https://vite.dev/guide/static-deploy.html)。开发和预览服务器均启用同源反代。演示模式拒绝所有 API 转发。直接部署 `dist/` 时 SDK 地址在构建时确定，Docker 部署时由容器启动配置指定。

## 生产部署

浏览器向门户当前域名发起请求。门户代理按方法和路径转发公开接口、用户接口及全站日志和用量只读查询。New API 使用当前登录会话校验权限。门户联调不需要在 API 上开放额外的 CORS 来源。

| 地址 | 用途 |
| --- | --- |
| `https://ridns.com` | 独立门户，页面路由回退到 `index.html`。 |
| `https://ridns.com/api/…` | 由门户反代放行的接口，包括站点状态、定价、登录、密钥、日志和钱包。 |
| `https://ridns.com/pg/chat/completions` | 已登录用户的在线对话，支持流式响应和附件。 |
| `https://api.ridns.com/v1` | 对外公布的 SDK 地址。门户不代理 `/v1`。 |

### 手动部署门户与 CDN

在静态根目录外部署 [server](server/) 内的全部 `.mjs` 文件，用 Node.js 24 常驻运行 `node --env-file=/etc/ridns/bonus.env server/bonus.mjs`。环境文件按[赠金配置](#配置赠金活动)设置上游和门户来源，指定 `BONUS_DB_PATH` 为持久化文件，限制文件和目录权限。服务与 Nginx 在同机时保留示例中的 `set $ridns_bonus_origin http://127.0.0.1:8787;`，无需对外开放该端口。不要将 New API 订阅管理接口直接开放给浏览器。

1. 运行 `npm ci`、`npm test` 和 `VITE_DEMO=false npm run build`，将 `dist/` 内容发布到门户根目录，保留 [Lumen 许可](public/Lumen-LICENSE.txt)。
2. 将 [API 允许列表](deploy/portal-api-map.inc) 和 [共享路由](deploy/portal-server.inc) 复制到 `/etc/nginx/ridns/`，再将 [Nginx 示例](deploy/nginx.conf.example) 放在 `http` 上下文内，按实际部署修改域名、静态目录和证书路径。检查共享路由中上游 TLS 验证使用的 CA 文件。先用 `nginx -t` 检查，再重载门户配置。新增用户接口时同步更新 [Vite 路由](deploy/portal-proxy.ts) 和 Nginx 允许列表。
3. CDN 对 `/api/*` 和 `/pg/*` 跳过缓存和自动重试，保留查询参数、请求体、`Authorization`、`Origin`、`Cookie`、`Set-Cookie`、`New-Api-User`、`X-Auth-Session` 和 `Retry-After`。对话路径还要关闭响应缓冲，核对流式超时和上传大小。仅对带哈希的静态资源配置长期缓存。
4. 有 CDN 时，在门户入口用 [realip](https://nginx.org/en/docs/http/ngx_http_realip_module.html) 仅信任该 CDN 官方公布的回源网段，使用其覆盖写入的真实客户端 IP 头。示例里的网段和头名为占位符。若门户再请求另一个经过 CDN 的 API 域名，第二层 CDN 可能把客户端地址替换成门户出口。可让门户通过受限内部网络访问 API 入口，同时保留对外 SDK 域名，逐跳核对 IP。勿让上游指回门户自身。
5. 旧直连登录签发的 Cookie 仍属于 API 域名。切回门户反代后可能需要重新登录。门户仅持久化会话标记，访问令牌保留在内存中。

### 门户和 API 分属两台服务器，未开启 CDN

浏览器 → 门户服务器 A（ridns.com）→ API 服务器 B（api.ridns.com 的 OpenResty）→ New API 容器。两个信任地址的用途不同。

1. A 使用[门户示例](deploy/nginx.conf.example)，用实际连接地址覆盖 `X-Real-IP` 和 `X-Forwarded-For`。不要直接转发浏览器自带的同名值。
2. B 在转给 New API 的现有位置合并 [API 入口配置](deploy/new-api-real-ip.inc.example)，将示例 IP 换成 B 实际看到的 A 的专用出口 IP。若 A 同时使用 IPv4 和 IPv6，应逐个列出可信出口。要求 OpenResty 启用 [realip 模块](https://nginx.org/en/docs/http/ngx_http_realip_module.html)。对现有配置做语法检查后再重载。
3. New API 容器的 `TRUSTED_PROXIES` 只填它实际看到的 B 的代理地址。确认容器端口仅向可信代理开放。若当前为 `0.0.0.0`，可先从 New API 日志中查一次经 B 的请求，识别这条连接的对端。固定 Docker 网络地址或确保重建后仍匹配，修改容器环境后用 Compose 更新服务。
4. 部署后分别用家庭网络和手机移动网络访问门户的 `/api/status`，对照 New API 同时段的访问日志，检查是否分别显示两个网络的出口 IP。不要把浏览器开发工具里的远程地址当作 New API 识别的访客 IP。

本地 `127.0.0.1:5173` 通过 Vite 直接访问 B，跳过 A。B 此时应识别开发机的公网出口。不要把本机公网 IP 加入 B 的可信代理列表。已登录的浏览器完整刷新会触发会话续期，普通站内切换会复用仍有效的访问令牌。即使真实 IP 传递正确，办公室等共享公网出口的用户依然共享该 IP 的关键操作额度。

### New API 会话设置

使用 HTTPS 安全 Cookie 时，按实际用到的域名设置 New API 容器的 `environment`。下例保留 API 原站、门户和 www 入口。

```yaml
- SESSION_COOKIE_SECURE=true
- SESSION_COOKIE_TRUSTED_URL=https://api.ridns.com,https://ridns.com,https://www.ridns.com
```

v1.0.0-rc.52 [启动时验证整个列表](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/common/session_cookie.go#L42-L78)。任何 HTTP 项（包括 `http://127.0.0.1:5173`）都会导致启动失败。关闭或不设置 `SESSION_COOKIE_SECURE` 时须同时移除可信列表。修改环境变量后按下文的 Compose 步骤重建 New API 服务。

生产 Nginx 保留浏览器的真实 `Origin`，由 [New API 校验续期和退出请求](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/middleware/auth_origin.go)。本机 Vite 只监听回环地址，核对请求的主机、端口和来源后，仅对续期及退出使用上游来源。保留 `Secure`、`HttpOnly` 和 `SameSite`。若浏览器拒收本机 HTTP 的安全 Cookie，请使用同源 HTTPS 测试站。

### 第三方登录

`/login` 复用 [New API 的公开站点配置](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/misc.go) `GET /api/status`，按启用状态和可用参数显示 GitHub、Discord、LINUX DO、OIDC、Telegram 和自定义 OAuth 登录按钮。调整后刷新页面即可，门户无需保存客户端密钥。

点击按钮后，门户通过 `POST /api/oauth/state` 发起登录，授权完成后在原标签页的 `/oauth/<provider>` 校验登录状态，再由 `GET /api/oauth/<provider>` 向 New API 换取会话。登录成功后返回之前访问的控制台页面。

例如门户为 `https://ridns.com`，上游为 `https://api.ridns.com`，则 LINUX DO 的浏览器回调应回到 `https://ridns.com/oauth/linuxdo`。请让 [OAuth 回调](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/web/src/lib/oauth.ts) 和登录页使用相同的协议、域名及端口。若服务端也指定了回调地址，需与第三方登记的地址一致。外层代理和 CDN 应保留回调参数，避免缓存响应或在访问日志中记录授权码和登录状态。

### 账户设置

点击控制台左下角的头像，可直接打开「账户设置」或「账户安全」。站点按 New API 用户权限显示可用操作。

- 「通知与偏好」支持邮箱、Webhook、Bark、Gotify，可设置余额提醒阈值、接受未定价模型和记录 IP 地址。保存时只提交所选渠道的通知地址和凭据。管理员还可以设置个人的渠道通知和上游模型更新提醒。
- 「账户绑定」支持邮箱验证和已配置的第三方登录方式。绑定与身份验证使用独立授权窗口，回调域名需与门户一致。已有自定义 OAuth 绑定可在此解除。
- 「账户安全」支持密码、通行密钥、双重验证和备用码。通行密钥需要浏览器支持 WebAuthn，生产环境需使用 HTTPS，并在 New API 中配置与门户匹配的 RP ID 和允许来源。删除账户需输入用户名并完成安全验证。
- 「登录会话」显示当前及其他设备，可逐个撤销或退出其他会话。「访问令牌」用于调用面板 API，支持个人权限、有效期和访问记录。创建后请立即保存令牌。调用模型请使用「密钥管理」中的 API 密钥。

手动部署时请同步更新 [Nginx 接口允许列表](deploy/portal-api-map.inc)。反代应保留 `X-Security-Proof`。请勿在代理日志中记录安全凭据、请求体、授权码或完整回调地址。

### 部署后检查

- 刷新 `/models` 和 `/console/keys`，核对页面路由和登录跳转。浏览器网络面板中的 `/api/status` 和 `/api/pricing` 应使用门户域名，响应为 JSON。若得到 HTML，检查是否匹配了静态页面回退。
- 用测试账户登录、刷新、退出，核对续期 Cookie。对话应逐段返回。检查 CDN 没有缓存这些响应，也没有把上游的 401、429 或 502 改成状态码 200 的错误页。

## New API 返回 HTTP 429

CDN 和 New API 各自都可能执行限流。全局限额设为 `1000000` 次 / 180 秒会大幅削弱后端限流，且不改变敏感操作的独立限额。先确认两个不同公网出口的用户在 New API 日志中可被区分，再按真实负载设置限额。

| 现象 | 优先检查的 New API 配置 | v1.0.0-rc.52 默认值 |
| --- | --- | --- |
| 连 `/api/status`、`/api/pricing` 和账户查询都返回 429 | `GLOBAL_API_RATE_LIMIT` 和 `GLOBAL_API_RATE_LIMIT_DURATION` | 每 IP 360 次 / 180 秒 |
| 普通查询成功，登录、会话续期、查看完整密钥、充值下单等返回 429 | `CRITICAL_RATE_LIMIT` 和 `CRITICAL_RATE_LIMIT_DURATION` | 这些操作额外共用每 IP 20 次 / 1200 秒 |

参考该版本的[默认值](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/common/init.go#L119-L135)、[账户路由](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/router/api-router.go)和[限流中间件](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/middleware/rate-limit.go#L103-L180)。只有对话或 SDK 返回 429 时，应单独检查模型、分组和上游服务。前端只在服务端提供 `Retry-After` 时暂停同一路径的读取和会话续期，不自动重放付款、兑换或对话。

**检查最后一跳。** [New API 的 TRUSTED_PROXIES](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/common/trusted_proxies.go) 显式配置会替换默认列表。填入 New API 直接连接的可信代理地址或精确网段，例如实际与容器通信的 OpenResty 地址。[Gin 会把单个 IPv4 地址解析为 /32](https://github.com/gin-gonic/gin/blob/v1.9.1/gin.go#L360-L380)，所以 `0.0.0.0` 通常不会匹配实际代理。不要扩大到 `0.0.0.0/0` 或 `::/0`。

### API 入口的本机 Docker 对照测试

使用 `calciumion/new-api:v1.0.0-rc.52`、临时 SQLite、内存限流和 Nginx。在隔离网络里用两个来源对同一代理发出请求。来源 A 串行请求 `/api/status`，首次返回 429 后改查 `/api/pricing`，随后来源 B 查询 `/api/status`。

| 每 IP 限额 | 代理设置 | A 首次 429 | A 查价格 | B 查状态 |
| --- | --- | --- | --- | --- |
| 360 次 / 180 秒 | 默认，代理位于私网 | 第 361 次 | 429 | 200 |
| 720 次 / 180 秒 | 同上 | 第 721 次 | 429 | 200 |
| 3 次 / 30 秒 | `TRUSTED_PROXIES=none` | 第 4 次 | 429 | 429 |
| 3 次 / 30 秒 | 只信任该测试代理的单个地址 | 第 4 次 | 429 | 200 |

后两行仅用于验证 IP 识别。真实用户如果共用同一个公网出口，即使代理正确转发 IP，也仍然共用该 IP 的额度。

### 在 Docker 中调整限额

以下示例假定服务名为 `new-api`。确认实际使用的是默认值且客户端 IP 已正确区分后，可以先试每 180 秒 720 次。保留原敏感操作限制。生产环境先备份配置并确认数据卷、数据库和会话密钥已持久化，应用配置会短暂中断服务。

1. 在 **New API 后端**的 Compose 文件中，给原有 `services.new-api.environment` 列表追加或更新下面两行。保留其他变量。若使用映射格式，写成 `GLOBAL_API_RATE_LIMIT: "720"` 和 `GLOBAL_API_RATE_LIMIT_DURATION: "180"`。

   ```yaml
   - GLOBAL_API_RATE_LIMIT=720
   - GLOBAL_API_RATE_LIMIT_DURATION=180
   ```

2. 在原 Compose 项目目录执行以下命令。如果使用自定义项目名或配置文件，沿用已有的 `-p` 和 `-f` 参数。

   ```sh
   docker compose config --quiet
   docker compose up -d --no-deps new-api
   docker compose exec -T new-api printenv GLOBAL_API_RATE_LIMIT GLOBAL_API_RATE_LIMIT_DURATION
   ```

   依次输出 `720` 和 `180` 表示容器已收到这两个值。仅运行 [docker compose restart](https://docs.docker.com/reference/cli/docker/compose/restart/) 不会更新容器环境。[docker compose up](https://docs.docker.com/reference/cli/docker/compose/up/) 会根据配置变化重建服务。恢复原值后同样执行这些命令即可回退。

3. 若已有 [env_file](https://docs.docker.com/compose/how-tos/environment-variables/set-environment-variables/)，可将[示例文件](deploy/new-api-limits.env.example)的两行合并到现有文件，检查 `environment` 中没有覆盖它们的同名变量。只修改 Compose 用于变量替换的 `.env` 或门户的 `.env` 无法自动传给容器。若用 [docker run](https://docs.docker.com/reference/cli/docker/container/run/)，在原启动命令的镜像名前添加 `--env-file /实际路径/new-api-limits.env` 或两个 `-e` 参数，保留原配置、挂载、网络和镜像版本，按原流程重建容器。

## 数据和页面约定

- [新闻](src/NewsPage.tsx)在门户和控制台共用列表与详情。列表复用 [New API 的 `GET /api/status`](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/misc.go#L124-L174) 返回的 `announcements`，按时间倒序只显示标题和未读标记。
- [网站公告](src/SiteNotice.tsx)单独读取 `GET /api/notice`，显示在顶部语言切换右侧。手机上点喇叭图标查看全文。公告为空或加载失败时隐藏入口，不影响新闻列表和未读数。升级部署时，请按 [API 允许列表](deploy/portal-api-map.inc)放行 `GET /api/notice`。
- 新闻正文、附注和网站公告支持 Markdown 与 HTML，展示前会过滤脚本、事件属性、嵌入框和自定义样式。建议新闻以 `# 标题` 或 `<h1>标题</h1>` 开头。详情的「复制链接」始终指向公开新闻页。
- [未读记录](src/news.ts)参照 [New API 前端的本地存储方式](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/web/src/stores/notification-store.ts#L38-L88)，在当前站点按账号分别保存文章标识和内容指纹，访客独立记录。打开详情标记单篇，列表可一次标记全部。不同设备、浏览器和 New API 原站之间不共享已读记录。

- 网站首次打开时读取浏览器首选语言。所有 `zh` 语言变体使用简体中文，其他语言和无法识别的设置都使用英文。点击首页或控制台导航栏左侧的国旗可切换语言，手动选择保存在当前站点的 `localStorage` 键 `ridns.language` 中。选择「跟随浏览器」会清除偏好并恢复自动识别。
- [语言设置](src/language.ts)同时控制界面语言和后续 API 请求的 `Accept-Language`。切换界面语言会更新日期和数字的显示格式，计价币种仍取自站点配置。模型 ID、分组名、用户输入及服务端返回的原始内容保持不变。
- 中文使用 Noto Sans SC，西文使用 Geist，等宽文本使用 Geist Mono，首页保留 Instrument Serif 斜体。字体由 Fontsource 提供，随站点部署，浏览器按字符范围加载所需的 WOFF2 文件。[字体许可](public/fonts/)随构建产物一起发布。
- [首页](src/Home.tsx)的模型数量、提供商、分组、接口格式和价格来自模型库。控制台预览和功能卡中的模拟用量仅用于展示，示例开关不会修改用户密钥。[使用场景](src/LumenVoices.tsx)里的九个例子可以直接替换。请求示例保留在 [接入文档](src/Docs.tsx)。
- 全站固定使用深色。用量概览支持最近 1 小时、24 小时、7 天、14 天或 30 天，环比使用前一个等长时段。管理员和超级管理员进入概览时默认查看「全部用户」，可切换到「仅自己」，普通用户仅能查看个人用量。切换范围时保留时段，本期、上期和图表使用同一范围。平均 RPM 和 TPM 分别按总请求数和总 Token 数除以所选时长的分钟数计算。缓存读取与写入单独统计，不重复加到总 Token 数中。
- [用量统计](src/console-usage.ts)每个时段最多读取 3 页消费日志，每页 100 条。无法读全日志时优先采用 [New API 按小时汇总的数据](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/model/usedata.go#L152-L180)，全站通过 `GET /api/data/` 读取，个人通过 `GET /api/data/self` 读取。缺失的缓存字段显示「—」。数据不完整时显示提示并隐藏不可计算的环比。图表支持按模型查看消耗分布、调用趋势、占比和排行。个人视图保留账户概况，有日志明细时可按密钥名查看，最多读取 2 页密钥列表，不获取完整密钥。全站视图按模型统计，隐藏个人余额和密钥。超过 12 个系列时将长尾合并为「其他」，调用次数排行保留完整列表。
- [性能健康](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/perf_metrics.go#L16-L60)展示分组内所有请求的整体成功率、平均延迟、吞吐量及各模型成功率。「全部用户」通过 `GET /api/data/perf-metrics/summary?hours=…` 查询全站分组，个人视图通过 `GET /api/perf-metrics/summary?hours=…` 查询账户可用分组。该接口按整点统计并包含当前小时，在标题上悬停可查看实际时间范围。接口不可用或没有样本时隐藏此栏，不影响用量统计。切换图表或展开模型无需额外请求。
- 接口封装位于 [src/api.ts](src/api.ts)。生产模式不会回退到演示数据。用户登录态由 New API 签发，短期访问令牌保留在当前页面内存中。不同标签页登录或退出时同步刷新。
- 密钥管理页从 `GET /api/status` 返回的 `data.api_info` 读取线路。网格默认按配置顺序展示所有线路的名称（`route`）、描述（`description`）、原始地址（`url`）和延迟。可按名称、描述、地址搜索，或按延迟从低到高排列。每个地址都可直接复制，根地址另有「复制 /v1」。当 `api_info_enabled` 关闭或没有有效线路时，沿用默认 SDK 地址。修改 New API 配置后，刷新门户即可读取。
- 进入密钥页时，浏览器对每个不同的线路地址发出一次匿名 `HEAD` 请求，最多同时检测 4 个地址，5 秒超时。可单独重测或全部重测。结果反映当前网络的 HTTP 响应耗时，可能包含 DNS、TLS 和重定向耗时，不能据此判断接口健康或推理速度。测速不经过门户代理，不附带账户登录信息。内网 IP、回环地址和 HTTPS 页面上的 HTTP 地址会跳过。部署时若使用 CSP，需在 `connect-src` 中允许所配置的线路。演示模式只显示模拟延迟。
- [密钥列表](src/ConsoleKeys.tsx)默认每页显示 10 条，可选 20、50 或 100 条。输入名称后按回车或点击放大镜提交搜索。按名称通过同源接口 `GET /api/token/search` 查询。列表使用脱敏密钥，点击查看或复制时才按需读取明文。查看后 30 秒、切换浏览器标签页、翻页或按 Esc 时，列表会重新隐藏密钥。
- 在密钥右侧的「…」菜单中选择「编辑密钥」，可以修改名称、分组、有效期和剩余额度。选择天数时从保存时刻起算。编辑不会更换密钥值或自动启用密钥。已过期或额度耗尽的密钥可在续期或补充额度后手动启用。
- 保存时先通过 [`GET /api/token/{id}`](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/token.go#L151-L164) 读取最新脱敏配置，再合并改动并通过 [`PUT /api/token/`](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/token.go#L380-L450) 保存，保留模型限制和 IP 白名单。手动部署时请同步更新 [Nginx 白名单](deploy/portal-api-map.inc)。
- 创建或编辑密钥时，[分组选择器](src/KeyGroups.tsx)优先读取 `GET /api/user/self/groups` 的描述和账户倍率。旧版只返回描述时，可使用已加载的 `/api/pricing` 同名倍率。选择「跟随账户」会提交空分组，固定分组提交原名。状态优先识别描述开头明确标注的维护、停用和不可用信息，再参考模型库中的分组关联。可用表示该组有已列出的模型，未做实时探测。自动路由只标记为可选，缺少依据时显示「未确认」。状态仅供参考，分组权限由 New API 决定。
- 在「搜索模型名」输入完整或部分模型 ID 可筛选分组。多个关键词需出现在同一个模型 ID 中，忽略大小写。点击分组右侧的模型数量可展开[匹配的模型列表](src/GroupModels.tsx)，继续按模型 ID 或提供商搜索。列表根据 `/api/pricing` 的 `enable_groups` 匹配模型。「跟随账户」使用账户当前分组，自动路由根据用户可选的 `auto` 分组和 `auto_groups` 的候选范围合并去重。没有分组映射时会提示无法确认。展开和搜索不会改变选中分组，也不会发起推理请求。
- 模型库默认按模型 ID 自然升序排列，表头吸附在顶部导航下方。侧栏支持按分组名或说明搜索、多选，列出各组倍率和去重后的模型数。多选时列出所选分组的模型并集，按每个模型在所选分组中的最低倍率和站点汇率展示起价。「更多筛选」可限制模态、计费方式、上下文长度和价格。
- [模型详情](src/ModelDetail.tsx)按倍率升序列出分组说明、输入输出价、缓存价、阶梯价或按次单价。分组说明和端点来自同一次 `GET /api/pricing` 返回的 `usable_group` 和 `supported_endpoint`。点击分组名称查看该组模型，点击「对话」带入对应分组。接入区提供 cURL、Python 和 Node.js 示例。
- [费用对比](src/ModelEstimate.tsx)默认按单次输入 2,000、输出 1,000 Token 和 1,000 次请求估算。点击图表中的分组可以查看费用构成、单次费用和与最低价的差额。估算在浏览器内完成，按未缓存用量计算，不会发送付费请求。长度阶梯按单次输入量切换，其他已识别的命名档位可手动选择。无法准确换算的规则仅展示已知单价或原始表达式。实际扣费以 New API 返回的用户日志为准。
- 进入有分组的模型详情时，门户通过同源反代请求一次 [New API 分组统计](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/perf_metrics.go#L61-L95) `GET /api/perf-metrics?model=…&hours=24`。近 24 小时的成功率、平均首字耗时、平均响应耗时和平均 TPS 仅供参考，不能判断当前是否在线。部分分组缺少数据时显示「—」，接口不可用或所有可见分组都没有样本时隐藏性能列。页面不会轮询或发送模型测试请求。
- 使用日志默认查询浏览器本地时区的当天。普通用户只能查看自己的通用日志、用量统计和任务日志，分别读取 `/api/log/self`、`/api/log/self/stat`、`/api/task/self`。用量为选定时段内的消费，RPM 与 TPM 统计最近 60 秒。
- 通用日志和任务日志均无自动轮询。编辑日期、类型、状态或搜索字段后，点击「筛选」或在搜索框按回车才应用。标题旁的刷新按钮保留当前页码和已生效的条件，通用日志同时更新用量、RPM 和 TPM。
- 日志默认每页 10 条，可切换为 20、50 或 100 条。切换每页行数会保留已应用的筛选条件并回到第一页。通用日志和任务日志在本次页面访问中共用这个设置。翻页和刷新期间保留分页栏，逐行显示骨架，末页按已知剩余条数占位。
- [管理员和超级管理员](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/common/constants.go#L187-L196)进入使用日志页时默认查看「全部用户」，可切换为「仅自己」。全站通用日志和统计支持按用户名精确筛选。日志列表和统计使用 [New API 的只读路由](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/router/api-router.go#L316-L375) `GET /api/log/`、`GET /api/log/stat`、`GET /api/task`，请保留各路径的尾斜杠写法。推广联盟始终读取个人数据。
- 在通用日志和任务日志中，管理员点击用户名才会根据日志的 `user_id` 请求 `GET /api/user/{id}`。查看本人使用 `GET /api/user/self`。[New API 校验账户权限](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/user.go#L383-L410)，普通管理员只能查询比自己级别低的其他用户。普通用户、隐私模式及无法确定归属的日志均不提供用户信息入口。手动部署请同步更新 [Nginx 白名单](deploy/portal-api-map.inc)，只新增单个用户的只读查询。
- 通用日志按双行显示用户与令牌、模型与分组、响应方式与 TPS、输入与输出词元、缓存读取与创建、首字与总耗时。「列」菜单可单独隐藏任一字段。缺失值及未使用的缓存显示「—」，缓存不会重复计入输入。流式请求的首字耗时读取 `other.frt`（毫秒），总耗时读取 `use_time`（秒）。仅流式请求显示 TPS，计算方式为输出词元数除以总耗时并四舍五入。
- 在「全部类型」中，充值、管理、系统、错误、退款和登录记录直接显示操作摘要。单独筛选这些类型会切换到操作列表。摘要取自 New API 返回的日志正文或可识别的结构化消息，金额按记录显示。隐私模式隐藏操作正文和相关金额。独立审计表中的操作不会由本页额外查询。
- 点击通用日志可查看请求、Token 和计费明细。详情只使用列表已返回的字段，不额外发送请求。动态计费按日志中的历史价格快照展示可识别的档位，缺失时不会用当前模型价格补算。列表的隐私开关也适用于详情。
- 成功任务点击「查看成品」才会通过门户请求 [New API 成品清单](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/task.go#L75-L125) `GET /api/task/{task_id}/artifacts`。当前会话的查看范围由后端判定。隐私模式、尚未成功或 `result_discarded` 为真的任务不会请求清单。服务器未保留的文件无法从任务日志恢复。
- 图片、视频、音频和文件使用 [New API 返回的签名地址](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/service/task_artifact_access.go#L87-L127)直接访问。确保任务文件公开地址（未设置时使用服务器地址）指向实际提供 `/v1/tasks/…/content` 的 HTTPS 站点，如 `https://api.ridns.com`。签名链接可直接访问文件，请勿公开分享或记录完整查询参数。若文件站点限制跨域下载，可以打开原文件另存。
- [在线对话](src/Playground.tsx)使用控制台登录会话。分组来自 `GET /api/user/self/groups`，按组调用 `GET /api/user/models?group=…`，仅展示该接口返回的模型 ID。模型库用于补充提供商等信息。发送时将分组、模型和消息提交到 `POST /pg/chat/completions`，无需填写或创建 API 密钥。
- 点击输入框底部的「参数」可设置系统提示词、温度、最大输出 Token、Top P、频率惩罚、存在惩罚、随机种子和流式输出。默认开启流式输出，其他未填写的参数不会发送。模型和上游渠道可能限制部分选项。
- 附件可选取、拖放或粘贴。每条消息最多 8 个附件，原文件合计上限 20 MiB。UTF-8 文本与代码按正文发送，图片、MP3、WAV、PDF 和 Office 文档随消息发送。文件格式支持取决于模型和渠道，Office 文件不兼容时可转成 PDF。每次发送会重新提交本轮对话历史中的附件，过大时可新建对话。
- 前端仅在当前控制台的内存中保留对话记录，支持搜索、切换和删除。刷新、退出或离开控制台后清空。已发送的消息和附件会交给 New API 和上游模型处理。
- [使用日志](src/ConsoleLogs.tsx)复用模型库的 `GET /api/pricing`，按模型 ID 读取模型及供应商图标。图标只使用本地资源，缺少匹配时按名称识别或显示通用图标。隐藏敏感信息时同步隐藏用户首字和对应配色。
- [账单](src/Wallet.tsx)支持兑换码、按金额充值和固定充值产品。钱包顶部并排展示可用余额和可用赠金。在线充值下方默认展示本人的[近 30 天充值记录](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/model/topup.go#L292-L323)，区分充值额度与订单金额。切换到「赠金领取记录」可查看每笔赠金的面额、剩余额度、有效期和状态。两个标签页各自保留分页位置。[订阅](src/WalletSubscriptions.tsx)展示当前用量、有效期和可购买的套餐，订阅记录来自 `/api/subscription/self` 的 `all_subscriptions`，旧版接口只返回有效订阅时显示现有数据。各记录表均支持手动刷新和每页 10、20、50 或 100 行。支付方式、最低金额、折扣、订阅额度与限购次数来自 [New API 用户接口](src/wallet-api.ts)。站点提供 HTTPS 外部充值链接时，钱包标题旁会显示入口。
- 金额充值先获取报价。没有返回支付币种时，页面会提示在收银台核对。用户主动确认后才创建订单。支付渠道使用 HTTPS 跳转或签名表单，支付通知由原 New API 处理，回跳地址取决于后端配置。返回门户后可分别在钱包和订阅页刷新数据。
- [推广联盟](src/ConsoleInvites.tsx)优先读取个人资料中的邀请码，缺失时通过 `GET /api/user/aff` 获取。邀请链接使用当前门户的 `/register?aff=...`，注册时自动提交 `aff_code`。选择转入金额并确认后，门户调用 `POST /api/user/aff_transfer` 并刷新账户信息。演示模式下，只有同一浏览器、同一站点中的本地账号会累计示例奖励。
- 推广统计使用 New API 的注册邀请奖励字段。已转入金额按累计奖励减去推广余额计算。用户接口没有提供受邀人名单和充值返佣比例。“佣金历史”首次打开时从 `GET /api/log/self` 读取本人的系统日志，筛选近 30 天内最近 100 条中的邀请人奖励。站点允许的查询范围更短时，以站点限制为准。历史显示范围不影响累计收益。
- [推广徽章](src/ReferralBadge.tsx)在浏览器生成 SVG 或 PNG，可下载或复制 HTML、Markdown、BBCode 和图片 Data URL。若发布平台禁止内嵌 Data URL，可下载图片并自行托管。分享前请在正式门户生成链接，避免使用本机演示地址。
- 更新已部署的门户时，请同步更新 [Nginx 白名单](deploy/portal-api-map.inc)，放行钱包、订阅、邀请、全站日志只读查询、[全站用量与性能汇总](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/router/api-router.go#L344-L349)（`GET /api/data/` 和 `GET /api/data/perf-metrics/summary`）、任务成品清单、`GET /api/perf-metrics` 和 `GET /api/perf-metrics/summary`。保留对日志导出、清理以及其他管理接口的限制。
- 门户按 [New API v1.0.0-rc.52 的 Stripe 实现](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/topup_stripe.go)适配。在 `TOKENS` 模式下，Stripe 报价和订单数量可能使用不同单位，门户会阻止该模式的 Stripe 按金额充值。CNY 模式不受影响。
- 门户场景来自 [Lumen](https://github.com/MiddleSugar7000/lumen-saas-landing-page-template)，使用其 MIT 许可的 Three.js 动效，经改造支持路由卸载和减少动态效果。模型库参考 [UnoRouter](https://github.com/unorouter/unorouter) 的交互和布局独立实现。提供商图标来自 [Lobe Icons](https://github.com/lobehub/lobe-icons)。

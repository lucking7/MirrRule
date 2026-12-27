# 规则源迁移与验证

来源配置更新至 2026-10-08，保留现有订阅文件名并补充独立分类。下方按日期保留的验收记录描述当时的样本和发布边界，不代表当前条数、生产版本或客户端实测。

## 微信订阅与覆盖检查

微信只发布 `wechat`（blackmatrix7 `WeChat`）。它含 blackmatrix7 的 `USER-AGENT` 规则，微信内置浏览器访问的网站也会命中；也含腾讯的 `IP-ASN,132203`，能接住微信直接连 IP 的连接。`wechat_no_ua`（NobyDa，排除 UA）于 2026-11-15 退休：上游自 2023-06 未更新，331 条中 233 条是写成 `DOMAIN-KEYWORD` 的 IP 前缀，实际使用中微信连接落到 `FINAL` 兜底。旧地址由退休登记返回 404，替代为 `<平台目录>/wechat`。MetaCubeX 没有微信分类，`tencent` 分类范围过宽，不作替代。

每次完整规则构建生成 `Internal/rule-coverage.json`，检查示例顺序中较早订阅对后续精确域名和后缀条件的覆盖。相同策略冗余、不同策略重叠和应用条件警告分别记录，不将重叠本身视为构建失败。关键词、通配符、IP、逻辑规则等未证明的关系，以及缺失订阅，均在报告中标明。该报告不能代替客户端匹配验证；实际策略和启用模块的优先级须提供展开后的配置单独检查。执行方法见 README。

## 平台转换与产物目录

`PUBLIC_DIR` 控制规则、GEOIP、网页与 status manifest 的统一输出目录；`.BUILD_FINISHED` 保留在仓库根目录作为 workflow 成功标记。中国 ASN 仅发布 Surge、Clash、Loon；旧 `sing-box/china_asn.json` 已在退休登记中记为 retired，替代为 `sing-box/china_ip.json` 与 `sing-box/china_ip_ipv6.json`，两者的 IP 覆盖不等同于 ASN 匹配。sing-box 发布前必须存在有效匹配条件，不能用空 JSON 表示已完成转换。

Surge 保留 domain ruleset 的 extended-matching 语义；PROCESS-PATH 按平台矩阵转换为 PROCESS-NAME。Clash 对逻辑规则递归适配子条件；存在无法支持的子条件时拒绝整条逻辑规则，避免移除子条件后扩大匹配范围。本地插件 fallback 区分请求与响应 jq 操作，不得把请求操作改为响应操作或只输出 MITM。

## 分版订阅

四个平台都发布 `non_ip`、`ip` 分版；Clash、Loon 和 sing-box 另有根目录合并版。Surge 的两个分版使用 `List/{non_ip,ip}/<id>.conf`（`RULE-SET`），已有 `.list` 地址继续提供相同内容。通常按条件分类，含目标 IP 的完整 logical 规则和目标 IP 规则（即使带 `no-resolve`）归入 `ip`，域名、URL、进程、源地址等归入 `non_ip`。在 Surge 中，先加载域名规则，再加载可能触发解析的 IP 规则。`reject` 按来源指定分版，详见下文。

Loon 3.0.3 起优先匹配域名规则，未命中时才解析域名并匹配 IP 规则。使用同一策略时，订阅合并版即可。需要为域名和 IP 指定不同策略时，再使用分版。[Loon 规则优先级](https://nsloon.app/docs/Rule/)

`domainset` 额外提供 `non_ip` 中可独立表示的精确域名与后缀。Surge 的 `List/domainset/<id>.conf` 使用裸域名和点前缀，Clash 的 `Clash/domainset/<id>.txt` 使用裸域名和 `+.` 后缀语法（`behavior: domain`、`format: text`），sing-box 的 `sing-box/domainset/<id>.json` 使用 JSON v2 的 `domain`、`domain_suffix`。Loon 使用原有 classical 订阅。加载完整 `non_ip` 后无需再订阅同名域名集。需要文件级 `extended-matching` 的 Surge 规则集跳过原生域名集。两份已冻结的地域测速订阅在 Surge 上仅发布已有的分版 `.list`，全球 `speedtest` 正常生成新格式。各平台引用示例见 [README](README.md#subscription-variants)。
sing-box 转换时会丢弃 Surge 的 `no-resolve`。`reject` 通过 `sourceVariants` 按上游文件分版，因此 `sing-box/non_ip/reject.json` 中仍可能包含 `ip_cidr`。按 DNS 查询名过滤时，应选取需要的域名字段，依赖关键词或正则的规则还需保留 `domain_keyword` 或 `domain_regex`。在 sing-box 1.14 及以上版本中，若要按应答中的 IP 地址过滤，先执行 `evaluate`，再用设置了 `match_response: true` 的规则检查应答。[sing-box DNS 迁移说明](https://sing-box.sagernet.org/migration/#migrate-address-filter-fields-to-response-matching)

含 `extended-matching` 的规则集在 Surge 上例外：同时含域名子条件与目标 IP 条件的 logical 规则留在 Surge `non_ip`，以保留文件级标志，审计以 `reroutedFromIp` 记录条数，其他平台仍归入 `ip`。转换损失记录在审计的 `outputs[].losses`：sing-box 不能表达 `no-resolve`，Surge 以外的平台忽略 `extended-matching`，Clash 丢弃 TCP、UDP 以外的 `PROTOCOL` 值。

上游来源目录名（如 Sukka 的 `domainset/apple_cdn`、`non_ip/microsoft_cdn`）只说明来源，不决定本项目分版：分类按处理后的条件语义进行。例如 Apple CDN 的纯后缀条件与 Microsoft CDN 的 URL-REGEX 都在 `non_ip`，两者都没有 `ip` 分版。为空或平台全部不支持的分版不发布文件，状态（`absent-empty`／`absent-unsupported`）、格式、有效条数、字节数与 SHA-256 记录在 `Internal/rule-output-audit.json`；上游条件增删相对上一份已验收发布记录在 `Internal/source-delta.json`，首次构建标为 baseline-unavailable，基线中存在但本次不再构建的规则集标为 `removed`。下文各表的输出 basename 同时是分版文件名。

## 退休与替代

退休和废弃订阅统一登记在 [artifact-lifecycle.ts](Build/lib/artifact-lifecycle.ts)，发布为 `Internal/artifact-lifecycle.json`，包含原因、依据与替代。缓存恢复、历史产物下载、网页索引、发布候选和回滚都使用同一登记，retired 文件不会被重新发布；replacement 只是迁移说明，不做跨格式重定向。当前 retired：Surge 根目录 `List/<id>.list`、腾讯视频去广告插件模块（上游停止维护，无替代）；`container`、`discord`、`scholar` 四平台规则（已从规则源移除，无替代）；`sing-box/china_asn.json`（替代见上文）；旧 `Loon/domainset/` 目录。Surge 的旧 `List/domainset/*.list` 继续返回 404，现行的三个原生域名集格式见上文。

## Reject 订阅边界

基础 `reject` 仅合并 Sukka 的 `domainset/reject`、`non_ip/reject` 与 `ip/reject`，覆盖域名、通配规则和恶意 IP。IP 规则按上游逐条保留 `no-resolve`，不再统一添加，因此多数 IP 规则会匹配域名解析后的地址。2026-10-13 起，`reject` 的分版改为按上游文件发布（`sourceVariants`），不再按规则类型从合并结果分类；2026-10-17 起上游 `domainset/reject` 与 `non_ip/reject` 合并为 `non_ip/reject`，其中带 `no-resolve` 的 IP 规则与 `ip/reject` 可以绑定不同策略。Surge 按上游写法使用：`non_ip/reject` 绑定 REJECT 并放在其他域名规则之前，`ip/reject` 绑定 REJECT-DROP 并放在所有域名规则之后。`non_ip/my_reject` 移至独立可选订阅 `my_reject`，不再进入基础集合。其个人选择包含金融、视频、推送、软件验证、进程与端口拦截，启用前应核对使用需求。Surge 按上游说明绑定 REJECT-DROP；其他平台仅输出支持的类型，不保证连接处理方式等价。`ads`、`reject_extra`、fmz、drop/no-drop 与 URL 正则订阅保持独立。

## 服务规则

配置在 [rule-sources.ts](Build/lib/rule-sources.ts)。MetaCubeX 使用 `meta/geo/geosite/<分类>.list`（及 `meta/geo/geoip/<分类>.list`）；blackmatrix7 使用 `master/rule/Surge/<分类>/<分类>.list`。同一 ruleset 的多个来源合并后去重，不是互相替代的 fallback。任一来源下载失败时，该 ruleset 整体沿用上次已验收发布的来源快照（内容不变，审计中 `selection` 为 `baseline-snapshot`，构建记录有警告），其他 ruleset 照常更新；代价是上游长期失效时这个 ruleset 会悄悄变旧，构建记录中的警告是信号。没有可用快照时构建失败。

2026-10-18 起，有 MetaCubeX 分类的服务只用 MetaCubeX，只有 WeChat 仍用 blackmatrix7。对比当时上游：blackmatrix7 独有的多是第三方条目，例如 Netflix 的 `us-west-2.amazonaws.com`、`onetrust.com`、`cookielaw.org`，Disney 的 braze、conviva、optimizely 等统计与 CDN 域名，YouTube 的 `gvt1.com`、`gvt2.com`，Prime Video 的 `llnwd.net`（Limelight 共用 CDN）与 `media-amazon.com`，BiliBili 的 `smtcdns.net` 与阿里云 HTTPDNS `203.107.1.0/24`，TikTok 的 `snssdk.com`（字节国内 App 共用）。代价是失去 blackmatrix7 的 PROCESS-NAME、USER-AGENT 与多数 IP 规则，以及 Meta 没有收录的服务域名：Netflix 的 1119 条 IP 段中有 1106 条不在 Meta geoip 内，另有 `netflix.com.au`、`netflixstudios.com` 等 9 个域名未被 Meta 覆盖；当时的 Prime Video 比对列出了 `aiv-delivery.net` 和 `pv-cdn.net`，当前覆盖见下表；BiliBili 缺 `ourdvsss.com`、`ksyungslb.com` 上的 PCDN 主机；TikTok 缺 CapCut 与 `byteoversea.com`、`isnssdk.com`、`ipstatp.com` 等海外域名。这些服务的部分流量不再命中服务规则，需要时由用户自己补充。

| 输出 basename | Meta geosite       | blackmatrix7 分类 | 说明                                                          |
| ------------- | ------------------ | ----------------- | ------------------------------------------------------------- |
| netflix       | netflix            | 无                | 另含 Meta `meta/geo/geoip/netflix.list`                       |
| disney        | disney             | 无                |                                                               |
| spotify       | spotify            | 无                |                                                               |
| youtube       | youtube            | 无                |                                                               |
| google        | google             | 无                | IP 取 Google 公布的 `goog.json` 减去 Google Cloud 客户网段 `cloud.json`，发布为 `ip/google`；不用 MetaCubeX geoip/google，它含 Google Cloud 客户网段 |
| amazon        | amazon             | 无                | 含 AWS、Prime Video 等域名；使用专属策略时先加载更具体的服务规则 |
| github        | github             | 无                |                                                               |
| primevideo    | primevideo         | 无                | 含 `pv-cdn.net`；截至 2026-11-23 仍缺 `aiv-delivery.net`              |
| bilibili      | bilibili、biliintl | 无                | `biliintl` 为国际版（bilibili.tv、bstar CDN）；不含 PCDN 主机 |
| tiktok        | tiktok             | 无                | 不含 CapCut、byteoversea 等海外域名                           |
| wechat        | 无                 | WeChat            | Meta 没有专用 WeChat 分类，不引入更宽的 Tencent               |

Google 的 IP 来源：MetaCubeX `geoip/google` 在 2026-11-23 约有 2781 万个 IPv4 地址，其中约 70% 属于 Google Cloud 客户网段，`cloud.json` 的网段全部在内。把它并入 Google 订阅会让托管在 Google Cloud 上的第三方网站按 Google 分流；sing-box 不能表达 `no-resolve`，Clash 在 TUN 模式下也按目标 IP 匹配。因此按 [Google 的说明](https://support.google.com/a/answer/10026322) 用 `goog.json` 减去 `cloud.json`：同日结果为 297 个 IPv4 网段（约 485 万个地址）和 98 个 IPv6 网段，与 `cloud.json` 无交集，并包含 blackmatrix7 Google 规则中的全部 5 个 IP 网段。两份 JSON 由 [primary-ip-sources.ts](Build/lib/primary-ip-sources.ts) 下载并校验结构，任一份无效时该来源失败，规则集沿用已验收快照。网段相减在文档校验通过后按地址族分别调用 `fast-cidr-tools` 的 `exclude` 完成，`cloud.json` 也会列入来源健康检查清单（source inventory）。

2026-11-23 按精确域名与后缀匹配核对，[Meta Amazon](https://github.com/MetaCubeX/meta-rules-dat/blob/meta/geo/geosite/amazon.list) 覆盖 Meta 的 `aws` 和 `primevideo` 两个域名集。[blackmatrix7 Amazon](https://github.com/blackmatrix7/ios_rule_script/blob/master/rule/Surge/Amazon/Amazon.list) 比它多匹配 7 条域名后缀，其中 `aiv-delivery.net` 可作为 Prime Video 的定向补充候选，`llnwd.net` 是共享 CDN；其 15 条 IP 均落在 AWS 公布的网段。Meta 完整 GeoIP 目录提供的是共享 CDN 分类 `cloudfront`，没有 `amazon`、`aws` 或 `primevideo`。Amazon 订阅继续按域名路由；需要按 AWS 网络或某项云服务分流时，可根据 [AWS 官方 IP 地址数据](https://docs.aws.amazon.com/vpc/latest/userguide/aws-ip-ranges.html) 的服务与区域单独选择网段。

AI 保留 Sukka、dler 来源（2026-11-10 起不再合并已停止维护的 ConnersHua/RuleGo；去掉的 17 条中包括 `www.bing.com`、`apps.mzstatic.com`、`gateway.icloud.com`、`api.statsig.com` 等非 AI 专用的宽泛条目，以及让整个规则集带上 `extended-matching` 的 4 行），并使用 Meta `category-ai-!cn.list` 文本输入，补充 Sukka `List/ip/ai.conf`。2026-10-18 起不再合并 blackmatrix7 `OpenAI`（它曾替换 Kelee AI）：其中的 OpenAI 域名都已在 `category-ai-!cn` 中，独有的只是 `stripe.com`、`auth0.com`、`sentry.io` 等多个网站共用的第三方服务、Vultr 的整个 ASN（AS20473）和 2 个 DigitalOcean IP。PrimeVideo 不使用整个 Amazon 分类。上述分类与 Kelee 的覆盖范围不完全相同，尤其 WeChat 的 keyword 与 IPv6、不同来源的分类粒度可能影响客户端分流，迁移者应实测自己的应用。

2026-12-11 聚合 `ai` 按 [Amp 官方客户端网络要求](https://ampcode.com/security#client-security) 补充 `ampcode.com` 和 `onamp.dev` 两个后缀，覆盖认证、更新、WebSocket、Tunnel 与 portals；共享的 `storage.googleapis.com` 等依赖不绑定 AI 策略。未找到可靠的 Amp 专用公开 GitHub non-IP/IP 规则。[官方 egress IP](https://ampcode.com/docs/egress-ips) 是 Amp 服务器访问用户服务的源地址，不是客户端连接 Amp 的目标地址。当日 DoH 实测的 Amp 入站地址分布于 GCP 共享网段，WorkOS 认证还使用 Cloudflare；官方未发布专属入站 CIDR，因此不把手写 `/32` 或云厂商父段加入 `ip` 分版。

Surge 与 Loon 保留 `.list`，Clash 输出 classical `.txt`，sing-box 输出 `.json`。转换先处理 `DOMAIN`、`DOMAIN-SUFFIX` 等标准规则，再把裸域名、`+.`、`full:`、`domain:`、`keyword:` 与裸 IPv4/IPv6 CIDR 转成内部规则。数字开头的合法域名（如 `2mdn.net`）不再误删；CIDR 必须通过现有 IP validator。纯数字、无前缀 IP、超出范围的 CIDR 会被丢弃。服务规则移除上游 policy，IP 类添加 `no-resolve`。平台不支持的规则按既有 writer 行为丢弃，不能认为四个平台语义完全相同。

不读取二进制 `.mrs`、`.srs`。当前配置使用文本来源。sing-box JSON 输入接受 version 1/2 的 `domain`、`domain_suffix`、`domain_keyword` 和 `ip_cidr` 字符串或数组，以及 `type: "default"`、`invert: false`。遇到端口、logical、`invert: true`、正则等未支持字段时拒绝整个来源，不能通过丢弃字段扩大匹配范围。空 `rules` 数组受 `allowEmpty` 控制，空规则对象始终拒绝。

2026-11-19 起改为直接从一手自动源抓取 Anthropic IP CIDR（替换第三方 Meta `AS399358.list` 镜像，不手写静态 CIDR）：[Anthropic 官方 IP 文档 Markdown](https://platform.claude.com/docs/en/api/ip-addresses.md)（仅解析 `Inbound IP addresses` 段，排除 Outbound 与 Phased out）和 [RIPEstat 全球 BGP 实时宣告前缀](https://stat.ripe.net/data/announced-prefixes/data.json?resource=AS399358)（仅保留 `query_endtime` 时刻仍活跃的前缀）。两类来源抓取结果均通过 RIR RDAP（优先 `rdap.arin.net`，404 时回退 `rdap.org`）交叉校验：从 `autnum/399358` 动态读取注册人身份，再核对每个候选 CIDR 的归属主体与注册父段包含关系，拦截误抓的第三方云 IP 或过宽掩码；失败时由构建基线快照回退兜底。本次自动获取结果为 `153.61.224.0/22`（BYOIP 经 GCP `AS396982` 宣告的官方入站段）、`160.79.104.0/23`、`2607:6bc0::/48`、`2607:6bc0:11::/48`，同时在支持 ASN 的平台保留 `IP-ASN,399358`，在 sing-box 补充 Anthropic IP 匹配。新增 CIDR 位于 `ip` 分版，保持来源未带 `no-resolve` 的选择。这些网段不等同于 Anthropic 使用的全部 CDN。

对照 [Claude 分流参考页](https://ip.net.coffee/claude/site.html)、[MetaCubeX meta 分支](https://github.com/MetaCubeX/meta-rules-dat/tree/meta)和 [Claude Code 官方网络要求](https://code.claude.com/docs/en/network-config)，本轮不额外引入兼容域名、共享遥测端点或拦截策略。参考页的兼容域名与遥测屏蔽由用户本机模块按需配置。Meta `category-ai-!cn.list` 已包含本次 `anthropic.list` 的全部 21 条，不重复添加该来源；上游已有的 Sentry、Intercom 等条目保持不变。官方网络要求是连接依赖清单，不代表其中所有通用依赖都应绑定 AI 出口；不添加全局遥测关键词或 `category-ntp`。

Surge 通过 `non_ip` 和 `ip` 订阅，其他三个平台另有合并版。规则覆盖比较不代表客户端的实际出口、账号风控或地区解锁已经验证。

### OpenAI 与 Anthropic 独立订阅

`openai` 使用 [MetaCubeX OpenAI classical](https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/classical/openai.list) 的整份规则，并补充官方网络文档中的两个精确主机 `cdn.openaimerge.com` 和 `o207216.ingest.sentry.io`。上游列出的 `host.livekit.cloud`、`turn.livekit.cloud` 后缀和 `browser-intake-datadoghq.com` 也会匹配 OpenAI 策略，其他应用访问这些共享服务时同样适用。[OpenAI 网络要求](https://help.openai.com/en/articles/9247338-network-recommendations-for-chatgpt-errors-on-web-and-apps)

Meta 用域名正则匹配 ChatGPT 在 Azure Web PubSub 的动态主机。Mihomo 和 sing-box 保留该正则。Surge 使用等价的域名通配符匹配有效 DNS 主机名，按数字尾缀的长度展开，避免匹配其他 Azure 主机。Loon 为兼容现有订阅客户端省略此条件，输出审计记录一次 `DOMAIN-REGEX` 损失。若上游更改表达式或新增正则，当前转换器会将未核验的表达式记入审计，需重新核对各平台输出。`domainset` 只含精确域名和后缀，Surge 需要加载 `non_ip` 才能匹配这些动态主机。

`anthropic` 使用 MetaCubeX 的 Anthropic 域名分类，排除共用的 Datadog 接收端。聚合 `ai` 继续使用原有来源。[Claude Code 网络要求](https://code.claude.com/docs/en/network-config)

`ip/openai` 直接读取 [ChatGPT Voice 地址 JSON](https://openai.com/chatgpt-voice.json)，保留 IPv4 和 IPv6 前缀，并给 Surge 的每条 CIDR 加上 `no-resolve`。这份地址清单用于语音服务器，API、网页和认证流量按域名匹配。`ip/anthropic` 复用上述入站文档、RIPEstat 和 RDAP 校验，CIDR 与 ASN 允许为尚未解析的主机名触发 DNS。sing-box 发布 CIDR，平台无法表达的 ASN 与 DNS 标志记入审计。

Surge 对直接连接的 IP 可立即匹配；对域名，按顺序遇到首个需要目标 IP 的规则时才可能触发 DNS。`no-resolve` 让当前规则跳过尚未解析的域名，已有解析结果仍可参与匹配。订阅行上的 `no-resolve` 作用于其中的所有规则。在现有 `ai` 聚合中，Voice CIDR 与 Anthropic 网络规则的 DNS 行为不同，应保留各条规则自己的标志。[Surge IP 规则](https://manual.nssurge.com/rules/ip.html) · [RULE-SET 参数](https://manual.nssurge.com/rules/ruleset.html)

## CDN、Download 与 Speedtest

| 用途                                         | 采用来源                                           | 选择依据与限制                                                                                 |
| -------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `download_cn`                                | Repcz/Tool `X/Surge/Rules/DownloadCDN_CN.list`     | 与本次取得的 Kelee 中国下载 CDN 去注释、去空白后集合相同，17 条；Repcz 下载失败时改用 Meta `category-game-platforms-download@cn`（覆盖其中 16 条，另含 8 个游戏下载节点） |
| `download_global`                            | Repcz/Tool `X/Surge/Rules/DownloadCDN_Global.list` | 与本次取得的 Kelee 国际下载 CDN 集合相同，178 条唯一规则；含 2 条 AND，sing-box 按既有行为丢弃 |
| `cdn`                                        | Sukka domainset + non_ip + ip CDN                  | 已有聚合源，继续使用；IP 规则按上游不带 `no-resolve`；Repcz 通用 CDN 与其高度重叠，暂不叠加    |
| `download`                                   | Sukka domainset + non_ip + ip Download             | 补齐 IP 部分；此分类不限于游戏或单个测速服务                                                   |
| `speedtest`                                  | [Sukka 全球测速域名成品](https://ruleset.skk.moe/List/domainset/speedtest.conf) | 随上游更新，按现有流程转换为四个平台的订阅格式 |
| `speedtest_china`、`speedtest_international` | 已验收的 Kelee 地域规则快照 | 2026-11-19 停止刷新，Surge 分版继续提供冻结内容，其他平台另有冻结合并版 |

Sukka 的[构建脚本](https://github.com/SukkaW/Surge/blob/master/Build/build-speedtest-domainset.ts)从 Ookla `servers.json` 的 `host` 和 `url` 提取主机名，并合入 LibreSpeed 后端、手工维护的测速域名和上一版输出。MirrRule 直接订阅生成的 `speedtest.conf`，沿用既有域名规范化与平台转换，无需另行下载节点 JSON 或按国家拆分。

两个地域订阅固定在 [NRRule 已验收提交](https://github.com/lucking7/NRRule/commit/085c496b9f31e44d834a1106d67fbe104a65bf01)（receipt `7905690629`）。构建从 `Build/assets/frozen-rules/` 读取并校验两份归档，保留原规则和文本规则头部的 `Last Updated` 日期，来源审计记为 `frozen-snapshot`。Kelee URL 仅用于注明原始来源。国内版 11 条，发布 `non_ip`；国际版 18,499 条，发布 `non_ip` 和 `ip`。两者的 Surge 分版都使用 `.list`，其他三个平台另有合并版。生命周期登记为 `deprecated`，需要持续更新的全球测速规则可订阅 `speedtest`。

调查过 blackmatrix7 Download、Speedtest，Meta `category-cdn-cn`、`category-cdn-!cn`、游戏下载与 Speedtest，以及 Moli-X 镜像。blackmatrix7 Download 包含进程名等应用规则，不等价于下载 CDN；Meta 游戏下载不覆盖全部软件与对象存储；全球 Speedtest 集合不能直接替换中国/国际两个文件。Moli-X 下载 CDN 样本与 Repcz 相同，本次选用许可证与来源更明确的 Repcz。UsbEAm 备份是 hosts 编辑器 XML，没有当作 Surge ruleset 导入。

本次实际下载为 HTTP 200 的其他候选（样本条数只表示覆盖规模，不是质量排序）：

| 候选         | 已验证路径                                                          | 样本与处理决定                                                                   |
| ------------ | ------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| blackmatrix7 | `rule/Surge/Speedtest/Speedtest.list`                               | 9 条通用规则；包含 UA，不能等价替换两个地域列表                                  |
| Meta `meta`  | `geo/geosite/category-speedtest.list`、`category-speedtest@cn.list` | 76、17 条；原始文本可经现有转换，classical 版本含不支持的 DOMAIN-REGEX，暂不导入 |
| Meta `meta`  | `geo/geosite/category-cdn-!cn.list`、`category-cdn-cn.list`         | 195、93 条，小型地域分类，不能与完整下载 CDN 等同                                |
| Sukka        | `List/domainset/speedtest.conf`                                     | 3408 条全球 endpoint；本项目已有使用                                             |
| Repcz        | `Surge/Rules/CDN.list`                                              | 4756 条，与 Sukka 高度重叠，暂不另加                                             |

SukkaW/Surge 的源码生成 domainset、non_ip、ip 等类别，发布到 ruleset.skk.moe。本项目已使用其 CDN、Download、Reject、AI、Apple、Streaming、Domestic、Telegram、LAN 等产物，继续复用这些生成结果。本次补齐 AI 与 Download 的 IP 文件，没有复制 Sukka 的整套构建器。源码和产物提交分别核对为 `4ce04be3cc548c672e3350afd47ded7089ccb7ab`、`21060773c1f3c88fbf2da211aff1a5b74236917a`。

## Sukka 补充分类

沿用现有 `specialRules` 下载、去重、格式转换与发布流程，不复制 Sukka 构建器。2026-10-02 将六个地域规则纳入总 `stream`，将钓鱼规则纳入 `reject_extra`；2026-10-13 起钓鱼规则不再纳入，只在独立订阅 `reject_phishing` 发布。2026-10-07 补充 Apple 分开订阅、Microsoft CDN 和可选 URL 拦截，并移除空来源。独立订阅供客户端选择专用策略，来源基址是 `https://ruleset.skk.moe/List/`：

| 输出 basename        | 上游路径（省略 `.conf`）            | 输出平台 | 用途与限制                                                                 |
| -------------------- | ----------------------------------- | -------- | -------------------------------------------------------------------------- |
| `apple_cdn` | `domainset/apple_cdn` | 四平台 | Apple 下载 CDN；同时保留在 `apple` 中 |
| `apple_cn` | `non_ip/apple_cn` | 四平台 | 中国可用的 Apple 服务；同时保留在 `apple` 中 |
| `apple_services` | `non_ip/apple_services` | 四平台 | Apple 服务规则，含域名、进程和一个 IP 规则；同时保留在 `apple` 中 |
| `apple_services_ip` | `ip/apple_services` | 四平台 | Apple 服务 IP 段；同时保留在 `apple` 中 |
| `icloud_private_relay` | `domainset/icloud_private_relay` | 四平台 | iCloud Private Relay；同时保留在 `apple` 中 |
| `microsoft_cdn` | `non_ip/microsoft_cdn` | 四平台 | Microsoft 下载 CDN；同时保留在 `microsoft` 中 |
| `reject_url_regex` | `non_ip/reject-url-regex` | 仅 Surge | 可选 URL 拦截；HTTPS 匹配需要 MITM，不纳入基础拦截集合 |
| `apple_intelligence` | `non_ip/apple_intelligence`         | 四平台   | Apple Intelligence / Apple Relay 单独出口；与现有 Apple 或 AI 集合可能重叠 |
| `game_download`      | `domainset/game-download`           | 四平台   | Steam、Epic、暴雪、Xbox、PlayStation 等游戏下载 CDN，不含中国 CDN          |
| `stream_us`          | `non_ip/stream_us` | 四平台   | 北美流媒体域名和应用规则                                                        |
| `stream_hk`          | `non_ip/stream_hk` | 四平台   | 香港流媒体域名和应用规则                                                        |
| `stream_jp`          | `non_ip/stream_jp` | 四平台   | 日本流媒体域名和应用规则                                                        |
| `stream_tw`          | `non_ip/stream_tw` | 四平台   | 台湾流媒体域名和应用规则                                                        |
| `stream_kr`          | `non_ip/stream_kr` | 四平台   | 韩国流媒体域名和应用规则                                                        |
| `stream_eu`          | `non_ip/stream_eu` | 四平台   | 欧洲流媒体域名和应用规则                                                        |
| `reject_phishing`    | `domainset/reject_phishing`         | 四平台   | 独立钓鱼网站拦截，客户端按需启用并绑定 REJECT；不纳入扩展集合 reject_extra |
| `domestic_cdn`       | `non_ip/domestic_cdn`               | 四平台   | 境外回国场景，可在回国代理规则之前绑定 DIRECT；其内容也在 domestic 中      |
| `gitlab`             | `non_ip/gitlab`                     | 四平台   | 单独指定 GitLab 出口；可能与 global 重叠                                   |
| `sogouinput`         | `non_ip/sogouinput`                 | 四平台   | 输入法隐私拦截，通常绑定 REJECT，可能影响账号同步、词库更新和反馈          |
| `cloudmounter`       | `non_ip/cloudmounter`               | 仅 Surge | CloudMounter/RaiDrive 云盘分流，保留完整 AND 条件                          |

2026-10-07 核对时，六个 `ip/stream_<region>.conf` 都只含注释与归属水印，没有实际 CIDR，现已从地域订阅和总 `stream` 移除。地域 non_ip 仍在维护，保留全部六个地域订阅。总 `ip/stream.conf` 有有效 IP 内容，继续接入；上游将来增加有效地域 IP 时应重新审核后接入。

地域集合及总 `stream` 不再启用 `allowEmpty`。所有现役来源都须下载成功且清理后非空；下载、正文或空内容校验失败会停止该集合发布并保留旧产物。共享清理继续识别 Sukka 归属水印并保留合法数字开头域名。

Surge 订阅从对应的分版目录读取。支持其他平台的规则集另有合并版，路径为 `Clash/<basename>.txt`、`Loon/<basename>.list`、`sing-box/<basename>.json`。各客户端格式见[分版订阅](#分版订阅)。新增集合清理上游策略字段，IP 规则按上游逐条保留 `no-resolve`，不再统一添加。这里的“接入”是生成可订阅产物，不会自动修改客户端配置或启用拦截；来源更新后的公开路径须以对应生产部署为准。

`apple` 继续合并 CDN、中国服务、服务规则、服务 IP 和 iCloud Private Relay 五个来源，另提供对应的五个独立文件。`apple_intelligence` 单独保留，不加入 `apple`，需要专用出口时放在通用 Apple/AI 集合之前。其他 Apple 独立策略与 `microsoft_cdn` 也应放在各自聚合规则之前，IP 订阅放在域名规则之后。Microsoft CDN 样本含 URL-REGEX，Clash 与 sing-box 按现有矩阵丢弃该类型；Apple 服务的进程规则也不保证四平台等价。

`reject_url_regex` 只生成 Surge 文件，客户端绑定 REJECT。HTTPS 匹配需要配置 MITM，可使用现有镜像的 [Sukka MITM hostname module](https://nrrule.pages.dev/Mirror/Sukka/sgmodule/sukka_mitm_hostnames.sgmodule)。本轮保留正则量词、字符类、分组和转义中的逗号，避免清理策略时截断表达式；其他平台未启用此可选订阅。

`telegram` 合并 `non_ip/telegram.conf`、`ip/teleproto.conf` 和 `ip/telegram_asn.conf`。上游生成器已将 Telegram IP 输出更名为 Teleproto，旧 `ip/telegram.conf` 未继续更新，因此替换来源而不新增重复订阅。保留当前 CIDR 的 `no-resolve` 和 ASN 处理行为，sing-box 按既有支持矩阵省略 ASN。

客户端按先匹配先执行安排订阅顺序：`game_download` 放在 `download` 前，地域 `stream_*` 放在总 `stream` 前，`apple_intelligence` 放在覆盖这些域名的 Apple/AI 规则前，`domestic_cdn` 放在 `domestic` 前。本次样本中 game-download 的 52 条都在 download 中，地域分类也与总 stream 大量重叠；若通用规则先匹配，独立策略不会生效。GitLab 样本仅有 `gitlab.com` 的 DOMAIN-SUFFIX，不能据此保证所有 GitLab 托管站点与 registry 都被覆盖。

CloudMounter 的规则包含 AND、`PROCESS-NAME,*CloudMounter`、`SRC-IP` 和嵌套 `DOMAIN-WILDCARD` 条件。sing-box 当前不输出 AND，Loon/Clash 的顶层类型支持也不能证明嵌套条件等价。因此这份订阅只发布 Surge 格式，不生成空文件或扩大成无条件云盘域名。其他新增订阅中平台不支持的类型仍按现有矩阵计数丢弃，验收记录应列明具体情况，不能宣称四个平台语义完全一致。

### 同类规则的聚合归属

总 `stream` 合并总 non_ip/ip 与六个地域的 non_ip，共 8 个来源，统一去重，IP 规则按上游逐条保留 `no-resolve`（当前上游全部带）。聚合直接复用独立地域订阅的 `sourceFiles`，避免两边换源不同步。2026-10-02 核对的样本中，地域并集比总 non_ip 多 7 条规则（Hulu Japan 三条后缀域名、LiTV 四条精确域名），补入后只订阅总列表也可覆盖这些规则。来源会滚动变化，此差集不是固定产物条数承诺。

`reject_extra` 只包含 Sukka 原扩展集合 `domainset/reject_extra`，绑定 REJECT。2026-10-02 至 2026-10-13 期间它还合并了 `reject_phishing`；现在钓鱼域名只在独立订阅 `reject_phishing` 发布，与上游默认不启用钓鱼拦截的用法一致。需要钓鱼拦截的客户端应另外订阅 `reject_phishing`，否则升级后这部分覆盖会消失。基础 `reject` 不引入钓鱼或搜狗来源。

其余分类按用途与策略核对，不仅凭域名重复决定归并：game_download 的 52 条已在 download 中；domestic_cdn 的 19 条均被 domestic 完全相同行或父域后缀规则覆盖；Apple Intelligence 的 5 条已在 ai 中；GitLab 已在 global 中。因此不重复添加这些来源，保留独立出口订阅。sogouinput 可能拦截账号、词库与输入法进程，不自动纳入基础或扩展拦截；CloudMounter 保留带条件的 Surge 专用订阅，不并成通用无条件域名。

`non_ip/global_plus.conf`、`non_ip/apple_cdn.conf` 和 `domainset/reject_sukka.conf` 已废弃或为空，不重复接入；前两者分别合并进 `non_ip/global.conf` 和 `domainset/apple_cdn.conf`。`ip/stream_biliintl.conf` 同样没有有效规则，不接入。私有偏好的 `my_*` 与未列入清单的模块继续排除。本轮核对 Sukka 源码提交 `6373d9aca136bf6b8f4ad091baebf50a8f088d4a`、发布仓提交 `0d96d2c5328d20bbbed3c6f7071511f50015ba60`；配置跟随上游 URL 更新，没有锁定这些提交。

### 2026-10-07 本地验证

在隔离 worktree `/tmp/MirrRule-sukka-update-20261007`，使用 Node `26.4.0`、pnpm `10.15.0` 和 frozen lockfile 安装依赖。`pnpm run validate`、`pnpm test`、`pnpm run knip`、`pnpm run build` 均退出 0；256/256 tests 通过，lint 0 errors、151 条既有 warnings。构建处理 19 个普通集合与 46 个特殊集合，无处理错误。

产物为 Surge 65、Clash/Loon/sing-box 各 63 文件，共 254 个规则文件；status 为 65 个集合，全部 sing-box JSON 可解析，完成标记存在。Apple 五个新独立文件的 Surge 条数分别为 159、9、25、10、6，Microsoft CDN 为 53，URL 拦截为 176，Telegram 为 33；这些是本次生成样本。URL 拦截中两条含四个 `\d{1,3}` 的表达式完整保留，其他三个平台没有该文件，全部规则文件无 Sukka 归属水印。上述生成检查没有运行客户端分流或 HTTPS 解密。

实网健康检查为 111/111 ok，0 dead、0 unknown。使用远端当前 132 条持久状态的本地副本执行真实 updater，得到 111 条现役状态，移除 23 个旧 ID、新建 2 个 ID，现役告警为 0。此验证没有写远端状态分支或操作 Issue；正式清理在合并后的下次完整定时检查执行。报告与构建日志保存在 `/tmp/mirrrule-sukka-*-20261007.*`。

## 可选的 GitHub 插件

[插件清单](Build/integration/plugin-converter/github-plugins.ts)仅选取现有订阅没有覆盖的功能，独立订阅见 [README](README.md#optional-ad-filters)。手动来源检查会探测这十个入口，不代表客户端功能验证。

All-in-One Pro 默认开启 `x`、`dianping`、`maoyan`。`x` 使用本轮转换的 X AdBlock，保留 MIT 许可。后两项使用[仓库内的独立规则](Build/lib/module-merger/configs/builtins/)，不合并杏九的原版模块。大众点评只拦截开屏与推广请求；猫眼只匹配自身域名，由 Surge 直接加载[固定版本的上游脚本](https://github.com/xingjiu29/Maoyan/blob/0756e8154f3f995fa463d4e2420a5e4981610da2/Maoyan.js)，不改写共用的 `mapi.dianping.com` 请求。两项均不包含原版的全局网络拦截和完整界面精简功能。

- [devchristian1337](https://loon-plugins.vercel.app/) 的 X 网页版和 Tinder 只改写特定接口，走现有转换、镜像和发布流程。两个转换器都把开关写成查询字符串，镜像时只对 X 脚本转成上游所需的对象。模块和脚本均附上游 MIT 许可。未选重复的音视频插件、付费解锁和含跨应用拦截规则的 Badoo。
- [XinG9](https://xingjiu29.github.io/XinG9/) 的八个原生 Surge 模块只链接上游。未找到再分发授权，作者也有[传播限制](https://t.me/XinG9102)，不要放入转换、镜像或合并配置。肯德基上游提示影响大神卡，1688 会影响淘宝域名，暂不收录。

## TutuBetterRules 的方法与本项目接入

[TutuBetterRules](https://github.com/bunizao/TutuBetterRules) 主要从 GitHub 同步 [Mirrored](https://github.com/bunizao/Mirrored) 的成品。Mirrored 直连时使用 `Surge Mac/2985` 等 UA，命中 `proxy_hosts` 后再走配置的 Worker；目录由 cloudscraper 经 Worker 获取。它当前也经常拿到 403 并跳过插件转换、保留旧文件，不能作为 Kelee 可用的证明。

kelee.one 的 Cloudflare WAF 只放行以 `Surge Mac/` 开头的 UA（大小写不敏感，前导空格可忽略）。2026-11-19 在同一出口 IP 对照：`Surge Mac/8380` 对 `.lsr`、`.lpx`、`.jq` 返回 200；`MirrRule/1.0`、Chrome 131、`Surge/3070 CFNetwork/...` 返回 403。真实 Chrome headless 与 curl_cffi 的 Chrome TLS 指纹同样 403，因此不是 TLS 或 IP 封锁。`hub.kelee.one` 不受这条 UA 规则限制。早期实验只比较 requests、Node 和 iOS Surge UA，没有试 `Surge Mac/`，把 403 归因为网络层并不准确。Worker 配合 cloudscraper 仍可作为边缘 502 或限流时的兜底。

插件转换器使用 `Surge Mac/8380 (MirrRule/1.0; +https://github.com/lucking7/MirrRule)`，保留应用标识的同时满足 Kelee 的 UA 规则；优先直连官方目录 `https://hub.kelee.one/list.json`。每次目录尝试的途径、响应状态、正文校验结果和取得目录的 SHA-256 记在转换报告的 `catalog` 中。目录不可用时报告为 `status: catalog-unavailable`，没有 `results`，退出码 3 仍触发既有基线保留流程。

手动任务 `verify-kelee` 检查 `hub.kelee.one` 的插件目录、`/plugins/Block_HTTPDNS.lpx` 和 `/jq/Amap/updatable.jq`。转换器核对本轮目录的 SHA-256，再验证必需模块、依赖脚本与合并结果。任务只记录验证信息，不上传正文或部署。

Script-Hub 在转换时读取 `jq_file` 和 `mock_file` 的内容。CI 暂存插件时将 `hub.kelee.one` 的 `/jq/`、`/js/` 和旧站 `kelee.one` 的 `/Resource/JQLang/`、`/Resource/JavaScript/` 依赖交给同一网关。普通 `script()` 网址保留原样，供转换后的脚本镜像步骤使用。

插件转换与手动插件验证使用 [browser-rule-gateway.py](Build/browser-rule-gateway.py)。它只接受 Kelee HTTPS `.lsr`、`.plugin`、`.lpx`、`.js`、`.jq` 及固定目录 `https://hub.kelee.one/list.json`。它固定监听 `127.0.0.1`，要求 HTTP 200，限制 8 MiB，关闭 redirect 并设置超时。HEAD 健康探针在上游使用 GET 并校验正文；`/health` 仅表示本地服务已启动。

每个资源先直连上游（`route=direct`，普通 requests session 带 Kelee UA），失败后才经自有 Worker 重试（`route=configured_forwarder`，browser session），两次尝试各自写一行日志，取第一个通过正文校验的响应。目录同样直连并校验 JSON（包括 `loon://` 安装链接）；规则要求非空 UTF-8 规则正文且拒绝 HTML/JSON，插件要求名称和有效 section，脚本拒绝 HTML/challenge 正文。它不是通用代理。

Node 不直接下载 Kelee：2026-11-19 的 `verify-kelee` 中，同一 Runner 上 python requests 直连返回 200，而 undici 直连对 275 个插件全部返回 403（UA 相同）。差异原因未单独隔离（HTTP/2 与 TLS 指纹或 IP 信誉），因此 Node 侧继续设置 `PROXY_BASE` 指向本 gateway，由 python 完成下载。

使用 Python 3.11，并安装精确锁定的 [requirements](Build/browser-rule-requirements.txt)。需要复现插件转换的 CI 下载路径时，在仓库根目录运行：

```bash
python3 -m venv .venv-browser
.venv-browser/bin/python -m pip install -r Build/browser-rule-requirements.txt
PYTHONDONTWRITEBYTECODE=1 .venv-browser/bin/python Build/__tests__/browser-rule-gateway.test.py -v
# 此处必须替换为自己控制、兼容 ?url= 的 HTTPS Worker。
.venv-browser/bin/python Build/browser-rule-gateway.py --upstream-base https://YOUR-WORKER.workers.dev
```

在另一个终端运行：

```bash
# ?url= 必须保留；仅以 / 结尾的地址会被现有 Node proxy 拼成错误路径。
PROXY_BASE='http://127.0.0.1:13193?url=' pnpm run convert-plugins
```

完成后在 gateway 终端按 Ctrl-C。可用 `BROWSER_RULE_UPSTREAM_BASE` 配置上游，`BROWSER_RULE_GATEWAY_PORT` 或 `--port` 配置端口；更换端口时同步 Node 的 `PROXY_BASE`。Node.js 也是 cloudscraper 的 JavaScript interpreter，仍需 Node 26。不要把 localhost 基址作为 gateway 的上游，会被拒绝。CI 的插件转换和手动插件验证任务各自启动并清理 gateway。转换 job 用 Docker host network，让 Script-Hub 读取 runner 上仅供本轮已验证插件使用的 loopback 服务。

403/502 表示上游下载或正文验证失败，504 表示超时；`/health` 成功不能解除这个故障。检查 gateway 日志中的公开 source URL/status、Worker 可用性和新账号权限，不要仅改 UA。gateway 不提供无限重试，Node 保留原有候选、重试与缓存行为。外部防护或 Worker 失效仍可能阻塞插件和依赖脚本下载。

### 排查 Kelee 下载失败

按已有授权选择下载入口。仅限内部使用时，在隔离 runner 内校验正文并运行获准的转换，日志只记录请求元数据、校验结果和摘要，不上传正文及产物，也不发布。

1. 分别检查插件目录 `https://hub.kelee.one/list.json`、插件正文及其必需脚本。记录请求时间（UTC）、目标路径、直连或 gateway、HTTP 状态和对应格式的正文校验结果。目录通过 JSON 校验只证明目录可读。
2. 直连返回 Cloudflare 403 时，记录响应的 Ray ID，由上游管理员按时间、主机、路径和 Ray ID 查询命中的规则，确认现有请求如何放行，或提供 CI 专用入口和服务凭据。gateway 返回 502 时查同轮网关日志，区分上游非 200、请求异常和正文校验失败。
3. 验收刷新时，核对同一 run、同一次 attempt 中插件目录、插件与必需脚本的下载与正文校验记录，再对照转换报告中的必需模块状态、脚本和合并 dry-run 结果。核对规则审计的 `sources[].selection` 时，确认两份冻结地域测速保持 `frozen-snapshot`，`fallback` 注明实际来源，缓存和 `baseline-snapshot` 单独列为复用。目录下载阶段已退出时，从该步骤的日志定位。

此前转换运行 [36704699346](https://github.com/lucking7/MirrRule/actions/runs/36704699346) 的插件目录下载失败，新增转换数为 0；后续合并取旧产物可以成功，不能代表重新转换成功。当前实现参考 Mirrored 的下载后转换方法：先刷新并校验目录/插件，再用 loopback 暂存输入调用 Script-Hub，依赖脚本具备可用镜像后才原子发布。下载失败不能被旧缓存标成 fresh；CLI 的非零退出传递到 job，零产物不能用 marker 冒充成功，要求本轮转换时也不能由旧 NRRule 模块兜底。完整实网转换及合并的验证记录将在验收完成后补充，方法接入不等于已经通过。

## 下载的 GeoIP 库

`GeoIP/geoip2-cn.mmdb`、`GeoIP/chnroutes2.mmdb` 和 `GeoIP/ipinfo.mmdb` 由 [download-geoip.ts](Build/download-geoip.ts) 下载。新文件在原子替换前必须达到 64 KiB、能够解析 MMDB 元数据，并通过代表地址的树与记录解码检查；至少一个代表地址必须返回记录，不能仅凭元数据和全部为空的查询通过。抽样包含用于当前中国库和全球库的 `114.114.114.114`、`4.0.0.1`；新增覆盖其他范围的库时需重新选择抽样地址。校验失败计入下载失败并保留已有文件。这是抽样可读性检查，不遍历全部记录，也不证明地理信息正确。

## GeoIP 国家库

`GeoIP/country.mmdb` 供代理软件的 `GEOIP` 规则使用（Surge 的 `geoip-maxmind-url`、Mihomo、sing-box 等），只含 `country.iso_code`。生成方式见 [build-geoip-country.py](Build/build-geoip-country.py)：

- 全球国家代码取自 [daijro/geoip-all-in-one](https://github.com/daijro/geoip-all-in-one) 最新 Release。它由 IP2Location LITE、GeoLite2、DB-IP Lite、IPinfo、IPlocate 和各地区 IP 登记机构数据投票得出，每周重建；原文件是约 115 MiB 的城市库，超过 Pages 单文件 25 MiB 上限，构建时只保留国家代码，结果约 11 MiB。
- Sukka `ip/china_ip.conf`（chnroutes2）与 `ip/china_ip_ipv6.conf` 中的段一律标为 `CN`，局域网与保留地址标为 `PRIVATE`，两者覆盖投票结果。geoip-all-in-one 判为中国、但 chnroutes2 没有收录的段仍保留 `CN`，例如 AWS 中国区域的地址。
- 下载 Release API、压缩包和中国列表时，HTTP 408／429／5xx、连接重置、超时、URLError 和响应截断最多尝试 4 次，重试前分别等待 1、2、4 秒；404 等其他 HTTP 错误立即失败。
- 生成后校验：文件大小在 1 MiB 到 25 MiB 之间、至少 200 个国家代码、每个 china_ip 段的中点都是 `CN`，以及 `114.114.114.114`、`8.8.8.8` 等抽样地址。任一不满足则拒绝新库并进入回退流程。
- 下载、转换或校验等构建异常不会阻止其他规则更新。CI 仅在已验收基线 tree 恢复成功时传入 `--fallback-tree`；旧 `GeoIP/country.mmdb` 通过大小范围、maxminddb 打开和 `8.8.8.8` 国家代码查询检查后，原子复制到本次输出。没有可用旧库时不写入该文件，本次不发布它。两种情况都输出包含原始错误的 `::warning::` 并退出 0；命令行参数错误仍非零退出。Go 转换器安装失败也只警告并让脚本进入回退，Python 单元测试失败仍阻止 job。

代价是 GeoIP 数据库可能在构建持续成功的情况下悄然陈旧；GitHub Actions run annotations 中的 warning 是回退信号，需要据此排查上游或转换器故障。

2026-10-25 用 AWS 与 Google Cloud 公开的 11454 个已知区域 IP 段对比各库的国家判断：geoip-all-in-one 98.4%，本库 98.4%，IPinfo（xream 2026-08-03 版）96.6%，GeoLite2 91.5%，DB-IP Lite 90.0%，ip2（IP2Location LITE，xream 2026-08-03 版）87.8%。这只覆盖云服务商地址段，家庭宽带与移动网络的准确度可能不同。原有 `ip2.mmdb`、`ipinfo.mmdb`、`geoip2-cn.mmdb`、`chnroutes2.mmdb` 不变。

## 来源、许可证与回滚

核对的 upstream snapshot：blackmatrix7 `c9b2158695596a1ba866adcf74def8d5ab348e25`；Meta `dff97e403383374dbfe39792d3dfdcf6717e385e`；Repcz `a209e056f977bb49f11cab7c13b5393fdbbba053`。配置仍跟随对应分支更新，以上提交只标识调查样本，不是生产锁定。

[blackmatrix7](https://github.com/blackmatrix7/ios_rule_script) 声明 GPL-2.0，[MetaCubeX](https://github.com/MetaCubeX/meta-rules-dat) 声明 GPL-3.0，[SukkaW/Surge](https://github.com/SukkaW/Surge) 主要使用 AGPL-3.0，其 `List/ip/china_ip.conf` 单独采用 CC BY-SA 2.0，[Repcz/Tool](https://github.com/Repcz/Tool/tree/X) 声明 MIT。`GeoIP/country.mmdb` 衍生自 geoip-all-in-one（GPL-3.0），其中含 IP2Location LITE（CC BY-SA 4.0，This site or product includes IP2Location LITE data available from https://lite.ip2location.com）、GeoLite2（This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com）与 DB-IP Lite（IP Geolocation by DB-IP，CC BY 4.0）数据。保留本项目及上游归属、许可证，分发时核对各分类的来源说明。

撤销这次源码提交可以恢复旧来源配置，但不会解除 Kelee 的下载阻塞。生产回滚应恢复经审核的旧产物快照，不要依赖从受阻来源重新构建。功能分支手动执行 `task=build` 只产生验收 artifact；本次不发布 Pages 或 NRRule。

## 本次验收

代码验收提交：`2cf8d79b6cf654e02b9d80e52d121ed0f3646445`，功能分支 `work/replace-blocked-rule-sources-20261001`。本地使用 macOS、Node `26.8.1`、pnpm `10.15.0`。在 `/Users/luck/.codex/workspaces/mirrrule-rule-migration-twmdssg8/clean-acceptance.Apt5QaO4/repo` 创建独立克隆，没有继承 `node_modules`、`.cache`、`public`，仍共享本机 pnpm store，不能称为全新操作系统或离线安装。

```bash
git clone --no-local --no-hardlinks --branch work/replace-blocked-rule-sources-20261001 /Users/luck/.codex/workspaces/mirrrule-rule-migration-twmdssg8/repo /Users/luck/.codex/workspaces/mirrrule-rule-migration-twmdssg8/clean-acceptance.Apt5QaO4/repo
cd /Users/luck/.codex/workspaces/mirrrule-rule-migration-twmdssg8/clean-acceptance.Apt5QaO4/repo
mise exec node@26 -- pnpm install --frozen-lockfile
mise exec node@26 -- pnpm run validate
mise exec node@26 -- pnpm test
mise exec node@26 -- pnpm run build
```

以上命令全部退出 0；144/144 Node tests 通过。19 个普通 ruleset 与 26 个特殊 ruleset 处理无错误，四个平台各生成 45 文件，另有 4 个 GeoIP 文件、`status.json`（45 ruleset）、索引页与 `.BUILD_FINISHED`。45 个 sing-box JSON 都成功解析。本地完整构建走直连，不能单凭此结果证明数据中心 gateway 可用。

独立 gateway 测试命令 `PYTHONDONTWRITEBYTECODE=1 mise exec node@26 -- /tmp/mirrrule-method-check.l5k77c0j/venv/bin/python Build/__tests__/browser-rule-gateway.test.py -v` 为 5/5 通过，包含真实 loopback HTTP、fake browser、无外网。另启动 gateway，通过自己的 Worker 实网 GET 两个测速文件，分别取得 551 与 613635 bytes、HTTP 200；China 的 HEAD 为 200、Content-Length 551。实网首次发现逗号后空格被正文检查误拒绝，修复后增加对应 GET/HEAD 与空 operand 回归覆盖，再重新验证成功。

GitHub runner 构建 [36763750302](https://github.com/lucking7/MirrRule/actions/runs/36763750302) 与手动健康检查 [36763787102](https://github.com/lucking7/MirrRule/actions/runs/36763787102) 均 conclusion=success。runner 安装锁定 Python 依赖，5/5 Python tests、144/144 Node tests、typecheck、lint（0 errors）与 Knip 通过。gateway 下载日志记录两个测速 source status=200；健康检查 97/97 ok，0 dead、0 unknown，两个测速经 HEAD 正文检查为 200。手动健康检查没有写状态分支或 Issue。

Build artifact 名为 `build-artifact-2cf8d79b6cf654e02b9d80e52d121ed0f3646445-6773`；ZIP 完整性检查通过；artifact 每个平台目录各有 47 个文件，其中 45 个属于本轮构建，`direct-fmz` 与 `reject-fmz` 两个文件由原产物仓保留。4 个 GeoIP、45 条 status ruleset 和全部 sing-box JSON 均再次核对，不能把 47 个文件都记为本轮新生成。插件转换、模块合并与两个部署 job 均 skipped，artifact 的模块和镜像目录由原产物仓补齐，不能声称本轮重新转换或同步过。原始 ZIP 与日志保存在上述 workspace 的 `acceptance/`；macOS 解压历史镜像中大小写近似名称可能发生冲突，核对规则时直接读取 ZIP，不把解压失败误判为规则生成失败。

三轮简化审查采纳质量建议 2 项（统一 workflow 测试 helper、修正请求路径注释），复用与效率没有修改；跳过 3 项建议（新增跨 workflow action、改写正文扫描、扩大修改 IP validator），保留现有边界。首次 runner lint 比本地多出 2 个测试 optional-chain warning，后续仅清理测试中已被断言收窄的 optional chain，没有改变构建行为。

最终代码复核提交 `392dc09abb37b80399ddbf41af91aa700d7ab439` 的 [构建 36764346571](https://github.com/lucking7/MirrRule/actions/runs/36764346571) 同样成功：144/144 Node tests、5/5 Python tests、typecheck、Knip、规则构建均通过；lint 0 errors，剩余 111 条为既有 warning。gateway 日志再次记录两个测速 source status=200。随后提交只补齐本文验收记录，不改运行代码。

未验证：生产 Pages/NRRule 发布、Surge/Loon/Clash/sing-box 客户端实际分流、应用登录与播放、模块新转换、新账号 Worker/Secrets/部署权限，以及 upstream origin 最新性。CI 使用原有 HTTP 缓存恢复策略，健康检查额外通过 gateway GET 正文验证；若需要证明每个上游都是新下载，应在独立 runner 禁用 HTTP 缓存另做验收。

## Sukka 补充分类验收

本轮配置与测试提交为 `4ebd3708f4274f5d78a91f32be048cb091a1f893`。本地沿用隔离 workspace，不重复声明全新安装；在 Node `26.8.1`、pnpm `10.15.0` 下执行 `pnpm run validate`、`pnpm test`、`pnpm run knip`、`pnpm run build`（均通过 mise Node 26）。全部退出 0，146/146 tests 通过，lint 0 errors、保留既有 111 warnings。新增两个测试覆盖输出身份、废弃来源排除、domainset/IPv4/IPv6 转换，以及 CloudMounter 复合条件不被扩大、不产生其他平台文件。

实际构建处理 19 个普通 ruleset 与 39 个特殊 ruleset，共 58 个独立订阅。输出 Surge 58 文件，Clash/Loon/sing-box 各 57 文件，另有 4 个 GeoIP 文件、status、索引与完成标记。新增 49 个规则文件全部非空，新增 12 个 sing-box JSON 均解析成功；CloudMounter 的 40 条 AND 完整保留。此处为本地生成目录数量，CI 如从原产物仓补齐其他旧文件，应另计，不能混作本轮新增。

新增集合的已知平台丢弃如下，未发现新增 malformed 或 unknown：

| 集合           | Clash 丢弃   | sing-box 丢弃                 | Loon 丢弃         |
| -------------- | ------------ | ----------------------------- | ----------------- |
| `stream_us`    | 9 USER-AGENT | 9 USER-AGENT + 1 PROCESS-NAME | 1 PROCESS-NAME    |
| `stream_hk`    | 2 USER-AGENT | 2 USER-AGENT + 5 PROCESS-NAME | 5 PROCESS-NAME    |
| `stream_jp`    | 2 USER-AGENT | 2 USER-AGENT                  | 无                |
| `stream_tw`    | 4 USER-AGENT | 4 USER-AGENT + 1 PROCESS-NAME | 1 PROCESS-NAME    |
| `stream_kr`    | 1 USER-AGENT | 1 USER-AGENT                  | 无                |
| `stream_eu`    | 2 USER-AGENT | 2 USER-AGENT                  | 无                |
| `sogouinput`   | 2 USER-AGENT | 2 USER-AGENT + 3 PROCESS-NAME | 3 PROCESS-NAME    |
| `domestic_cdn` | 无           | 无                            | 1 DOMAIN-WILDCARD |

其他新增集合在配置的目标平台未出现类型丢弃，CloudMounter 根本不请求其他三个 writer。以上证明生成与转换路径运行成功，不证明客户端已订阅、策略匹配、云盘挂载、游戏实际下载或地区解锁。新增规则来源继续滚动更新，条数和丢弃数应以各次构建日志为准。本轮核对的 Sukka 发布仓 HEAD 为 `ff57325d2494d72ba0a234184d4e3a988d9847b2`，来源配置没有锁定该 commit。

GitHub runner 的 [Build 36880826814](https://github.com/lucking7/MirrRule/actions/runs/36880826814) 与 [source-health 36880833202](https://github.com/lucking7/MirrRule/actions/runs/36880833202) 均 success，验收 head 与上述配置提交一致。runner 的 146/146 Node tests、5/5 Python gateway tests、lint/typecheck、Knip 和完整构建通过；健康检查 116/116 ok，0 dead、0 unknown。两个部署 job、插件转换与模块合并均 skipped。

下载并直接读取 `build-artifact-4ebd3708f4274f5d78a91f32be048cb091a1f893-6784` 的原始 ZIP，完整性检查通过；新增 49 文件全部存在且非空，12 个新增 sing-box JSON 成功解析，CloudMounter 40 条 AND 与仅 Surge 输出再次确认。CI 目录总计 Surge 60、其他平台各 59，分别包含 2 个从原产物仓保留的 fmz 文件，实际本轮配置的输出仍为 58/57/57/57。status 包含 58 个 ruleset。日志、ZIP、输出大小清单保存在隔离 workspace 的 `acceptance/sukka-additions/`。随后提交仅补录本文验收数据，不改运行代码。

最终审计发现上述成功构建仍混入 Sukka 新归属水印域名，已有测试只覆盖旧水印，因此不能把前述 success 当作水印清理通过。新增真实水印 fixture 后，过滤与产物测试均先失败；修正共享识别后，又在完整构建中发现六个仅含水印的地域 IP 来源清理后为空，导致构建失败。随后只对六个地域合并启用既有空来源选项，保持全部下载成功与合并结果非空的要求。回归覆盖旧水印、真实数字域名、相似域名边界、四平台产物无新水印、空 IP 仍输出域名，以及全部来源为空时报错并保留旧产物。

修正后再次执行 `mise exec node@26 -- pnpm run validate`、`mise exec node@26 -- pnpm test`、`mise exec node@26 -- pnpm run knip`、`mise exec node@26 -- pnpm run build`，均退出 0。148/148 tests 通过，lint 0 errors、既有 111 warnings。本地产物重新核对为 58/57/57/57 文件，全部规则文件不含该新水印，57 个 sing-box JSON 成功解析，新增 49 文件存在且非空，CloudMounter 恰有 40 条 AND、没有其他规则行，status 为 58 个集合，仓库根目录 `.BUILD_FINISHED` 存在。失败与修复日志分别保留在 `watermark-red.log`、`build-watermark.log` 与 `*-watermark-final.log`，输出核对清单为 `outputs-watermark.json`。

最终代码提交 `478078dccb996b6cf7465cc73059a8131f3d5b1e` 的 [Build 36882205589](https://github.com/lucking7/MirrRule/actions/runs/36882205589) 为 success：148/148 Node tests、5/5 Python gateway tests、lint/typecheck、Knip 和完整构建通过。普通集合 19 个、特殊集合 39 个，处理错误为 0。Cloudflare Pages 与 GitHub Repository 部署、插件转换、模块合并和差异预览均 skipped，未更新生产。

再次直接核对 `build-artifact-478078dccb996b6cf7465cc73059a8131f3d5b1e-6785` 原始 ZIP，完整性通过；全部规则文件不含新水印，新增 49 文件存在且非空，所有 sing-box JSON 可解析，CloudMounter 恰有 40 条 AND，其他三个平台没有 CloudMounter 文件，status 为 58 个集合。CI 目录仍为 60/59/59/59，各保留两个 fmz 文件。核对脚本为 `acceptance/sukka-additions/verify-watermark-artifact.py`，记录为 `outputs-watermark-ci.json`，ZIP 与 CI 日志同目录保留。source-health 继续引用本轮此前的 116/116 来源检查，过滤修正没有改动 URL，未重复健康检查。随后提交仅补齐验收记录。

## 2026-10-02 聚合归属验收

本轮只调整 `stream` 与 `reject_extra` 的聚合输入，保留 13 个独立订阅、基础 reject 和全部其他规则配置。新增 `sukka-aggregate.test.ts` 的两个测试先在旧配置下失败，再在新配置下通过；真实 loopback HTTP 覆盖六区输入、空 IP、水印清理、域名/IPv4/IPv6 去重、四平台输出、独立文件保留，以及任一来源返回 HTML 时停止发布并保留旧文件。

本地沿用隔离 workspace 和 HTTP 缓存，在 Node `26.8.1`、pnpm `10.15.0` 下执行 `mise exec node@26 -- pnpm run validate`、`mise exec node@26 -- pnpm test`、`mise exec node@26 -- pnpm run knip`、`mise exec node@26 -- pnpm run build`，均退出 0。150/150 tests 通过，lint 0 errors、111 既有 warnings。首次 lint 的两个测试写法错误已修复；简化审查采纳复用建议 1 项、质量建议 2 项，效率建议 1 项跳过，因为跨集合 Promise 缓存需要改动处理器的重试和缓存生命周期。审查中的定向测试尝试受 Node 25 SQLite ABI 阻塞，主验收统一使用 Node 26，通过定向及全量测试，不把审查失败记为测试通过。

实际本地输出仍为 Surge 58、Clash/Loon/sing-box 各 57 文件、58 个 status 集合。对所有规则文件构建前后的 SHA-256 比较，只有两类聚合文件在四个平台的 8 个文件变化，独立订阅、基础 reject 和其他规则文件内容未变。与上轮 ZIP 及本轮地域/钓鱼文件逐条比较，验证旧规则和新增来源均仍被完全相同行或父域后缀/CIDR 覆盖；sing-box 同时检查域名、keyword 与 IP 覆盖。

本轮 Surge stream 为 361 条，Clash 为 312 条，Loon 为 347 条，三个文本平台均增加相同 7 条域名规则。reject_extra 在三个文本平台均为 216987 条：相比旧 75471 条，新增 141523 条完全不同的规则，同时删除 7 条被更宽后缀规则覆盖的旧行，净增 141516 条，覆盖没有丢失。规则规模是本轮样本结果，平台类型丢弃仍按既有矩阵处理，不能视为客户端实测。

命令日志、失败样例与产物核对保存在 `acceptance/sukka-additions/aggregate-*.log`、`aggregate-before-hashes.json`、`aggregate-outputs-local.json`，复核脚本为 `verify-aggregate.py`。本轮没有新建来源 URL，不重复宣称当前 source-health 已重新验证，也不把本地缓存构建当作 origin 最新性证明。生产、客户端应用与新账号部署仍未验证。

最终代码提交 `650613c50f4e95f10adc7c147ff345ae361ce225` 的 [Build 36893345820](https://github.com/lucking7/MirrRule/actions/runs/36893345820) 为 success，150/150 Node tests、5/5 Python gateway tests、lint/typecheck、Knip 和完整规则构建均通过。19 个普通集合处理无错误，39 个特殊集合处理完成；两个部署、插件转换、模块合并与差异预览 job 均 skipped，未发布生产。

下载 `build-artifact-650613c50f4e95f10adc7c147ff345ae361ce225-6786` 原始 ZIP 并核对完整性，聚合条数与本地一致，四平台旧覆盖、地域覆盖及钓鱼覆盖检查均通过。58 个 status 集合、全部 sing-box JSON、49 个独立新增文件、水印清理与 CloudMounter 40 条 AND 均再次核对通过。CI 规则目录为 60/59/59/59，仍各有两个保留的 fmz 文件。本轮记录为 `aggregate-outputs-ci.json`、`aggregate-integrity-ci.json` 与 `aggregate-ci.log`，ZIP 为 `aggregate-build.zip`。随后提交只补录验收文档；若以后发布后需撤销本轮聚合，可 revert 本轮代码提交并恢复保存的旧产物快照，不必删除独立订阅。

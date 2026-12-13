# Keybox Switcher

给 Oh My Keymint（OMK）用的 keybox 切换器，Magisk / KernelSU / APatch 模块，带 KernelSU WebUI。

用来挑选、校验并热替换 OMK 正在使用的 `keybox.xml`：可以从公开密钥源在线获取，也可以自己上传，校验通过后一键替换，切换即时生效，不用重启。

## 功能

- 在线密钥源：内置多个公开 keybox 源，带解码链，自动筛掉已吊销或证书链不完整的条目
- 本地校验：纯前端解析 X.509，验证书链、判私钥是否匹配、看有效期、查 Google 吊销表
- 热切换：写完立即生效，keymint 侧由 inotify 监听，无需重启设备
- 目标路径可配：默认同步写入 OMK 的运行时 keybox，也可以只写模块目录
- 定时自动更新：可开启，按周期拉取并替换为当前最优条目
- 全部逻辑在设备本地完成，不上传任何密钥材料

## 安装

1. 下载 Release 里的 `keybox_switcher-v2.0.zip`
2. 在 Magisk / KernelSU / APatch 里刷入
3. 打开 WebUI（KernelSU 用户从模块卡片进入；Magisk 官方 App 不支持 WebUI，需要装 KSU WebUI Standalone）
4. 密钥页选一条，点「应用并替换」

## 说明

- OMK 模块目录下的 `keybox.xml` 只是模板，首次刷入时若目标已存在就不会覆盖；真正生效的是运行时那份，切换器写的就是运行时文件，所以不需要重刷 OMK
- 换 keybox 等于换身份，OMK 会回收旧身份下绑定的密钥，部分应用可能要重新登录
- 密钥库和配置存在 `/data/adb/keybox_switcher`，覆盖安装不会清空
- webroot 是安装时解压的静态文件，升级后要覆盖安装一次才会生效

## 更新检测

`module.prop` 里带 `updateJson` 字段，指向自建镜像 `https://key.江江.com/keybox/update.json`（GitHub 上这份 `update.json` 是同一套字段的备份，国内直连 GitHub 太慢才走镜像）：

- `update.json` 的 `versionCode` 大于设备上已装版本时，KernelSU / Magisk 的模块页会显示可更新
- 点更新后直接从镜像下载 zip，不经过 GitHub

发新版要改三处，漏一处就检测不到：

1. `module.prop` 里的 `version` 和 `versionCode`（`versionCode` 必须递增）
2. `update.json` 里的 `version` / `versionCode` / `zipUrl`（镜像和 GitHub 两份都要改）
3. 打新 tag 发 Release，把 zip 同时传到 Release 和镜像目录

镜像地址能换成任何能直接给 JSON 的地方，字段格式不变。

## 版本

- v2.0 — 当前版本
- v1.0 — 首版

## 许可

仅供个人设备使用。keybox 与证书材料的来源与合法性由使用者自行负责。

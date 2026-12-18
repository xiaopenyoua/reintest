# 测试目标项目数据集

用于 Reintest 平台功能测试、回归与排障的 Web 目标项目集合。当平台功能变化（探索、项目记忆、Planner 出用例、脚本生成、执行、失败分类/Healer 等）时，可以从本数据集按类别/登录/文档条件挑选项目做端到端验证。

- 机器可读数据：[web-projects.json](./web-projects.json)
- 更新日期：2026-12-18
- 覆盖概览：共 22 个项目；需登录 9 个，免登录 13 个；有文档 15 个，无文档 7 个；16 个业务类型。

## 使用方式

1. 从 `web-projects.json` 选一条，按字段创建 Reintest 项目（`name`、`url`，登录项目填写 `login.loginUrl` 与 `login.credentials[0].username`）。
2. 密码不要直接贴进对话或写入提示词；在平台中通过 `request_secret` 安全卡片录入（与现有流程一致）。
3. 无文档项目（`docs: []`）用于验证纯页面探索；有文档项目用于验证“文档 + 页面”双证据；带 `repo` 的项目可同时验证代码仓同步与代码阅读。
4. 共享 demo 站的数据可能被其他访客改变，回归时优先使用带隔离/重置能力的项目（如 Moodle Sandbox 每小时重置、Practice Toolshop 可本地部署）。

## 字段说明

| 字段 | 说明 |
|---|---|
| `id` | 稳定标识，脚本/用例可按 id 引用 |
| `name` / `category` | 名称与业务类型 |
| `access` | `internal`（本机/内网）或 `public`（互联网） |
| `url` | 项目入口 |
| `login.required` | 核心路径是否需要登录；`false` 表示免登录可浏览/操作 |
| `login.loginUrl` | 登录页地址；免登录为 `null` |
| `login.credentials` | `role` / `username` / `password` 列表 |
| `docs` | 公开文档链接；`[]` 表示无文档 |
| `repo` | 关联源码仓；`null` 表示无 |
| `tags` | 检索标签：`login`、`no-login`、`has-docs`、`no-docs`、`has-repo`、`signup-required` 等 |
| `testFocus` | 建议验证的业务路径 |
| `verification` | `user-provided` / `verified`（2026-12-18 实测）/ `documented`（官方文档或页面公示） |

## 项目清单

### 需登录

| ID | 项目 | 类型 | 入口 | 账号 / 密码 | 文档 / 源码仓 | 验证 |
|---|---|---|---|---|---|---|
| `bookstack` | BookStack | 知识库/Wiki | http://localhost:8080/ | `admin@admin.com` / `Def@u1tpwd` | [文档](https://www.bookstackapp.com/docs/) · 仓 `dtp-test/bookstack-source` | user-provided |
| `reinplan` | Reinplan | 项目管理 | http://172.30.2.108:35147/reinplan/ | `admin` / `Rdev2dev@tech` | 无 | user-provided |
| `saucedemo` | SauceDemo | 电商 | https://www.saucedemo.com/ | `standard_user` / `secret_sauce`（另含 locked_out/problem/performance_glitch/error/visual 用户，密码均为 `secret_sauce`） | 无 | documented |
| `practice-software-testing` | Practice Software Testing Toolshop | 电商 | https://practicesoftwaretesting.com/ | `admin@practicesoftwaretesting.com` / `welcome01`；`customer@practicesoftwaretesting.com` / `welcome01`；`customer2@...` / `welcome01`；`customer3@...` / `pass123` | [文档](https://docs.practicesoftwaretesting.com/) · [API 文档](https://api.practicesoftwaretesting.com/api/documentation) · [源码](https://github.com/testsmith-io/practice-software-testing) | documented |
| `orangehrm` | OrangeHRM Demo | 人事 HR | https://opensource-demo.orangehrmlive.com/ | `Admin` / `admin123` | [文档](https://help.orangehrm.com/) · [源码](https://github.com/orangehrm/orangehrm) | documented |
| `openemr` | OpenEMR Demo | 医疗 EHR | https://demo.openemr.io/a/openemr/ | `admin` / `pass`（另含 physician/physician、clinician/clinician、accountant/accountant、receptionist/receptionist） | [Wiki](https://www.open-emr.org/wiki/index.php/OpenEMR_Demo) · [源码](https://github.com/openemr/openemr) | verified |
| `moodle-sandbox` | Moodle Sandbox | 教育 LMS | https://sandbox.moodledemo.net/ | `admin` / `sandbox24`；`manager` / `sandbox24`；`teacher` / `sandbox24`；`student` / `sandbox24` | [文档](https://moodledev.io/docs) | verified |
| `the-internet` | The Internet | QA 练习场 | https://the-internet.herokuapp.com/ | `tomsmith` / `SuperSecretPassword!` | 无 | verified |
| `altoro-mutual` | Altoro Mutual Demo Bank | 银行 | http://demo.testfire.net/ | `jsmith` / `demo1234` | 无（HTTPS 证书过期，使用 HTTP） | verified |

### 免登录

| ID | 项目 | 类型 | 入口 | 文档 / 源码仓 | 验证 |
|---|---|---|---|---|---|
| `invoicing-react-demo` | Invoice Ninja React Demo | 发票/账单 | https://react.invoicing.co/demo | [文档](https://docs.invoicing.co/) | user-provided |
| `grafana-play` | Grafana Play | 可观测性/仪表盘 | https://play.grafana.org/ | [文档](https://grafana.com/docs/grafana/latest/) | verified |
| `blazedemo` | BlazeDemo | 旅行预订 | https://blazedemo.com/ | 无 | verified |
| `try-discourse` | Discourse Demo | 社区/论坛 | https://try.discourse.org/ | [文档](https://meta.discourse.org/) | verified |
| `openlibrary` | Open Library | 图书馆/目录 | https://openlibrary.org/ | [文档](https://openlibrary.org/developers) | verified |
| `automation-exercise` | Automation Exercise | 电商 | https://automationexercise.com/ | [测试用例](https://automationexercise.com/test_cases) · [API 文档](https://automationexercise.com/api_list) | verified |
| `demoblaze` | DemoBlaze | 电商 | https://www.demoblaze.com/ | 无 | verified |
| `prestashop-demo` | PrestaShop Demo | 电商/CMS | https://demo.prestashop.com/ | [文档](https://devdocs.prestashop-project.org/) | verified |
| `saleor-demo` | Saleor Demo Store | Headless 电商 | https://demo.saleor.io/ | [文档](https://docs.saleor.io/) | verified |
| `ghost-demo` | Ghost Demo | 博客/CMS | https://demo.ghost.io/ | [文档](https://ghost.org/docs/) | verified |
| `dolibarr-demo` | Dolibarr ERP/CRM Demo | ERP/CRM | https://demo.dolibarr.org/ | [Wiki](https://wiki.dolibarr.org/) | verified |
| `swagger-petstore` | Swagger Petstore | API 文档/调试 | https://petstore.swagger.io/ | [OpenAPI](https://petstore.swagger.io/v2/swagger.json) | verified |
| `globalsqa-banking` | GlobalSQA Banking Project | 银行 | https://www.globalsqa.com/angularJs-protractor/BankingProject/ | 无 | verified |

> `automation-exercise` 与 `demoblaze` 的核心浏览/购物车路径免登录，但下单或登录需要现场注册账号，数据集不包含预置账号。

## 选型建议（按测试目标）

| 测试目的 | 推荐项目 |
|---|---|
| 登录 + 表单 + 列表 CRUD | `bookstack`、`reinplan`、`orangehrm` |
| 多角色权限 / 异常登录 | `saucedemo`（锁定/问题用户）、`moodle-sandbox`、`openemr` |
| 有文档 + 有源码仓 | `practice-software-testing`、`orangehrm`、`openemr`、`bookstack` |
| 完全无文档的纯探索 | `blazedemo`、`the-internet`、`reinplan`、`globalsqa-banking` |
| 多步业务流程与断言 | `practice-software-testing`（结算）、`blazedemo`（订票）、`altoro-mutual`（转账）、`globalsqa-banking` |
| 仪表盘/数据密集页面 | `grafana-play`、`openlibrary` |
| 复杂前端组件与交互 | `the-internet`、`saucedemo`、`moodle-sandbox` |
| 文档阅读与 API 辅助验证 | `swagger-petstore`、`automation-exercise`、`practice-software-testing` |
| 内容/社区/CMS | `try-discourse`、`openlibrary`、`ghost-demo` |
| 业务后台/ERP-CRM | `dolibarr-demo`、`orangehrm`、`openemr` |
| 可重复回归（数据重置友好） | `moodle-sandbox`（每小时重置）、`practice-software-testing`（可本地 Docker 部署） |

## 维护约定

- 新增/替换项目时同步更新 `web-projects.json` 与本文件，并保留 `verification` 记录。
- 公网 demo 可能下线或改版；使用前先探测入口可达性与登录是否成功，失败时在 `notes` 记录并在排障前换用同类备用项目。
- 不要把真实生产凭据写进数据集；这里只保留公开演示账号或测试环境账号。

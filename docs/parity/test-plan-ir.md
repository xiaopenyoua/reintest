# 测试计划 YAML 与执行链路

Reintest 的计划 YAML 与竞品使用同一份**可编辑的计划 IR**，但格式对齐不是目的，目的是保证：

`写用例 → 应用用例 → 执行 → 记录过程 → 生成报告/代码` 使用同一份步骤语义。

## YAML 结构

```yaml
useCases:
  - useCase: Internationalization
    slug: internationalization
    testCases:
      - id: INTERNATIONALIZATION-001
        priority: Medium        # High / Medium / Low
        name: 切换语言后用浏览器后退回到原语言
        description: 在中文页切到英文后使用浏览器后退，页面应回到中文版。
        steps:
          - 打开产品页                        # 普通行 = 操作
          - assert: 页面为中文版，主标题为中文   # assert: = 断言
          - 点击页头语言切换中的 "EN"
          - assert: 页面为英文版
```

- `useCase` / `slug`：用例集。
- `testCases[].id`：稳定 caseKey，跨版本用于状态、报告与重跑。
- `priority`：High / Medium / Low（兼容 P0/P1/P2 与中文高/中/低）。
- `name`：测试名称。
- `description`：测试目标/验收标准。
- `steps`：有序步骤；普通字符串是操作，`assert:` 前缀是断言。

## 前后端映射

1. **Form ⇄ YAML**：`yamlToPlan` 把 YAML 解析为 `PlanGroup[]`；`planToYaml` 反向生成同一结构。两者共用 `steps` 顺序和 `assert:` 语义，切换视图不会丢字段。
2. **保存**：YAML 变更解析成计划 IR 后，调用 `POST /projects/:id/plan/edits`，写入计划版本中的 `test_cases` / `test_case_steps`。
3. **应用**：`plan/apply` 将选中计划版本固化为可执行用例；步骤仍保持 `action` / `assertion` 两型。
4. **执行**：`plan/apply` 按依赖链派发 `codegen.run` 生成或复用 Playwright Python 脚本，脚本就绪后派发 `execution.chain`；Runner 用 `run_script_case.py` 执行脚本并逐步写入 `result_steps`，页面访问写入 `execution_touches`，同时保存截图、HTML 快照和视频（无脚本的旧用例回退 `run_case.py`）。
5. **报告/代码**：报告按 caseKey 关联运行结果与 Error/Cause/Fix/证据；Code 页读取已保存的 `test_cases.generated_code`（按语义哈希复用），不再另建一套用例数据。

## 设计约束

- 不把 YAML 当作另一份独立数据：它只是计划 IR 的文本视图。
- 不按格式硬编码执行器：执行器只消费 `action` / `assertion` + 描述，因此 Form、YAML、Agent 生成的用例走同一条链路。
- caseKey、步骤顺序、优先级在导入/导出/应用之间保持稳定，否则运行记录、失败归因和历史无法正确关联。

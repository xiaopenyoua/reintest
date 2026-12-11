# Examples

## Good: unauthenticated baseline

```json
{
  "title": "未登录访问受保护页面被重定向",
  "priority": "High",
  "description": "目标：确认未登录用户无法直接访问受保护页面。前置：全新无 Cookie 的浏览器上下文。测试数据：无。",
  "steps": [
    { "type": "action", "description": "以全新无痕上下文访问 ${BASE_URL}/settings" },
    { "type": "assertion", "description": "最终 URL 包含 /login，页面 H1 为 Log In，且不显示 Settings 内容" }
  ]
}
```

Why it works: starts from an explicit state, uses the observed English label, and asserts URL + heading + absence of protected content.

## Good: authenticated create flow

```json
{
  "title": "创建书籍并出现在书籍列表",
  "priority": "Medium",
  "description": "目标：验证创建入口可用且新书可见。前置：使用已保存的测试账号登录。测试数据：标题 qa-${TIMESTAMP}-book。",
  "steps": [
    { "type": "action", "description": "访问 ${BASE_URL}/books" },
    { "type": "action", "description": "点击 Create New Book，在 Name 填入 qa-${TIMESTAMP}-book，点击 Save" },
    { "type": "assertion", "description": "页面显示新书标题，URL 进入 /books/ 详情页，Books 列表中出现该标题" }
  ]
}
```

Why it works: one logical submission may include several fields; test data is unique; the assertion checks the visible outcome rather than an internal id.

## Good: error handling

```json
{
  "title": "错误密码登录失败并保留邮箱",
  "priority": "High",
  "description": "目标：验证错误凭据被拒绝。前置：未登录。测试数据：${TEST_USERNAME} + 错误密码 Wrong-${TIMESTAMP}。",
  "steps": [
    { "type": "action", "description": "访问 ${BASE_URL}/login" },
    { "type": "action", "description": "在 Email 填入 ${TEST_USERNAME}，在 Password 填入 Wrong-${TIMESTAMP}，点击 Log In" },
    { "type": "assertion", "description": "URL 仍包含 /login，页面显示登录失败提示，Email 输入框仍保留 ${TEST_USERNAME}" }
  ]
}
```

## Bad patterns

- `"title": "登录测试"` — does not state the expected behavior.
- `"description": "测试登录功能"` — no goal, precondition, or data.
- `{ "type": "assertion", "description": "页面显示正常" }` — no concrete evidence.
- `{ "type": "action", "description": "等待页面加载完成" }` — not an observable user action; assert a visible state instead.
- `"点击登录"` when the observed button is `Log In` — translated label instead of page evidence.
- `"填入 admin@example.com / real-password"` — hard-coded credentials.
- A case that relies on the previous case having created a book — not independent.

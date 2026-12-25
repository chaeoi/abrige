# abrige

面向单一固定上游的 HTTP API 中转服务，适合 OpenAI、Claude 等兼容 HTTP API。

## 功能与使用

每个实例通过环境变量 `TARGET_ORIGIN` 绑定唯一上游（仅填协议与主机，如 `https://api.openai.com`，不得包含路径、查询参数或凭据）。部署后直接将客户端的 API Base URL 替换为当前服务域名，原有路径、查询参数、请求体及 `Authorization` 等业务请求头会原样转发至 `TARGET_ORIGIN`，响应体保持流式返回。

## 行为与安全边界

- 仅转发至固定的 `TARGET_ORIGIN`，请求中不包含目标 URL 参数，不会形成开放代理。
- 自动处理 `OPTIONS` 预检请求并按请求 `Origin` 返回 CORS 头；过滤 hop-by-hop 连接头，保留业务响应头与 `Set-Cookie`。
- 会删除传入的 `CF-*`、`X-Forwarded-*`、`Forwarded`、`True-Client-IP` 等客户端来源头，并将 `X-Real-IP` 设为 `0.0.0.0`；但对于非 Cloudflare 上游，平台出站时仍可能附加 `CF-Connecting-IP` 与 `CF-Worker`，不承诺对任意上游完全隐藏来源。
- 服务本身不改变上游认证策略，请保留上游认证或按需配合访问控制与限流规则使用。

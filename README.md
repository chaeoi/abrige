# Cloudflare Pages 固定目标中转

这是一个没有前端页面的 Cloudflare Pages Functions 中转服务。`public/` 仅是 Pages
要求的空静态输出目录，所有路径（包括 `/`）都由 Function 转发。每个 Pages 项目只绑定
一个 `TARGET_ORIGIN`，访问者只能请求该 origin 下的路径，因此不会形成开放代理。请求
方法、查询参数、请求体和大多数业务请求头会被透传，响应体保持流式返回，适合 OpenAI、
Claude 等兼容 HTTP API。

## 部署

1. 创建一个 Cloudflare Pages 项目，构建命令留空，输出目录填 `public`。
2. 每次发布前，写入这次唯一的目标网站（将项目名和目标替换为自己的值）：

   ```sh
   printf '%s' 'https://api.openai.com' | npx wrangler pages secret put TARGET_ORIGIN --project-name fixed-origin-relay
   ```

   `TARGET_ORIGIN` 必须只有协议和主机，不能包含路径、查询参数、用户名或密码。然后发布：

   ```sh
   npx wrangler pages deploy public --project-name fixed-origin-relay
   ```

   要中转另一个网站时，先更新 `TARGET_ORIGIN` 再发布；更适合的隔离方式是每个上游各用一个
   Pages 项目。不要把 API key 写入 `TARGET_ORIGIN`；key 应由调用方通过 `Authorization`
   等请求头传入。

也可以本地验证：

```sh
npx wrangler pages dev public --compatibility-date=2026-08-19
```

并在项目根目录创建未提交的 `.dev.vars`：

```text
TARGET_ORIGIN=https://api.openai.com
```

## 行为和安全边界

- 请求 URL 的 path 和 query 会拼接到固定的 `TARGET_ORIGIN`；请求中没有目标 URL 参数。
- 发往上游的 TCP 连接来自 Cloudflare 出口。代码会删除所有传入的 `CF-*`、
  `X-Forwarded-*`、`Forwarded`、`True-Client-IP` 等来源标识，并将可覆盖的
  `X-Real-IP` 设为 `0.0.0.0`。
- Cloudflare 平台仍有一个无法用 Pages Functions 代码规避的边界：跨 Cloudflare zone 的
  子请求会使用 Cloudflare 内部地址；但如果目标站点不在 Cloudflare 上，平台会在出站时
  强制添加含访问者 IP 的 `CF-Connecting-IP`。因此本项目会“尽量丢弃”来源 IP，但不能对
  任意上游承诺完全匿名。详见 [Cloudflare 官方请求头文档](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip-in-worker-subrequests)。
- 上游可识别这是 Cloudflare Worker 子请求：Cloudflare 会自动添加 `CF-Worker`，客户端
  也会收到 Cloudflare 网络响应头。这些是平台强制行为，Pages Functions 无法删除或伪装；
  因而本服务不会在应用层暴露自身信息，但不能承诺对上游“完全隐藏 Cloudflare”。
- `OPTIONS` 返回 CORS 预检响应；实际响应会保留上游状态码和流式 body，并按请求 Origin
  设置 CORS 头。
- 不转发 hop-by-hop 连接头；其余上游响应头（包括 `Set-Cookie`）会保留。
- 这是 HTTP(S) 反向代理，不会改变上游 API 的认证策略；请在 Cloudflare Access、WAF 或
  上游自身增加认证/限流，避免代理地址被滥用。

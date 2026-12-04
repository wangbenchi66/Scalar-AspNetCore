# Scalar-AspNetCore

根据 https://github.com/scalar/scalar/tree/main/integrations/dotnet/aspnetcore 进行的二次开发，增加代码片段响应增强、响应内容参数文档显示和全局自定义参数。

所有增强都通过 `EnableClientEnhancements()` 注册为 Scalar 浏览器插件，不修改 Scalar bundle、生成的 HTML 或其他集成。

## 新增配置项

`EnableClientEnhancements()` 默认不启用；调用后，以下四项默认都为 `true`。

```csharp
app.MapScalarApiReference(options => options
    .EnableClientEnhancements(enhancements =>
    {
        enhancements.ResponseDocumentation = true;
        enhancements.ResponseTypes = true;
        enhancements.RestoreLastRequest = true;
        enhancements.GlobalParameters = true;
    }));
```

| 参数 | 默认值 | 作用 |
| --- | --- | --- |
| `ResponseDocumentation` | `true` | 响应字段后显示注释 |
| `ResponseTypes` | `true` | 显示响应参数定义卡片 |
| `RestoreLastRequest` | `true` | 恢复上次请求参数 |
| `GlobalParameters` | `true` | 侧边栏全局参数编辑器 |

单独关闭某一项：

```csharp
app.MapScalarApiReference(options => options
    .EnableClientEnhancements(enhancements =>
    {
        enhancements.ResponseDocumentation = false;
        enhancements.GlobalParameters = false;
    }));
```

四项全部设为 `false` 时，不会注册增强插件。重复调用 `EnableClientEnhancements()` 会替换上一次的注册，不会重复添加。

## 改了什么

### 1. 响应字段描述

- 响应体 `Preview` 中，每个有文档的字段后面显示 `// 描述`。
- 描述绘制在 overlay 层，不可选中，复制响应体时不会包含。
- 描述过长时截断并显示 `…`，悬停可查看完整内容，不会撑宽代码区域。字段行右侧没有空间时不显示内联注释，悬停字段行可查看完整描述。
- `Preview` / `Raw` 前的 `字段描述` / `Descriptions` 复选框可切换显示，选择会保存在浏览器本地。
- 只处理文档内 `$ref`；远程引用保持未解析。

### 2. 响应参数定义

- 在请求代码片段下方增加响应参数定义卡片。
- 卡片默认折叠；`Code Snippet` 折叠时卡片隐藏。
- 标题按配置语言显示：`响应参数定义` / `Response parameter definitions`。
- 支持请求代码片段中的全部语言：TypeScript、JavaScript、C#、F#、C、Clojure、Dart、Go、Java、Julia、Kotlin、Objective-C、OCaml、PHP、PowerShell、Python、R、Ruby、Rust、Swift。
- 语言选择器与代码片段的客户端选择器一致：相同 22 个目标、42 个客户端，按目标分组、顺序一致，不提供搜索框。选择任意客户端即使用对应语言。
- JavaScript 使用 JSDoc `@typedef`；Shell / HTTP 没有类型系统，显示 JSON 示例。
- 复制按钮与代码片段一致，复制成功后显示 `Copied`。
- 响应标签栏提供 `参数定义` 复选框，可显示或隐藏该卡片；状态保存在浏览器本地。
- 开启 Scalar 开发者工具栏时，只保留 `配置`，自动隐藏 `分享`、`生成 SDK`、`部署` 三个按钮。
- 类型名按接口缩短：根类型使用 `operationId` 生成 `Get...Res`，嵌套 DTO 只保留业务名，移除程序集 `Version`、`Culture`、`PublicKeyToken` 和 `List` 包装。

### 3. 上次请求恢复

- 每个 operation 的请求参数保存在浏览器 `localStorage` 中，刷新页面后恢复。
- 遵循 Scalar 请求结构：method、baseUrl、proxyUrl、path、query、headers、body、cookies、security、cache。
- 没有自动过期时间。
- 只填充空字段，不覆盖 API 文档中的示例和默认值。
- 认证信息也会被缓存，公共浏览器环境需要谨慎使用。

### 4. 全局参数

- 侧边栏增加 `全局参数` / `Global parameters` 编辑器。
- 支持请求 Header 和 Query 参数，可逐行启用、编辑、删除。
- 参数保存在浏览器 `localStorage`，所有 API 文档共享。
- 参数会显示在请求的 `Headers` / `Query Parameters` 列表中，并在发送前注入请求。
- operation 自己定义的参数优先；全局参数只填充空字段。
- 关闭某行后不再显示，也不再发送。
- 全局参数只支持 Header / Query，不支持 Cookie。

## 依赖与限制

- Scalar API reference bundle 必须支持 `pluginUrls`。
- 严格的 CSP 需要允许加载增强脚本，例如把 API reference 的来源加入 `script-src`。
- 增强卡片和参数只在浏览器端生成，不会写入 OpenAPI 文档。
- 需要移除增强时，删除 `EnableClientEnhancements()` 调用即可。
- 更详细的行为说明见 [`docs/client-enhancements.md`](dotnet/aspnetcore/docs/client-enhancements.md)。

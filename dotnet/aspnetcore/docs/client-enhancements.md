# Client Enhancements

`Scalar.AspNetCore` ships an optional browser plugin that improves the request and response experience of the
embedded API reference. The plugin is registered through the regular `pluginUrls` configuration, so it does not
modify the Scalar bundle, the generated HTML, or any other integration.

## Enable the enhancements

```csharp
app.MapScalarApiReference(options => options
    .WithTitle("My API")
    .EnableClientEnhancements());
```

The option is disabled by default. Calling `EnableClientEnhancements` more than once replaces the previously
registered plugin URL instead of adding a duplicate, and calling it with every feature turned off removes the
registration again.

## Response documentation

After a request, every documented response field gets a `// description` comment after it, directly in the response
body. The body is the API reference's own code preview and is not re-rendered:

- comments appear inline after the field, including nested objects and arrays,
- only fields that the API description documents get a comment,
- the comments are drawn in an overlay: they cannot be selected and are not included when copying the response body,
- a comment that does not fit in the code area is truncated with `…`; hover it to read the full description. This
  keeps the code area's horizontal scrollbar unchanged.

A `Descriptions` (`字段描述`) checkbox in front of the `Preview` / `Raw` tabs shows or hides the comments. It is on by
default, and the choice is stored in `localStorage` under `scalar.aspnetcore.response-docs.descriptions`.

The descriptions come from the API description. For ASP.NET Core OpenAPI documents this means documenting the
response models, for example through XML comments (`<summary>`) or `[Description]` attributes. Responses without a
documented schema still render normally, but without comments.

The comments are shown in the `Preview` view of the response body. The `Raw` view stays unchanged.

## Last request

The request builder remembers the last request for each operation in the browser's `localStorage`, so a page refresh
restores what was sent. The snapshot uses the Scalar request structure:

- `method`, `baseUrl`, `proxyUrl`, `path` (`raw` and `variables`), `query`, `headers`, `body`, `cookies`, `security`
  and `cache`;
- one entry per operation, keyed by document, method and path; the latest request overwrites the previous one;
- no automatic expiry.

The cache is written before a request is sent and read when the operation is opened again. Values are only written
into empty fields, so examples and defaults from the API description are not overwritten. A parameter that is no
longer defined in the document is restored into an empty row of the matching section when the panel provides one, and
a request body is restored only when the body editor is still empty.

Authentication values (`Authorization`, `X-Api-Key`, and the `security` entries) are cached as well, following
Knife4j's request cache. They are stored in the browser's `localStorage` under
`ScalarAspNetCoreCacheApi:<document-identity>:<method>:<path>`, where the document identity prefers the document
slug/name or its source server and falls back to the page path. Legacy entries keyed by the document title and version
are still read, so changing the title or version does not invalidate an existing cache. Avoid long-lived credentials
when several people share a browser profile.

## Global parameters

The sidebar gets a `Global parameters` (`全局参数`) entry. It opens an editor for parameters that are applied to
every request:

- types: request header and query parameter;
- every row can be enabled, edited or removed, and the rows are stored in `localStorage` under
  `ScalarAspNetCoreGlobalParameters:v1`;
- the parameters are shared by all API documents on the page;
- the parameters are also shown in the request's `Headers` and `Query Parameters` lists. If the operation defines a
  parameter with the same name, the operation's value wins; an empty operation row is filled from the global value;
- disabling a row removes it from the request lists and from outgoing requests; disabling the feature removes the
  editor completely;
- values are inserted before a request is sent, and parameters defined by the operation win over global values;
- values are used as entered; environment variable placeholders are not substituted.

Global values added to the request list for display are not written into the last-request cache; they are applied
again on the next visit.

This is a plugin-side convenience, modelled after Knife4j's global parameters. When the API reference provides its
own global parameter settings, disable the feature and remove the plugin registration.

## Response parameter definitions

The request panel also gets a response parameter definition card, placed directly below the request code snippet.
The card uses the same section layout as the code snippet: a collapsible header with the response status and content
type, and the generated code in the standard code block style.

- The card is **collapsed by default**. Expand it with its header.
- It follows the code snippet area: when the `Code Snippet` section is collapsed, the card is hidden as well.
- The title is localized from the configured API reference language (`响应参数定义` / `Response parameter
  definitions`).

The card supports every language target that the request code snippet offers:

| Language | Code snippet clients |
| --- | --- |
| TypeScript | TypeScript clients |
| JavaScript | Fetch, XHR, jQuery, ofetch, Node fetch/undici |
| C# | HttpClient, RestSharp |
| F# | HttpClient |
| C | Libcurl |
| Clojure | clj-http |
| Dart | Http |
| Go | NewRequest |
| Java | OkHttp, Unirest, AsyncHttp, java.net.http |
| Julia | HTTP.jl |
| Kotlin | OkHttp |
| Objective-C | NSURLSession |
| OCaml | Cohttp |
| PHP | cURL, Guzzle, Laravel |
| PowerShell | Invoke-RestMethod, Invoke-WebRequest |
| Python | Requests, HTTPX, aiohttp, http.client |
| R | httr2 |
| Ruby | net::http |
| Rust | reqwest |
| Swift | NSURLSession |
| HTTP | Shell / HTTP clients (JSON example) |

- The card **defaults to the language of the configured default client** (`WithDefaultHttpClient`) and follows the
  request code snippet. Switching the snippet, for example from `C# HttpClient` to `Java OkHttp`, switches the
  generated type definition.
- The language selector mirrors the request snippet's client picker: the same 22 targets and 42 clients, grouped by
  target in the same order, with no search box. Selecting any client uses that target's language.
- The generated code uses the same highlight.js theme classes as the request code snippet, so it is colored per
  language in light and dark mode.
- Languages without a type system (`Shell`, `HTTP`) show a JSON example generated from the schema instead of a type
  definition. JavaScript uses JSDoc `@typedef` comments.
- The card uses the success response schema (`200`, otherwise the first `2xx`, otherwise `default`) and the `Copy`
  button copies the generated code.
- Type names are shortened for display: the root type follows the operation ID (for example
  `GetFundInfoV1HomeGetProductRes`), nested types keep only their business name, and assembly metadata such as
  `Version`, `Culture`, `PublicKeyToken`, and `List` wrappers is removed.

The generated code contains type definitions only: it does not include JSON serialization code, HTTP calls, or
annotations beyond the ones that are required to map the JSON names (`JsonPropertyName`, `json:"..."`,
`serde(rename = "...")`).

## Try it in the playground

The playground ships an anonymous sample endpoint whose response models document every field:

```bash
dotnet run --project playground/Scalar.AspNetCore.Playground
```

Open `/scalar`, pick the `records` tag, send `GET /v1/records?id=1`, and look at the response body. Every documented
property now has a `//` comment after it, including the nested `data.items[].detail` object. The sample models live in
`Records/RecordModels.cs`; their XML comments are the source of the descriptions. The response body itself is
unchanged, and copying it does not include the comments.

The same request shows the response parameter definition card directly below the code snippet. With the playground's
default client (`C# HttpClient`) the card renders C#; switch the code snippet to another client to see the
corresponding language. The card is collapsed by default and is hidden while the `Code Snippet` section is collapsed.

## Requirements

- The API reference bundle must support `pluginUrls` (the Scalar API reference versions that expose the plugin
  contract). When the bundle does not load plugins, the page renders exactly as before.
- A strict `Content-Security-Policy` must allow loading the plugin module. Because the module is imported by the
  page, add the API reference origin to `script-src` (or allow it through `'strict-dynamic'`).

## Disable a single feature

```csharp
app.MapScalarApiReference(options => options
    .EnableClientEnhancements(enhancements => enhancements.ResponseDocumentation = false));
```

Set `RestoreLastRequest = false` to disable the last-request cache as well, and `GlobalParameters = false` to remove
the sidebar global parameters editor.

## Limitations

- Only document-local `$ref` values are resolved. Remote references stay unresolved and get no comment.
- Response schemas built from `allOf` are merged, and `oneOf` / `anyOf` branches are flattened for display. The
  comments cover the properties that the branches share; they do not pick a single branch per value.
- Only documented fields get a comment. Undocumented fields still appear in the response body.
- Comments are drawn in an overlay next to the code preview. They are not part of the response body, the `Raw` view
  is unchanged, and copying the body keeps the original JSON only.
- A comment that does not fit is truncated. Hover it for the full description. When the field line leaves no room on
  the right, no inline comment is drawn; hover the field line itself for the full description. The code area never
  scrolls because of a comment.
- Descriptions are rendered as plain text. Markdown formatting inside a description is not interpreted.
- The response parameter definition card detects the snippet language from the generated code's highlight class,
  then from the client label and code. Java and Kotlin snippets both use OkHttp, so the highlight class wins; when
  none can be read, the card keeps the last detected language and the selector can be used instead.
- Response parameter definitions are generated in the browser and are not added to the OpenAPI document.
- Types that the schema does not describe map to the language's dynamic type (`unknown`, `object`, `Any`,
  `serde_json::Value`, `dynamic`).
- The last-request cache is browser-local and is restored through the request builder UI. If a Scalar update changes
  that UI, missing parameters are placed in empty rows when the section provides one; fields that cannot be found are
  skipped instead of being guessed. There is no automatic expiry; clear the `ScalarAspNetCoreCacheApi:*` keys in
  `localStorage` to reset it.
- Request files are not cached; a file parameter is restored as an empty value.
- Global parameters are kept in `localStorage` in plain text. Treat the browser profile as a place that can hold
  credentials such as `Authorization` values.
- Global parameter values are used verbatim; `{{variable}}` placeholders are not substituted.

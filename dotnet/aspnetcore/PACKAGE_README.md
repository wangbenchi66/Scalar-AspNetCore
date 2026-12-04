# ScalarPro.AspNetCore

[![Version](https://img.shields.io/nuget/v/ScalarPro.AspNetCore)](https://www.nuget.org/packages/ScalarPro.AspNetCore)

`ScalarPro.AspNetCore` is a fork of `Scalar.AspNetCore` that adds response documentation, response parameter
definitions, last-request restore, and global Header/Query parameters.

It is not the official Scalar package. The package ID is different, but the assembly name and namespace remain
`Scalar.AspNetCore`, so existing application code does not need to change.

## Install and replace

Remove the official package before installing this one. Both packages contain `Scalar.AspNetCore.dll`, so they cannot
be referenced together.

```bash
dotnet remove package Scalar.AspNetCore
dotnet add package ScalarPro.AspNetCore
```

An application already using `Scalar.AspNetCore` only needs to replace the package reference; the namespace and API
calls stay the same.

## Enable the enhancements

```csharp
using Scalar.AspNetCore;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddOpenApi();

var app = builder.Build();

app.MapOpenApi();
app.MapScalarApiReference(options => options
    .WithTitle("My API")
    .EnableClientEnhancements());

app.Run();
```

`EnableClientEnhancements()` is disabled by default. Once enabled, the four options below default to `true`:

| Option | Default | Purpose |
| --- | --- | --- |
| `ResponseDocumentation` | `true` | Show comments after response fields |
| `ResponseTypes` | `true` | Show the response parameter definition card |
| `RestoreLastRequest` | `true` | Restore the last request parameters |
| `GlobalParameters` | `true` | Show the sidebar global parameters editor |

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

Set any option to `false` to disable it. Setting all four to `false` removes the plugin registration.

## Documentation

- [Fork documentation](https://github.com/wangbenchi66/Scalar-AspNetCore/blob/main/README.md)
- [Client enhancements](https://github.com/wangbenchi66/Scalar-AspNetCore/blob/main/dotnet/aspnetcore/docs/client-enhancements.md)

## License

MIT. Based on [Scalar](https://github.com/scalar/scalar).

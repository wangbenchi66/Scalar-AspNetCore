using System.Text.Json.Serialization;

namespace Scalar.AspNetCore.Playground.Records;

/// <summary>
/// 统一响应包装。
/// </summary>
/// <typeparam name="T">业务数据类型。</typeparam>
internal sealed class ApiResponse<T>
{
    public required int StateCode { get; init; }

    /// <summary>请求是否成功。</summary>
    public required bool Success { get; init; }

    /// <summary>服务端提示信息。</summary>
    public required string Msg { get; init; }

    /// <summary>业务数据。</summary>
    public required T Data { get; init; }
}

/// <summary>记录列表数据。</summary>
internal sealed class RecordListData
{
    /// <summary>满足条件的记录总数。</summary>
    public required int Total { get; init; }

    /// <summary>当前返回的记录。</summary>
    public required IReadOnlyList<RecordItem> Items { get; init; }
}

/// <summary>一条业务记录。</summary>
internal sealed class RecordItem
{
    /// <summary>记录主键。</summary>
    public required int Id { get; init; }

    /// <summary>业务类型：1 表示私募，2 表示公募。</summary>
    public required int CategoryId { get; init; }

    /// <summary>开始时间（ISO 8601）。</summary>
    public required DateTimeOffset StartTime { get; init; }

    /// <summary>结束时间；记录尚未结束时为 null。</summary>
    public DateTimeOffset? EndTime { get; init; }

    /// <summary>记录类型：1 表示买入，2 表示卖出，3 表示分红。</summary>
    public required RecordType RecordType { get; init; }

    /// <summary>记录明细；没有明细时为 null。</summary>
    public RecordDetail? Detail { get; init; }

    /// <summary>扩展字段，键为扩展名。未使用时为 null。</summary>
    public Dictionary<string, string>? Extensions { get; init; }
}

/// <summary>记录类型。</summary>
internal enum RecordType
{
    /// <summary>买入。</summary>
    Buy = 1,

    /// <summary>卖出。</summary>
    Sell = 2,

    /// <summary>分红。</summary>
    Dividend = 3,
}

/// <summary>记录明细。</summary>
internal sealed class RecordDetail
{
    /// <summary>产品名称。</summary>
    public required string ProductName { get; init; }

    /// <summary>当前用户是否已签署合投声明。为 false 时私募产品指标值统一返回 "--"。</summary>
    public required bool IsCommitmentsSigned { get; init; }

    /// <summary>指标列表。</summary>
    public required IReadOnlyList<RecordMetric> Metrics { get; init; }
}

/// <summary>一条指标。</summary>
internal sealed class RecordMetric
{
    /// <summary>指标名称。</summary>
    public required string Name { get; init; }

    /// <summary>指标值；没有数据时为 "--"。</summary>
    public required string Value { get; init; }

    /// <summary>指标单位；没有单位时为 null。</summary>
    public string? Unit { get; init; }
}

[JsonSerializable(typeof(int))]
[JsonSerializable(typeof(int?))]
[JsonSerializable(typeof(ApiResponse<RecordListData>))]
[JsonSerializable(typeof(ApiResponse<RecordItem>))]
[JsonSourceGenerationOptions(DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull, PropertyNamingPolicy = JsonKnownNamingPolicy.CamelCase)]
internal sealed partial class RecordSerializerContext : JsonSerializerContext;
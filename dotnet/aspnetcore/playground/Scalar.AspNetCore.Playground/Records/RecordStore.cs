using System.Globalization;

namespace Scalar.AspNetCore.Playground.Records;

/// <summary>
/// In-memory demo data for the client enhancement sample.
/// </summary>
internal static class RecordStore
{
    private static readonly RecordItem[] Records =
    [
        new()
        {
            Id = 1,
            CategoryId = 1,
            StartTime = DateTimeOffset.Parse("2024-02-29T16:17:10+08:00", CultureInfo.InvariantCulture),
            RecordType = RecordType.Buy,
            Detail = new RecordDetail
            {
                ProductName = "稳健增利一号",
                IsCommitmentsSigned = false,
                Metrics =
                [
                    new RecordMetric { Name = "年化收益率", Value = "--" },
                    new RecordMetric { Name = "最大回撤", Value = "12.4", Unit = "%" },
                ],
            },
        },
        new()
        {
            Id = 4,
            CategoryId = 1,
            StartTime = DateTimeOffset.Parse("2024-03-01T23:57:43+08:00", CultureInfo.InvariantCulture),
            RecordType = RecordType.Sell,
            Extensions = new Dictionary<string, string> { ["source"] = "import", ["batch"] = "20240301" },
        },
        new()
        {
            Id = 11,
            CategoryId = 1,
            StartTime = DateTimeOffset.Parse("2024-03-02T00:01:33+08:00", CultureInfo.InvariantCulture),
            RecordType = RecordType.Dividend,
            Detail = new RecordDetail
            {
                ProductName = "华泰柏瑞沪深 300ETF",
                IsCommitmentsSigned = false,
                Metrics =
                [
                    new RecordMetric { Name = "本次分红", Value = "0.36", Unit = "元/份" },
                ],
            },
        },
    ];

    internal static ApiResponse<RecordListData> GetList(int? id)
    {
        var items = id is null ? Records : Records.Where(record => record.Id == id).ToArray();
        return new ApiResponse<RecordListData>
        {
            StateCode = 200,
            Success = true,
            Msg = "操作成功",
            Data = new RecordListData
            {
                Total = items.Length,
                Items = items,
            },
        };
    }

    internal static ApiResponse<RecordItem>? GetById(int id)
    {
        var record = Records.FirstOrDefault(candidate => candidate.Id == id);
        return record is null
            ? null
            : new ApiResponse<RecordItem>
            {
                StateCode = 200,
                Success = true,
                Msg = "操作成功",
                Data = record,
            };
    }
}

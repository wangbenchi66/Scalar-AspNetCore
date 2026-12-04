using Asp.Versioning;

namespace Scalar.AspNetCore.Playground.Records;

internal static class RecordEndpoints
{
    internal static void MapRecordEndpoints(this IEndpointRouteBuilder builder)
    {
        var apiVersionSet = builder.NewApiVersionSet()
            .HasApiVersion(new ApiVersion(1))
            .HasApiVersion(new ApiVersion(2))
            .Build();

        var records = builder.MapGroup("v{version:apiVersion}/records")
            .WithTags("records")
            .WithApiVersionSet(apiVersionSet)
            .MapToApiVersion(1)
            .MapToApiVersion(2);

        // Anonymous on purpose: it is the sample that demonstrates the response documentation of the client
        // enhancements, so it has to be reachable without the playground's API key.
        records
            .MapGet("/", (int? id) => Results.Ok(RecordStore.GetList(id)))
            .WithSummary("获取记录列表")
            .WithDescription("返回记录列表，可按主键过滤。响应包含嵌套对象、数组、可空字段和扩展字段，用于验证响应字段说明。")
            .Produces<ApiResponse<RecordListData>>();

        records
            .MapGet("/{id:int}", (int id) =>
            {
                var response = RecordStore.GetById(id);
                return response is null ? Results.NotFound() : Results.Ok(response);
            })
            .WithSummary("按主键获取记录")
            .WithDescription("返回单条记录；主键不存在时返回 404。")
            .Produces<ApiResponse<RecordItem>>()
            .Produces(StatusCodes.Status404NotFound);
    }
}

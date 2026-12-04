import { describe, expect, it } from 'vitest'

import {
  buildJsonLines,
  buildSchemaExample,
  buildTypeModel,
  createEnhancementsPlugin,
  detectLanguageFromCode,
  detectLanguageFromLabel,
  findResponseSchema,
  findResponseTypeSchema,
  normalizeSchema,
  parseEnhancementsOptions,
  preferredLanguageFromConfig,
  printModel,
  resolveJsonPointer,
  resolveMessages,
  resolveNode,
  serializeRequestBuilder,
  tokenizeCode,
} from './scalar.enhancements'

const createDocument = () => ({
  openapi: '3.2.0',
  components: {
    schemas: {
      Item: {
        type: 'object',
        description: '二级模块',
        properties: {
          tag: { type: 'string', description: '二级标签' },
          description: { type: 'string', description: '二级标签描述' },
        },
      },
    },
  },
})

const createOperation = () => ({
  responses: {
    200: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['title'],
            description: '响应数据',
            properties: {
              title: { type: 'string', description: '一级模块标题' },
              items: {
                type: 'array',
                items: { $ref: '#/components/schemas/Item' },
              },
            },
          },
        },
      },
    },
    default: {
      content: {
        'application/json': {
          schema: { type: 'object', properties: { msg: { type: 'string', description: '错误信息' } } },
        },
      },
    },
  },
})

describe('scalar.enhancements', () => {
  describe('parseEnhancementsOptions', () => {
    it('reads the version and the enabled features', () => {
      expect(parseEnhancementsOptions('https://example.com/scalar/scalar.enhancements.js?v=2&features=response-docs,response-types')).toEqual({
        version: 2,
        features: ['response-docs', 'response-types'],
      })
    })

    it('deduplicates features and trims whitespace', () => {
      expect(parseEnhancementsOptions('scalar.enhancements.js?features=response-docs, response-docs')).toEqual({
        version: 0,
        features: ['response-docs'],
      })
    })

    it('falls back when the URL carries no features', () => {
      expect(parseEnhancementsOptions('scalar.enhancements.js', ['response-docs'])).toEqual({
        version: 0,
        features: ['response-docs'],
      })
    })

    it('returns an empty feature list for an invalid URL', () => {
      expect(parseEnhancementsOptions('')).toEqual({ version: 0, features: [] })
    })
  })

  describe('resolveMessages', () => {
    it('returns Chinese messages for Chinese language tags', () => {
      expect(resolveMessages('zh-CN').responseTypes).toBe('响应类型')
    })

    it('falls back to English', () => {
      expect(resolveMessages('en-US').responseTypes).toBe('Response types')
    })
  })

  describe('resolveJsonPointer', () => {
    it('resolves a local pointer', () => {
      expect(resolveJsonPointer(createDocument(), '#/components/schemas/Item').description).toBe('二级模块')
    })

    it('decodes escaped segments', () => {
      const document = { components: { schemas: { 'a/b': { type: 'string' } } } }
      expect(resolveJsonPointer(document, '#/components/schemas/a~1b')).toEqual({ type: 'string' })
    })

    it('ignores remote pointers', () => {
      expect(resolveJsonPointer({}, 'https://example.com/schema.json')).toBeUndefined()
    })
  })

  describe('resolveNode', () => {
    it('prefers the resolved $ref-value', () => {
      expect(resolveNode({ $ref: '#/components/schemas/Item', '$ref-value': { type: 'object' } }, createDocument())).toEqual({
        type: 'object',
      })
    })

    it('falls back to the document', () => {
      expect(resolveNode({ $ref: '#/components/schemas/Item' }, createDocument()).description).toBe('二级模块')
    })

    it('keeps an unresolved reference', () => {
      expect(resolveNode({ $ref: '#/components/schemas/Missing' }, createDocument())).toEqual({
        $ref: '#/components/schemas/Missing',
      })
    })
  })

  describe('normalizeSchema', () => {
    it('merges allOf properties', () => {
      const schema = normalizeSchema(
        {
          allOf: [
            { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
            { type: 'object', properties: { b: { type: 'number' } }, required: ['b'] },
          ],
        },
        createDocument(),
      )

      expect(schema.type).toBe('object')
      expect(Object.keys(schema.properties).sort()).toEqual(['a', 'b'])
      expect(schema.required).toEqual(['a', 'b'])
    })

    it('flattens oneOf branches for display', () => {
      const schema = normalizeSchema(
        {
          oneOf: [
            { type: 'object', properties: { a: { type: 'string' } } },
            { type: 'object', properties: { b: { type: 'string' } } },
          ],
        },
        createDocument(),
      )

      expect(schema.union).toBe(true)
      expect(Object.keys(schema.properties).sort()).toEqual(['a', 'b'])
    })

    it('treats a nullable type array as nullable', () => {
      const schema = normalizeSchema({ type: ['string', 'null'] }, createDocument())
      expect(schema.type).toBe('string')
      expect(schema.nullable).toBe(true)
    })

    it('keeps a description that sits next to a reference', () => {
      const schema = normalizeSchema(
        { $ref: '#/components/schemas/Item', description: '记录明细；没有明细时为 null。' },
        createDocument(),
      )

      expect(schema.description).toBe('记录明细；没有明细时为 null。')
      expect(schema.properties.tag).toBeDefined()
    })

    it('returns undefined for an unresolved schema', () => {
      expect(normalizeSchema(undefined, createDocument())).toBeUndefined()
    })
  })

  describe('findResponseSchema', () => {
    it('matches the status code and ignores content type parameters', () => {
      const schema = findResponseSchema(createOperation(), createDocument(), 200, 'application/json; charset=utf-8')
      expect(schema.properties.title.description).toBe('一级模块标题')
    })

    it('falls back to the status code class', () => {
      const operation = {
        responses: {
          '2XX': { content: { 'application/json': { schema: { type: 'object', properties: { ok: { type: 'boolean' } } } } } },
        },
      }

      expect(findResponseSchema(operation, createDocument(), 201, 'application/json').properties.ok).toBeDefined()
    })

    it('falls back to the default response', () => {
      const operation = { responses: { default: { content: { 'application/json': { schema: { type: 'string' } } } } } }
      expect(findResponseSchema(operation, createDocument(), 500, 'application/json')).toEqual({ type: 'string' })
    })

    it('returns undefined when no response documents a schema', () => {
      expect(findResponseSchema({}, createDocument(), 200, 'application/json')).toBeUndefined()
    })
  })

  describe('buildJsonLines', () => {
    const responseSchema = findResponseSchema(createOperation(), createDocument(), 200, 'application/json')

    it('keeps the JSON formatting', () => {
      const value = { title: '产品', items: [{ tag: 'A' }] }
      const lines = buildJsonLines(value, responseSchema, createDocument())

      expect(lines.map((line) => line.text).join('\n')).toBe(JSON.stringify(value, null, 2))
    })

    it('attaches descriptions to the matching lines', () => {
      const lines = buildJsonLines({ title: '产品', items: [{ tag: 'A' }] }, responseSchema, createDocument())

      expect(lines[0].description).toBe('响应数据')
      expect(lines.find((line) => line.text.includes('"title"')).description).toBe('一级模块标题')
      expect(lines.find((line) => line.text.includes('"tag"')).description).toBe('二级标签')
    })

    it('adds no description when the schema does not document a value', () => {
      const lines = buildJsonLines(
        { known: 'a' },
        { type: 'object', properties: { known: { type: 'string' } } },
        createDocument(),
      )

      expect(lines.find((line) => line.text.includes('"known"')).description).toBe('')
    })

    it('handles empty arrays and objects', () => {
      const lines = buildJsonLines({ items: [], meta: {} }, responseSchema, createDocument())

      expect(lines.some((line) => line.text.includes('[]'))).toBe(true)
      expect(lines.some((line) => line.text.includes('{}'))).toBe(true)
    })

    it('renders null values', () => {
      const lines = buildJsonLines({ endTime: null }, responseSchema, createDocument())

      expect(lines.some((line) => line.text.includes('null'))).toBe(true)
    })
  })

  describe('serializeRequestBuilder', () => {
    it('keeps the Scalar request structure', () => {
      const snapshot = serializeRequestBuilder({
        method: 'get',
        baseUrl: '',
        proxyUrl: '',
        path: { raw: '/v1/records', variables: { id: '1' } },
        query: new URLSearchParams([['id', '123']]),
        headers: new Headers([['x-test', '1']]),
        body: { mode: 'raw', value: '{}', contentType: 'application/json' },
        cookies: [],
        security: [{ in: 'header', name: 'X-Api-Key', value: 'secret' }],
        cache: 'default',
      })

      expect(snapshot.method).toBe('GET')
      expect(snapshot.path.raw).toBe('/v1/records')
      expect(snapshot.path.variables).toEqual({ id: '1' })
      expect(snapshot.query).toEqual([['id', '123']])
      expect(snapshot.headers).toEqual([['x-test', '1']])
      expect(snapshot.body.value).toBe('{}')
      expect(snapshot.security[0].name).toBe('X-Api-Key')
    })
  })

  describe('createEnhancementsPlugin', () => {
    it('returns a valid plugin object', () => {
      const plugin = createEnhancementsPlugin({ features: ['response-docs'] })
      expect(plugin.name).toBe('scalar-aspnetcore-enhancements')
      expect(plugin.extensions).toEqual([])
      expect(Array.isArray(plugin.apiClientPlugins)).toBe(true)
    })

    it('registers no client plugin when the feature is disabled', () => {
      const plugin = createEnhancementsPlugin({ features: [] })
      expect(plugin.apiClientPlugins).toEqual([])
    })
  })

  describe('response type model', () => {
    const document = createTypeDocument()
    const schema = { $ref: '#/components/schemas/ApiResponseOfRecordListData' }

    it('names the root type after the referenced schema', () => {
      const model = buildTypeModel(schema, document)
      expect(model.rootName).toBe('ApiResponseOfRecordListData')
      expect(model.root).toEqual({ kind: 'ref', name: 'ApiResponseOfRecordListData' })
    })

    it('collects nested definitions', () => {
      const model = buildTypeModel(schema, document)
      const names = model.defs.map((definition) => definition.name)

      expect(names).toContain('RecordListData')
      expect(names).toContain('RecordItem')
      expect(names).toContain('RecordDetail')
      expect(names).toContain('RecordMetric')
    })

    it('keeps property descriptions and required flags', () => {
      const model = buildTypeModel(schema, document)
      const root = model.defs.find((definition) => definition.name === 'ApiResponseOfRecordListData')
      const stateCode = root.properties.find((property) => property.name === 'stateCode')
      const data = root.properties.find((property) => property.name === 'data')

      expect(stateCode.required).toBe(true)
      expect(stateCode.description).toBe('业务状态码，200 表示成功。')
      expect(data.type).toEqual({ kind: 'ref', name: 'RecordListData' })
      expect(data.description).toBe('业务数据。')
    })

    it('keeps the description of a nullable reference', () => {
      const model = buildTypeModel(schema, document)
      const item = model.defs.find((definition) => definition.name === 'RecordItem')
      const detail = item.properties.find((property) => property.name === 'detail')

      expect(detail.description).toBe('记录明细；没有明细时为 null。')
      expect(detail.nullable).toBe(true)
    })

    it('uses the referenced schema description for the type', () => {
      const model = buildTypeModel(schema, document)
      const list = model.defs.find((definition) => definition.name === 'RecordListData')

      expect(list.description).toBe('记录列表数据。')
    })

    it('builds a response example', () => {
      const example = buildSchemaExample(schema, document)

      expect(example.stateCode).toBe(0)
      expect(example.msg).toBe('string')
      expect(Array.isArray(example.data.items)).toBe(true)
      expect(example.data.items[0].id).toBe(0)
    })

    it('finds the response schema of an operation', () => {
      const operation = {
        responses: {
          200: { content: { 'application/json': { schema } } },
        },
      }

      expect(findResponseTypeSchema(operation, document)).toEqual({
        schema,
        status: '200',
        contentType: 'application/json',
      })
    })
  })

  describe('type printers', () => {
    const document = createTypeDocument()
    const model = buildTypeModel({ $ref: '#/components/schemas/ApiResponseOfRecordListData' }, document)

    it('prints TypeScript', () => {
      const code = printModel(model, 'typescript')
      expect(code).toContain('export interface ApiResponseOfRecordListData {')
      expect(code).toContain('stateCode: number')
      expect(code).toContain('data: RecordListData')
      expect(code).toContain('/** 业务状态码，200 表示成功。 */')
    })

    it('prints C#', () => {
      const code = printModel(model, 'csharp')
      expect(code).toContain('using System.Text.Json.Serialization;')
      expect(code).toContain('public sealed class ApiResponseOfRecordListData')
      expect(code).toContain('[JsonPropertyName("stateCode")]')
      expect(code).toContain('public required int StateCode { get; init; }')
      expect(code).toContain('/// <summary>业务状态码，200 表示成功。</summary>')
    })

    it('prints Java', () => {
      const code = printModel(model, 'java')
      expect(code).toContain('public record ApiResponseOfRecordListData(')
      expect(code).toContain('int stateCode')
      expect(code).toContain('import java.util.List;')
    })

    it('prints Python', () => {
      const code = printModel(model, 'python')
      expect(code).toContain('from typing import Any, NotRequired, TypedDict')
      expect(code).toContain('class ApiResponseOfRecordListData(TypedDict):')
      expect(code).toContain('stateCode: int')
    })

    it('prints PHP', () => {
      const code = printModel(model, 'php')
      expect(code).toContain('final class ApiResponseOfRecordListData')
      expect(code).toContain('public int $stateCode;')
    })

    it('prints Go', () => {
      const code = printModel(model, 'go')
      expect(code).toContain('type ApiResponseOfRecordListData struct {')
      expect(code).toContain('StateCode int `json:"stateCode"`')
    })

    it('prints Rust', () => {
      const code = printModel(model, 'rust')
      expect(code).toContain('use serde::{Deserialize, Serialize};')
      expect(code).toContain('pub struct ApiResponseOfRecordListData {')
      expect(code).toContain('pub state_code: i32,')
    })

    it('prints Swift', () => {
      const code = printModel(model, 'swift')
      expect(code).toContain('public struct ApiResponseOfRecordListData: Codable {')
      expect(code).toContain('public let stateCode: Int')
    })

    it('prints Kotlin', () => {
      const code = printModel(model, 'kotlin')
      expect(code).toContain('data class ApiResponseOfRecordListData(')
      expect(code).toContain('val stateCode: Int')
    })

    it('prints Dart', () => {
      const code = printModel(model, 'dart')
      expect(code).toContain('class ApiResponseOfRecordListData {')
      expect(code).toContain('final int stateCode;')
    })

    it('prints C', () => {
      const code = printModel(model, 'c')
      expect(code).toContain('typedef struct ApiResponseOfRecordListData')
      expect(code).toContain('int state_code;')
    })

    it('prints Clojure', () => {
      const code = printModel(model, 'clojure')
      expect(code).toContain('(defrecord ApiResponseOfRecordListData')
      expect(code).toContain('stateCode')
    })

    it('prints F#', () => {
      const code = printModel(model, 'fsharp')
      expect(code).toContain('type ApiResponseOfRecordListData = {')
      expect(code).toContain('StateCode: int')
    })

    it('prints JavaScript', () => {
      const code = printModel(model, 'javascript')
      expect(code).toContain('@typedef {Object} ApiResponseOfRecordListData')
      expect(code).toContain('@property {number} stateCode')
    })

    it('prints Julia', () => {
      const code = printModel(model, 'julia')
      expect(code).toContain('struct ApiResponseOfRecordListData')
      expect(code).toContain('state_code::Int64')
    })

    it('prints Objective-C', () => {
      const code = printModel(model, 'objectivec')
      expect(code).toContain('@interface ApiResponseOfRecordListData : NSObject')
      expect(code).toContain('NSInteger stateCode;')
    })

    it('prints OCaml', () => {
      const code = printModel(model, 'ocaml')
      expect(code).toContain('type api_response_of_record_list_data = {')
      expect(code).toContain('state_code : int;')
    })

    it('prints PowerShell', () => {
      const code = printModel(model, 'powershell')
      expect(code).toContain('class ApiResponseOfRecordListData {')
      expect(code).toContain('[long]$StateCode')
    })

    it('prints R', () => {
      const code = printModel(model, 'r')
      expect(code).toContain('ApiResponseOfRecordListData <- list(')
      expect(code).toContain('state_code = integer()')
    })

    it('prints Ruby', () => {
      const code = printModel(model, 'ruby')
      expect(code).toContain('class ApiResponseOfRecordListData')
      expect(code).toContain('attr_accessor :stateCode')
    })

    it('falls back to TypeScript for an unknown language', () => {
      expect(printModel(model, 'unknown')).toContain('export interface ApiResponseOfRecordListData')
    })
  })

  describe('snippet language detection', () => {
    it('detects languages from client labels', () => {
      expect(detectLanguageFromLabel('C# HttpClient')).toBe('csharp')
      expect(detectLanguageFromLabel('JavaScript Axios')).toBe('javascript')
      expect(detectLanguageFromLabel('Kotlin OkHttp')).toBe('kotlin')
      expect(detectLanguageFromLabel('Java OkHttp')).toBe('java')
      expect(detectLanguageFromLabel('Python Requests')).toBe('python')
      expect(detectLanguageFromLabel('PHP Guzzle')).toBe('php')
      expect(detectLanguageFromLabel('Go net/http')).toBe('go')
      expect(detectLanguageFromLabel('Rust reqwest')).toBe('rust')
      expect(detectLanguageFromLabel('Swift URLSession')).toBe('swift')
      expect(detectLanguageFromLabel('Dart http')).toBe('dart')
      expect(detectLanguageFromLabel('cURL')).toBe('http')
    })

    it('detects languages from generated code', () => {
      expect(detectLanguageFromCode('axios.get("https://example.com")')).toBe('javascript')
      expect(detectLanguageFromCode('using System.Net.Http;')).toBe('csharp')
      expect(detectLanguageFromCode('import requests')).toBe('python')
      expect(detectLanguageFromCode('GuzzleHttp\\Client')).toBe('php')
      expect(detectLanguageFromCode('val client = OkHttpClient()')).toBe('kotlin')
      expect(detectLanguageFromCode('http.NewRequest("GET", url, nil)')).toBe('go')
      expect(detectLanguageFromCode('reqwest::get(url).send().await?')).toBe('rust')
      expect(detectLanguageFromCode('URLSession.shared.dataTask(with: request)')).toBe('swift')
      expect(detectLanguageFromCode('import "package:http/http.dart" as http;')).toBe('dart')
      expect(detectLanguageFromCode('curl -X GET https://example.com')).toBe('http')
    })

    it('returns undefined when nothing matches', () => {
      expect(detectLanguageFromCode('plain text')).toBeUndefined()
      expect(detectLanguageFromLabel('Headers')).toBeUndefined()
    })
  })

  describe('code highlighting', () => {
    it('preserves the original code', () => {
      const code = 'export interface X {\n  /** doc */\n  name: string\n}'
      expect(tokenizeCode(code, 'typescript').map((token) => token.text).join('')).toBe(code)
    })

    it('highlights TypeScript keywords, types, comments and strings', () => {
      const tokens = tokenizeCode('export interface Foo {\n  /** doc */\n  name: "bar"\n}', 'typescript')
      const find = (text) => tokens.find((token) => token.text === text)

      expect(find('export').className).toBe('hljs-keyword')
      expect(find('Foo').className).toBe('hljs-title class_')
      expect(find('/** doc */').className).toBe('hljs-comment')
      expect(find('"bar"').className).toBe('hljs-string')
    })

    it('uses hash comments for Python', () => {
      const tokens = tokenizeCode('# note\nclass X(TypedDict):\n    pass', 'python')

      expect(tokens.find((token) => token.text === '# note').className).toBe('hljs-comment')
      expect(tokens.find((token) => token.text === 'class').className).toBe('hljs-keyword')
    })

    it('highlights Go struct tags as strings', () => {
      const tokens = tokenizeCode('type X struct {\n\tStateCode int `json:"stateCode"`\n}', 'go')

      expect(tokens.find((token) => token.text.includes('json:"stateCode"')).className).toBe('hljs-string')
    })

    it('highlights JSON literals', () => {
      const tokens = tokenizeCode('{"ok": true}', 'json')

      expect(tokens.find((token) => token.text === '"ok"').className).toBe('hljs-string')
      expect(tokens.find((token) => token.text === 'true').className).toBe('hljs-keyword')
    })
  })

  describe('preferredLanguageFromConfig', () => {
    it('maps the configured default client target', () => {
      expect(preferredLanguageFromConfig({ defaultHttpClient: { targetKey: 'csharp', clientKey: 'restsharp' } })).toBe('csharp')
      expect(preferredLanguageFromConfig({ defaultHttpClient: 'java/okhttp' })).toBe('java')
    })

    it('returns undefined for a missing or unsupported client', () => {
      expect(preferredLanguageFromConfig({})).toBeUndefined()
      expect(preferredLanguageFromConfig({ defaultHttpClient: { targetKey: 'ruby' } })).toBe('ruby')
    })
  })
})

function createTypeDocument() {
  return {
    openapi: '3.2.0',
    components: {
      schemas: {
        ApiResponseOfRecordListData: {
          type: 'object',
          description: '统一响应包装。',
          required: ['stateCode', 'success', 'msg', 'data'],
          properties: {
            stateCode: { type: 'integer', format: 'int32', description: '业务状态码，200 表示成功。' },
            success: { type: 'boolean', description: '请求是否成功。' },
            msg: { type: 'string', description: '服务端提示信息。' },
            data: { $ref: '#/components/schemas/RecordListData', description: '业务数据。' },
          },
        },
        RecordListData: {
          type: 'object',
          description: '记录列表数据。',
          required: ['total', 'items'],
          properties: {
            total: { type: 'integer' },
            items: { type: 'array', items: { $ref: '#/components/schemas/RecordItem' } },
          },
        },
        RecordItem: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'integer' },
            detail: {
              oneOf: [
                { type: 'null' },
                { $ref: '#/components/schemas/RecordDetail', description: '记录明细；没有明细时为 null。' },
              ],
            },
          },
        },
        RecordDetail: {
          type: 'object',
          required: ['productName'],
          properties: {
            productName: { type: 'string', description: '产品名称。' },
            metrics: { type: 'array', items: { $ref: '#/components/schemas/RecordMetric' } },
          },
        },
        RecordMetric: {
          type: 'object',
          required: ['name', 'value'],
          properties: {
            name: { type: 'string' },
            value: { type: 'string' },
            unit: { type: ['null', 'string'] },
          },
        },
      },
    },
  }
}

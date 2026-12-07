/**
 * Scalar.AspNetCore client enhancements.
 *
 * This module is a plain ES module that the Scalar API reference loads through its regular `pluginUrls`
 * configuration. It is intentionally self-contained: no imports, no globals, and no changes to the Scalar
 * bundle. The plugin only contributes API client plugins and UI that is created imperatively, so a Scalar
 * release that does not expose the expected contract degrades to a no-op instead of breaking the page.
 *
 * Loaded as:
 *   scalar.enhancements.js?v=1&features=response-docs,response-types
 *
 * Contract notes:
 * - The default export must be a function returning an API reference plugin object.
 * - The plugin object passes `apiClientPlugins` to the embedded API client.
 * - A client plugin may register `hooks` and `components` for the request and response sections.
 * - The components render nothing into Vue and build their DOM imperatively next to their anchor, so this file
 *   does not need a Vue import or a template compiler.
 */

const PLUGIN_NAME = 'scalar-aspnetcore-enhancements'

/** Feature flags that the API reference configuration can enable through the plugin URL. */
const FEATURES = {
  responseDocs: 'response-docs',
  responseTypes: 'response-types',
  requestCache: 'request-cache',
  globalParameters: 'global-parameters',
}

const COLORS = {
  muted: 'var(--scalar-color-3, #888)',
  border: 'var(--scalar-border-color, rgba(0, 0, 0, 0.12))',
}

const FONT_CODE = 'var(--scalar-font-code, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)'

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

const MESSAGES = {
  en: {
    descriptions: 'Descriptions',
    responseTypes: 'Response types',
    responseParameters: 'Response parameter definitions',
    parameterDefinitions: 'Parameter definitions',
    search: 'Search',
    copied: 'Copied',
    followSnippet: 'Follow code snippet',
    noResponseSchema: 'The API description does not define a response schema.',
    noTypeDefinition: 'No type definition for this language. Showing a JSON example instead.',
    globalParameters: 'Global parameters',
    globalParametersHint: 'Applied to every request. Parameters defined on the operation win.',
    add: 'Add',
    type: 'Type',
    name: 'Name',
    value: 'Value',
    header: 'Header',
    query: 'Query',
    save: 'Save',
    close: 'Close',
    delete: 'Delete',
  },
  zh: {
    descriptions: '字段描述',
    responseTypes: '响应类型',
    responseParameters: '响应参数定义',
    parameterDefinitions: '参数定义',
    search: '搜索',
    copied: '已复制',
    followSnippet: '跟随代码片段',
    noResponseSchema: '该接口在 API 文档中没有定义响应结构。',
    noTypeDefinition: '该语言没有类型定义，改为显示 JSON 示例。',
    globalParameters: '全局参数',
    globalParametersHint: '对每个请求生效；接口自身定义的参数优先。',
    add: '添加',
    type: '类型',
    name: '名称',
    value: '值',
    header: '请求头',
    query: '查询参数',
    save: '保存',
    close: '关闭',
    delete: '删除',
  },
}

/** Picks the message table that matches the document language. */
export const resolveMessages = (language) => {
  const normalized = typeof language === 'string' ? language.toLowerCase() : ''
  return normalized.startsWith('zh') ? MESSAGES.zh : MESSAGES.en
}

const detectMessages = () => {
  if (typeof document === 'undefined') {
    return MESSAGES.en
  }

  // Scalar defaults to English when the page does not declare a language. Do not fall back to the browser locale:
  // that would translate the API reference UI based on the visitor's OS while the reference itself stays English.
  const language = document.documentElement?.lang
  return language ? resolveMessages(language) : MESSAGES.en
}

// ---------------------------------------------------------------------------
// Plugin URL
// ---------------------------------------------------------------------------

/**
 * Reads the contract version and the enabled features from the plugin URL.
 *
 * Unknown features are ignored, so a newer package can add features without breaking an older plugin file.
 */
export const parseEnhancementsOptions = (href, fallbackFeatures = []) => {
  if (typeof href !== 'string' || href.length === 0) {
    return { version: 0, features: [...fallbackFeatures] }
  }

  try {
    const url = new URL(href, 'http://localhost/')
    const version = Number.parseInt(url.searchParams.get('v') ?? '', 10)
    const features = (url.searchParams.get('features') ?? '')
      .split(',')
      .map((feature) => feature.trim())
      .filter(Boolean)

    return {
      version: Number.isFinite(version) ? version : 0,
      features: features.length > 0 ? [...new Set(features)] : [...fallbackFeatures],
    }
  } catch {
    return { version: 0, features: [...fallbackFeatures] }
  }
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key)

const STORAGE_KEY_DESCRIPTIONS = 'scalar.aspnetcore.response-docs.descriptions'
const STORAGE_KEY_RESPONSE_TYPES_VISIBLE = 'scalar.aspnetcore.response-types.visible'

const readBoolean = (key, fallback) => {
  try {
    const stored = window.localStorage.getItem(key)
    return stored === null ? fallback : stored === 'true'
  } catch {
    return fallback
  }
}

const writeBoolean = (key, value) => {
  try {
    window.localStorage.setItem(key, String(value))
  } catch {
    // Storage can be unavailable (private mode, disabled cookies); the toggle still works for the session.
  }
}

// ---------------------------------------------------------------------------
// OpenAPI schema resolution
// ---------------------------------------------------------------------------

/** Decodes a single JSON pointer segment (RFC 6901). */
const decodePointerSegment = (segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~')

/**
 * Resolves a local JSON pointer against an OpenAPI document.
 *
 * Only document-local pointers (`#/...`) are supported. Remote references stay unresolved, because the client
 * should not fetch anything while rendering a response.
 */
export const resolveJsonPointer = (document, pointer) => {
  if (typeof pointer !== 'string' || !pointer.startsWith('#/')) {
    return undefined
  }

  let current = document
  for (const segment of pointer.slice(2).split('/').map(decodePointerSegment)) {
    if (current === null || typeof current !== 'object') {
      return undefined
    }
    current = current[segment]
    if (current === undefined) {
      return undefined
    }
  }

  return current
}

/**
 * Follows a `$ref` chain on any node.
 *
 * The workspace keeps resolved values on `$ref-value`, which is preferred over a pointer lookup because it works
 * even when the value lives outside the document (external chunks). Pointer lookup is the fallback.
 */
export const resolveNode = (node, document) => {
  let current = node
  const seen = new Set()

  for (let guard = 0; guard < 50; guard++) {
    if (!isObject(current) || typeof current.$ref !== 'string') {
      return current
    }

    if (hasOwn(current, '$ref-value') && current['$ref-value'] !== undefined) {
      if (seen.has(current['$ref-value'])) {
        return current
      }
      seen.add(current['$ref-value'])
      current = current['$ref-value']
      continue
    }

    if (seen.has(current.$ref)) {
      return undefined
    }
    seen.add(current.$ref)

    const resolved = resolveJsonPointer(document, current.$ref)
    if (resolved === undefined) {
      return current
    }
    current = resolved
  }

  return current
}

/**
 * Normalizes a schema for display: resolves references, merges `allOf`, and flattens `oneOf` / `anyOf` so the
 * properties of every branch can be described. The merge is best effort; the response tree still renders when a
 * schema cannot be resolved.
 */
export const normalizeSchema = (schema, document, depth = 0) => {
  if (depth > 8) {
    return undefined
  }

  // Keep a description that sits next to a `$ref` (for example on a `oneOf` branch), because resolving the
  // reference replaces the whole node and would drop the annotation.
  const descriptionOnReference = isObject(schema) && typeof schema.description === 'string' ? schema.description.trim() : ''

  const resolved = resolveNode(schema, document)
  if (!isObject(resolved)) {
    return undefined
  }

  const result = { ...resolved }
  if (descriptionOnReference) {
    result.description = descriptionOnReference
  }

  const mergeBranch = (branch) => {
    const normalized = normalizeSchema(branch, document, depth + 1)
    if (!normalized) {
      return
    }

    if (normalized.nullable || normalized.type === 'null') {
      result.nullable = true
    }

    // A null-only branch marks the union as nullable; it does not describe the value's type.
    if (normalized.type === 'null' && !normalized.properties) {
      return
    }

    if (normalized.properties) {
      result.properties = { ...normalized.properties, ...(result.properties ?? {}) }
    }
    if (normalized.required) {
      result.required = [...new Set([...(result.required ?? []), ...(normalized.required ?? [])])]
    }
    if (normalized.type && !result.type) {
      result.type = normalized.type
    }
    if (normalized.description && !result.description) {
      result.description = normalized.description
    }
    if (normalized.items && !result.items) {
      result.items = normalized.items
    }
    if (normalized.additionalProperties !== undefined && result.additionalProperties === undefined) {
      result.additionalProperties = normalized.additionalProperties
    }
  }

  if (Array.isArray(resolved.allOf)) {
    for (const branch of resolved.allOf) {
      mergeBranch(branch)
    }
  }

  for (const keyword of ['oneOf', 'anyOf']) {
    if (!Array.isArray(resolved[keyword])) {
      continue
    }

    result.union = true
    for (const branch of resolved[keyword]) {
      mergeBranch(branch)
    }
  }

  if (Array.isArray(result.type)) {
    result.nullable = Boolean(result.nullable) || result.type.includes('null')
    const nonNull = result.type.filter((type) => type !== 'null')
    if (nonNull.length === 1) {
      result.type = nonNull[0]
    }
  }

  return result
}

/** Returns the media type entry of a response, tolerating parameters and case differences. */
const selectMediaType = (content, contentType) => {
  if (!isObject(content)) {
    return undefined
  }

  const essence = typeof contentType === 'string' ? contentType.split(';')[0].trim().toLowerCase() : ''

  if (essence) {
    for (const [key, value] of Object.entries(content)) {
      if (key.split(';')[0].trim().toLowerCase() === essence) {
        return value
      }
    }
  }

  for (const [key, value] of Object.entries(content)) {
    if (key.toLowerCase().includes('json')) {
      return value
    }
  }

  return content['*/*']
}

/**
 * Finds the schema that describes a response, using the status code that the server returned.
 */
export const findResponseSchema = (operation, document, status, contentType) => {
  const responses = operation?.responses
  if (!isObject(responses)) {
    return undefined
  }

  const candidates = []
  if (typeof status === 'number' && Number.isFinite(status)) {
    candidates.push(String(status), `${Math.trunc(status / 100)}XX`, `${Math.trunc(status / 100)}xx`)
  }
  candidates.push('default')

  for (const candidate of candidates) {
    const response = resolveNode(responses[candidate], document)
    const mediaType = selectMediaType(response?.content, contentType)
    if (mediaType?.schema) {
      return mediaType.schema
    }
  }

  return undefined
}

// ---------------------------------------------------------------------------
// Response descriptions
// ---------------------------------------------------------------------------

/** Reads the description of a schema node. */
const descriptionOf = (schema) => (typeof schema?.description === 'string' ? schema.description.trim() : '')

/**
 * Turns the response body into JSON lines and attaches the matching schema description to each line.
 *
 * The text of each line is exactly what `JSON.stringify(value, null, 2)` produces. The CodeMirror preview uses the
 * same formatting, so the lines can be matched by index and annotated in place.
 */
export const buildJsonLines = (value, schema, document) => {
  const lines = []

  const pushLine = (text, description) => {
    lines.push({ text, description: description ? collapseText(description) : '' })
  }

  const walk = (current, currentSchema, key, depth, isLast) => {
    const resolved = normalizeSchema(currentSchema, document)
    const description = descriptionOf(resolved)
    const indent = '  '.repeat(depth)
    const prefix = key === null || key === undefined ? '' : `${JSON.stringify(key)}: `
    const comma = isLast ? '' : ','

    if (Array.isArray(current)) {
      if (current.length === 0) {
        pushLine(`${indent}${prefix}[]${comma}`, description)
        return
      }

      pushLine(`${indent}${prefix}[`, description)
      current.forEach((item, index) => {
        const itemSchema = Array.isArray(resolved?.prefixItems) ? resolved.prefixItems[index] : resolved?.items
        walk(item, itemSchema, null, depth + 1, index === current.length - 1)
      })
      pushLine(`${indent}]${comma}`)
      return
    }

    if (isObject(current)) {
      const entries = Object.entries(current)
      if (entries.length === 0) {
        pushLine(`${indent}${prefix}{}${comma}`, description)
        return
      }

      pushLine(`${indent}${prefix}{`, description)
      const properties = isObject(resolved?.properties) ? resolved.properties : {}

      entries.forEach(([entryKey, entryValue], index) => {
        const propertySchema = hasOwn(properties, entryKey)
          ? properties[entryKey]
          : isObject(resolved?.additionalProperties)
            ? resolved.additionalProperties
            : undefined
        walk(entryValue, propertySchema, entryKey, depth + 1, index === entries.length - 1)
      })
      pushLine(`${indent}}${comma}`)
      return
    }

    const valueText = typeof current === 'string' ? JSON.stringify(current) : current === null ? 'null' : String(current)
    pushLine(`${indent}${prefix}${valueText}${comma}`, description)
  }

  walk(value, schema, null, 0, true)
  return lines
}

const ANNOTATION_CLASS = 'scalar-aspnetcore-json-annotation'
const annotationStates = new WeakMap()

/**
 * Adds the response descriptions as comments after the matching lines of the built-in CodeMirror preview.
 *
 * The comments are rendered in an overlay next to the editor content. CodeMirror never adopts them, they are not
 * selectable, and copying the response body keeps the original JSON only.
 */
export const createResponseAnnotationsComponent = ({ runtime, messages }) => {
  const stateOf = (component) => {
    let state = annotationStates.get(component)
    if (!state) {
      state = {
        sectionObserver: undefined,
        contentObserver: undefined,
        resizeObserver: undefined,
        editor: undefined,
        scroller: undefined,
        scrollTargets: [],
        onScroll: undefined,
        overlay: undefined,
        toggle: undefined,
        timer: undefined,
        annotating: false,
        bodyPromise: undefined,
        showDescriptions: readBoolean(STORAGE_KEY_DESCRIPTIONS, true),
      }
      annotationStates.set(component, state)
    }
    return state
  }

  const findEditor = (component) => {
    const anchor = component.$el
    const section = anchor?.parentElement?.closest?.('[role="tabpanel"]') ?? anchor?.parentElement
    return section?.querySelector('.cm-editor') ?? undefined
  }

  const findSection = (component) => {
    const anchor = component.$el
    return anchor?.parentElement?.closest?.('[role="tabpanel"]') ?? anchor?.parentElement
  }

  /**
   * Adds the descriptions toggle in front of the response body's Preview/Raw tabs and keeps it in sync.
   */
  const ensureToggle = (component) => {
    const state = stateOf(component)
    const section = findSection(component)
    if (!section) {
      return
    }

    const existing = section.querySelector('[data-scalar-descriptions-toggle]')
    if (existing) {
      const input = existing.querySelector('input')
      if (input) {
        input.checked = state.showDescriptions
      }
      state.toggle = existing
      return
    }

    const previewButton = [...section.querySelectorAll('button')].find(
      (button) => /^(Preview|预览)$/i.test((button.textContent || '').trim()),
    )
    if (!previewButton) {
      return
    }

    const label = document.createElement('label')
    label.setAttribute('data-scalar-descriptions-toggle', 'true')
    label.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'gap:6px',
      'margin-right:12px',
      'font-size:12px',
      'color:var(--scalar-color-2, #6b6b69)',
      'cursor:pointer',
      'user-select:none',
      'white-space:nowrap',
    ].join(';')

    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = state.showDescriptions
    input.style.cssText = 'margin:0;accent-color:var(--scalar-color-accent, #0b6bcb);cursor:pointer;'
    input.addEventListener('change', () => {
      state.showDescriptions = input.checked
      writeBoolean(STORAGE_KEY_DESCRIPTIONS, input.checked)
      schedule(component)
    })

    const text = document.createElement('span')
    text.textContent = messages.descriptions
    label.append(input, text)

    const tablist = previewButton.closest('[role="tablist"]')
    if (tablist?.parentElement) {
      tablist.parentElement.insertBefore(label, tablist)
    } else {
      previewButton.parentElement?.insertBefore(label, previewButton)
    }

    state.toggle = label
  }

  const clearEditorState = (state) => {
    for (const line of state.editor?.querySelectorAll('.cm-line') ?? []) {
      line.removeAttribute('title')
    }
    state.contentObserver?.disconnect()
    state.contentObserver = undefined
    for (const target of state.scrollTargets ?? []) {
      target.removeEventListener('scroll', state.onScroll)
    }
    state.scrollTargets = []
    state.scroller = undefined
    state.onScroll = undefined
    state.resizeObserver?.disconnect()
    state.resizeObserver = undefined
    state.overlay?.remove()
    state.overlay = undefined
    state.editor = undefined
  }

  const annotate = (component) => {
    const state = stateOf(component)
    ensureToggle(component)

    const clearTitles = () => {
      for (const line of state.editor?.querySelectorAll('.cm-line') ?? []) {
        line.removeAttribute('title')
      }
    }

    if (!state.showDescriptions) {
      clearTitles()
      state.overlay?.remove()
      state.overlay = undefined
      return
    }

    const editor = findEditor(component)

    if (!editor) {
      clearEditorState(state)
      return
    }

    const scroller = editor.querySelector('.cm-scroller')
    const content = editor.querySelector('.cm-content')
    if (!scroller || !content) {
      return
    }

    if (state.editor !== editor) {
      clearEditorState(state)
      state.editor = editor
      state.scroller = scroller
      state.onScroll = () => schedule(component)
      state.scrollTargets = []
      for (let target = scroller; target && target !== document.body; target = target.parentElement) {
        const overflowY = getComputedStyle(target).overflowY
        if (target === scroller || overflowY === 'auto' || overflowY === 'scroll') {
          target.addEventListener('scroll', state.onScroll, { passive: true })
          state.scrollTargets.push(target)
        }
      }
      window.addEventListener('scroll', state.onScroll, { passive: true })
      state.scrollTargets.push(window)
      state.contentObserver = new MutationObserver(() => schedule(component))
      state.contentObserver.observe(content, { childList: true, subtree: true, characterData: true })
      if (typeof ResizeObserver !== 'undefined') {
        state.resizeObserver = new ResizeObserver(() => schedule(component))
        state.resizeObserver.observe(editor)
      }
    }

    if (runtime.bodyValue === undefined) {
      if (state.bodyPromise !== runtime.bodyPromise && runtime.bodyPromise) {
        state.bodyPromise = runtime.bodyPromise
        void runtime.bodyPromise.then(() => schedule(component))
      }
      return
    }

    const operation = runtime.operation ?? component.operation
    const found = operation ? findResponseTypeSchema(operation, runtime.document) : undefined
    if (!found) {
      clearTitles()
      state.overlay?.replaceChildren()
      return
    }

    const modelLines = buildJsonLines(runtime.bodyValue, found.schema, runtime.document)
    const domLines = [...content.querySelectorAll('.cm-line')]
    if (domLines.length === 0) {
      return
    }

    // CodeMirror only renders the visible window of a long body and can scroll in both directions. Match each
    // rendered line by its text instead of requiring one contiguous window of model lines, so comments survive
    // virtualization and scrolling.
    const descriptionsByText = new Map()
    for (const line of modelLines) {
      if (!line.description) {
        continue
      }

      const key = line.text.trimEnd()
      const descriptions = descriptionsByText.get(key)
      if (descriptions) {
        descriptions.push(line.description)
      } else {
        descriptionsByText.set(key, [line.description])
      }
    }

    const usedDescriptions = new Map()

    let overlay = state.overlay
    if (!overlay || !overlay.isConnected || overlay.parentElement !== scroller) {
      overlay = document.createElement('div')
      overlay.className = 'scalar-aspnetcore-json-annotations'
      overlay.style.cssText =
        'position:absolute;top:0;left:0;width:0;height:0;pointer-events:none;user-select:none;-webkit-user-select:none;z-index:5;'
      if (getComputedStyle(scroller).position === 'static') {
        scroller.style.position = 'relative'
      }
      scroller.appendChild(overlay)
      state.overlay = overlay
    }

    overlay.replaceChildren()

    const scrollerRect = scroller.getBoundingClientRect()
    const scrollTop = scroller.scrollTop
    const scrollLeft = scroller.scrollLeft

    for (const line of domLines) {
      line.removeAttribute('title')
    }

    for (let lineIndex = 0; lineIndex < domLines.length; lineIndex += 1) {
      const line = domLines[lineIndex]
      const key = line.textContent.trimEnd()
      const descriptions = descriptionsByText.get(key)
      if (!descriptions) {
        continue
      }

      const used = usedDescriptions.get(key) ?? 0
      const description = descriptions[Math.min(used, descriptions.length - 1)]
      usedDescriptions.set(key, used + 1)
      if (!description) {
        continue
      }

      line.title = description

      const range = document.createRange()
      range.selectNodeContents(line)
      const rects = [...range.getClientRects()]
      const rect = rects[rects.length - 1] ?? line.getBoundingClientRect()
      const lineStyle = getComputedStyle(line)
      const lineHeight = Number.parseFloat(lineStyle.lineHeight) || rect.height
      const top = rect.top - scrollerRect.top + scrollTop
      const textRight = rect.right - scrollerRect.left + scrollLeft
      const left = textRight + 12
      const available = scroller.clientWidth - textRight - 12

      // There is no room for an inline comment. The full description remains available as the line's title.
      if (available < 24) {
        continue
      }

      const label = document.createElement('span')
      label.className = ANNOTATION_CLASS
      label.dataset.lineIndex = String(lineIndex)
      label.textContent = `// ${description}`
      label.title = description
      label.style.cssText = [
        'position:absolute',
        `top:${top}px`,
        `left:${left}px`,
        `max-width:${available}px`,
        `line-height:${lineHeight}px`,
        'display:inline-block',
        'overflow:hidden',
        'text-overflow:ellipsis',
        'white-space:nowrap',
        'vertical-align:top',
        'color:var(--scalar-color-3, #888)',
        `font-family:${lineStyle.fontFamily}`,
        `font-size:${lineStyle.fontSize}`,
        'cursor:default',
        'pointer-events:auto',
        'user-select:none',
        '-webkit-user-select:none',
      ].join(';')
      overlay.appendChild(label)
    }
  }

  const schedule = (component) => {
    const state = stateOf(component)
    window.clearTimeout(state.timer)
    state.timer = window.setTimeout(() => {
      if (state.annotating) {
        return
      }
      state.annotating = true
      try {
        annotate(component)
      } finally {
        state.annotating = false
      }
    }, 80)
  }

  return {
    name: 'ScalarAspNetCoreResponseAnnotations',
    props: ['operation'],
    render() {
      return null
    },
    mounted() {
      const state = stateOf(this)
      const anchor = this.$el
      const section = anchor?.parentElement?.closest?.('[role="tabpanel"]') ?? anchor?.parentElement
      if (section) {
        state.sectionObserver = new MutationObserver((mutations) => {
          // Rebuilding the overlay must not schedule another pass.
          if (
            state.overlay &&
            mutations.every(
              (mutation) => mutation.target === state.overlay || state.overlay.contains(mutation.target),
            )
          ) {
            return
          }

          schedule(this)
        })
        state.sectionObserver.observe(section, { childList: true, subtree: true })
      }
      schedule(this)
    },
    updated() {
      schedule(this)
    },
    beforeUnmount() {
      const state = annotationStates.get(this)
      state?.sectionObserver?.disconnect()
      state?.toggle?.remove()
      if (state) {
        clearEditorState(state)
      }
      window.clearTimeout(state?.timer)
      annotationStates.delete(this)
    },
  }
}

// ---------------------------------------------------------------------------
// Response type model
// ---------------------------------------------------------------------------

/** Turns an arbitrary schema name into a PascalCase identifier. */
const stripAssemblyMetadata = (value) =>
  String(value ?? '').replace(/,\s*(Version|Culture|PublicKeyToken)=[^,\]]+/gi, '')

const splitGenericType = (value) => {
  const start = value.indexOf('<')
  if (start === -1) {
    return { base: value, arguments: [] }
  }

  let depth = 0
  let end = -1
  for (let index = start; index < value.length; index += 1) {
    if (value[index] === '<') {
      depth += 1
    } else if (value[index] === '>') {
      depth -= 1
      if (depth === 0) {
        end = index
        break
      }
    }
  }

  if (end === -1) {
    return { base: value, arguments: [] }
  }

  const body = value.slice(start + 1, end)
  const argumentsList = []
  let argumentDepth = 0
  let current = ''
  for (const character of body) {
    if (character === '<') {
      argumentDepth += 1
    } else if (character === '>') {
      argumentDepth -= 1
    }

    if (character === ',' && argumentDepth === 0) {
      argumentsList.push(current.trim())
      current = ''
    } else {
      current += character
    }
  }
  if (current.trim()) {
    argumentsList.push(current.trim())
  }

  return { base: value.slice(0, start), arguments: argumentsList }
}

const simpleTypeSegment = (value) => {
  const segment = String(value ?? '')
    .split(/[.+/]/)
    .filter(Boolean)
    .pop()
  return sanitizeTypeName(String(segment ?? '').replace(/`\d+/g, ''))
}

/**
 * Turns a Swashbuckle component key into a readable type name. Assembly qualification and collection wrappers are
 * display details, not part of the response contract, so they are removed while $ref resolution keeps the original key.
 */
const displayTypeName = (value) => {
  const key = stripAssemblyMetadata(value)
    .replace(/\[\[/g, '<')
    .replace(/\]\]/g, '>')
    .replace(/[\[\]]/g, '')
  const { base, arguments: argumentsList } = splitGenericType(key)
  const baseName = simpleTypeSegment(base)
  const collectionNames = new Set([
    'List',
    'IList',
    'IEnumerable',
    'ICollection',
    'Collection',
    'HashSet',
    'ReadOnlyCollection',
    'Task',
    'Nullable',
  ])

  if (argumentsList.length === 1 && collectionNames.has(baseName)) {
    return displayTypeName(argumentsList[0])
  }

  if (argumentsList.length === 0) {
    return baseName
  }

  return `${baseName}Of${argumentsList.map(displayTypeName).join('And')}`
}

const sanitizeTypeName = (value, fallback = 'Response') => {
  const parts = String(value ?? '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const name = parts.map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`).join('')

  if (!name) {
    return fallback
  }

  return /^[0-9]/.test(name) ? `T${name}` : name
}

const toPascalCase = (value) => sanitizeTypeName(value, 'Field')

const toSnakeCase = (value) =>
  String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase()

const isIdentifier = (value) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value)

/** Returns the schema name of a `$ref`, if the node is a reference. */
const refNameOf = (node) => {
  if (!isObject(node) || typeof node.$ref !== 'string') {
    return undefined
  }

  const segment = node.$ref.split('/').filter(Boolean).pop()
  if (!segment) {
    return undefined
  }

  let decoded = segment
  try {
    decoded = decodeURIComponent(segment)
  } catch {
    // Keep the raw segment when it is not percent-encoded.
  }

  return displayTypeName(decoded)
}

/** Returns the reference string when a union has exactly one reference branch, as in `oneOf: [null, $ref]`. */
const singleRefStringOf = (node) => {
  if (!isObject(node)) {
    return undefined
  }

  for (const keyword of ['oneOf', 'anyOf']) {
    if (!Array.isArray(node[keyword])) {
      continue
    }

    const references = node[keyword].filter((branch) => isObject(branch) && typeof branch.$ref === 'string')
    if (references.length === 1) {
      return references[0].$ref
    }
  }

  return undefined
}

/** Returns the referenced type name when a union has exactly one reference branch, as in `oneOf: [null, $ref]`. */
const singleRefNameOf = (node) => {
  const reference = singleRefStringOf(node)
  return reference ? refNameOf({ $ref: reference }) : undefined
}

/** Picks the type that best describes the value when .NET emits a type union such as `["integer", "string"]`. */
const preferPrimitiveType = (type) => {
  if (typeof type === 'string') {
    return type
  }
  if (!Array.isArray(type)) {
    return undefined
  }

  const nonNull = type.filter((candidate) => candidate !== 'null')
  return nonNull.find((candidate) => candidate === 'integer' || candidate === 'number') ?? nonNull[0]
}

const primitiveNameOf = (schema) => {  const type = preferPrimitiveType(schema?.type)

  switch (type) {
    case 'integer':
      return 'integer'
    case 'number':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'string':
      return 'string'
    case 'null':
      return 'null'
    default:
      if (Array.isArray(schema?.enum) && schema.enum.length > 0) {
        return typeof schema.enum[0] === 'number' ? 'number' : 'string'
      }
      return 'unknown'
  }
}

/**
 * Builds a language-neutral type model for a response schema.
 *
 * Every object becomes a named definition, so the printers can share nested types, handle recursive references,
 * and keep the generated code readable.
 */
export const buildTypeModel = (schema, document, options = {}) => {
  const definitions = new Map()
  const owners = new Map()

  const uniqueName = (name, node) => {
    const owner = refNameOf(node) ?? name
    const existing = owners.get(name)

    if (!existing || existing === owner) {
      owners.set(name, owner)
      return name
    }

    let index = 2
    while (owners.has(`${name}${index}`)) {
      index += 1
    }
    const unique = `${name}${index}`
    owners.set(unique, owner)
    return unique
  }

  const typeOf = (node, hint, depth = 0, isRoot = false) => {
    if (depth > 12) {
      return { kind: 'primitive', name: 'unknown' }
    }

    const refName = isRoot ? undefined : (refNameOf(node) ?? singleRefNameOf(node))
    const resolved = normalizeSchema(node, document)
    if (!resolved) {
      return { kind: 'primitive', name: 'unknown' }
    }

    const nullable =
      Boolean(resolved.nullable) || (Array.isArray(resolved.type) && resolved.type.includes('null'))

    if (resolved.type === 'array' || resolved.items || Array.isArray(resolved.prefixItems)) {
      const items = Array.isArray(resolved.prefixItems) ? resolved.prefixItems[0] : resolved.items
      return { kind: 'array', items: typeOf(items, `${hint}Item`, depth + 1), nullable }
    }

    // A schema with additional properties and no named properties is a dictionary, not a struct.
    if (resolved.additionalProperties && !isObject(resolved.properties)) {
      const values = isObject(resolved.additionalProperties) ? resolved.additionalProperties : undefined
      return {
        kind: 'map',
        values: values ? typeOf(values, `${hint}Value`, depth + 1) : { kind: 'primitive', name: 'string' },
        nullable,
      }
    }

    if (isObject(resolved.properties) || resolved.type === 'object') {
      const reference = ensureObject(refName ?? hint, node, depth)
      return nullable ? { ...reference, nullable } : reference
    }

    return { kind: 'primitive', name: primitiveNameOf(resolved), format: resolved.format, nullable }
  }

  const ensureObject = (name, node, depth) => {
    const safeName = uniqueName(name, node)
    if (definitions.has(safeName)) {
      return { kind: 'ref', name: safeName }
    }

    const definition = { kind: 'object', name: safeName, properties: [] }
    definitions.set(safeName, definition)

    const resolved = normalizeSchema(node, document)

    // Prefer the referenced schema's own description: a property may annotate the reference, but that text belongs to
    // the property, not to the type it points at.
    const reference = typeof node?.$ref === 'string' ? node.$ref : singleRefStringOf(node)
    const referencedDescription = reference ? descriptionOf(resolveNode({ $ref: reference }, document)) : ''
    definition.description = referencedDescription || descriptionOf(resolved)

    const required = new Set(Array.isArray(resolved?.required) ? resolved.required : [])
    const properties = isObject(resolved?.properties) ? resolved.properties : {}

    for (const [propertyName, propertySchema] of Object.entries(properties)) {
      const propertyResolved = normalizeSchema(propertySchema, document)
      const propertyNullable =
        Boolean(propertyResolved?.nullable) ||
        (Array.isArray(propertyResolved?.type) && propertyResolved.type.includes('null'))

      definition.properties.push({
        name: propertyName,
        required: required.has(propertyName),
        nullable: propertyNullable,
        description: descriptionOf(propertyResolved),
        deprecated: propertyResolved?.deprecated === true,
        readOnly: propertyResolved?.readOnly === true,
        enumValues: Array.isArray(propertyResolved?.enum) ? propertyResolved.enum : undefined,
        type: typeOf(propertySchema, `${safeName}${sanitizeTypeName(propertyName, 'Field')}`, depth + 1),
      })
    }

    return { kind: 'ref', name: safeName }
  }

  const rootName = sanitizeTypeName(
    options.rootName ?? refNameOf(schema) ?? normalizeSchema(schema, document)?.title ?? 'Response',
  )
  const root = typeOf(schema, rootName, 0, true)

  return {
    root,
    defs: [...definitions.values()],
    rootName: root.kind === 'ref' ? root.name : rootName,
  }
}

/**
 * Finds the schema that a request example would display for its response.
 */
export const findResponseTypeSchema = (operation, document) => {
  const responses = operation?.responses
  if (!isObject(responses)) {
    return undefined
  }

  const statuses = Object.keys(responses)
  const status = statuses.includes('200')
    ? '200'
    : (statuses.find((candidate) => /^2\d\d$/.test(candidate)) ?? (statuses.includes('default') ? 'default' : statuses[0]))

  const response = resolveNode(responses[status], document)
  const content = response?.content
  if (!isObject(content)) {
    return undefined
  }

  const contentType = Object.keys(content).find((candidate) => candidate.toLowerCase().includes('json')) ?? Object.keys(content)[0]
  const schema = content[contentType]?.schema

  return schema ? { schema, status, contentType } : undefined
}

/** Builds a small example value from a schema, used for languages without a type system. */
export const buildSchemaExample = (schema, document, depth = 0) => {
  if (depth > 6) {
    return null
  }

  const resolved = normalizeSchema(schema, document)
  if (!resolved) {
    return null
  }

  if (Array.isArray(resolved.examples) && resolved.examples.length > 0) {
    return resolved.examples[0]
  }
  if (hasOwn(resolved, 'example')) {
    return resolved.example
  }
  if (hasOwn(resolved, 'default')) {
    return resolved.default
  }
  if (Array.isArray(resolved.enum) && resolved.enum.length > 0) {
    return resolved.enum[0]
  }

  const type = preferPrimitiveType(resolved.type)

  if (type === 'array' || resolved.items) {
    return [buildSchemaExample(resolved.items, document, depth + 1)]
  }

  if (isObject(resolved.properties)) {
    return Object.fromEntries(
      Object.entries(resolved.properties).map(([key, property]) => [key, buildSchemaExample(property, document, depth + 1)]),
    )
  }

  if (resolved.additionalProperties && isObject(resolved.additionalProperties)) {
    return { key: buildSchemaExample(resolved.additionalProperties, document, depth + 1) }
  }

  switch (type) {
    case 'integer':
      return 0
    case 'number':
      return 0.0
    case 'boolean':
      return false
    case 'string':
      return resolved.format === 'date-time' ? '2024-01-01T00:00:00+00:00' : 'string'
    default:
      return null
  }
}

// ---------------------------------------------------------------------------
// Type printers
// ---------------------------------------------------------------------------

const LANGUAGE_LABELS = {
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  csharp: 'C#',
  fsharp: 'F#',
  c: 'C',
  clojure: 'Clojure',
  dart: 'Dart',
  go: 'Go',
  java: 'Java',
  julia: 'Julia',
  kotlin: 'Kotlin',
  objectivec: 'Objective-C',
  ocaml: 'OCaml',
  php: 'PHP',
  powershell: 'PowerShell',
  python: 'Python',
  r: 'R',
  ruby: 'Ruby',
  rust: 'Rust',
  swift: 'Swift',
  http: 'HTTP',
  json: 'JSON',
}

// Mirrors the client picker of the request code snippet: Scalar ships 22 targets and 42 clients. Keep this order and
// the client titles in sync with packages/snippetz/src/clients.ts.
const SNIPPET_CLIENT_GROUPS = [
  { key: 'c', label: 'C', language: 'c', clients: ['Libcurl'] },
  { key: 'csharp', label: 'C#', language: 'csharp', clients: ['HttpClient', 'RestSharp'] },
  { key: 'clojure', label: 'Clojure', language: 'clojure', clients: ['clj-http'] },
  { key: 'dart', label: 'Dart', language: 'dart', clients: ['Http'] },
  { key: 'fsharp', label: 'F#', language: 'fsharp', clients: ['HttpClient'] },
  { key: 'go', label: 'Go', language: 'go', clients: ['NewRequest'] },
  { key: 'http', label: 'HTTP', language: 'http', clients: ['HTTP/1.1'] },
  {
    key: 'java',
    label: 'Java',
    language: 'java',
    clients: ['AsyncHttp', 'java.net.http', 'OkHttp', 'Unirest'],
  },
  {
    key: 'js',
    label: 'JavaScript',
    language: 'javascript',
    clients: ['Fetch', 'Axios', 'ofetch', 'jQuery', 'XHR'],
  },
  { key: 'julia', label: 'Julia', language: 'julia', clients: ['HTTP.jl'] },
  { key: 'kotlin', label: 'Kotlin', language: 'kotlin', clients: ['OkHttp'] },
  { key: 'node', label: 'Node.js', language: 'javascript', clients: ['Fetch', 'Axios', 'ofetch', 'undici'] },
  { key: 'objc', label: 'Objective-C', language: 'objectivec', clients: ['NSURLSession'] },
  { key: 'ocaml', label: 'OCaml', language: 'ocaml', clients: ['Cohttp'] },
  { key: 'php', label: 'PHP', language: 'php', clients: ['cURL', 'Guzzle', 'Laravel HTTP Client'] },
  {
    key: 'powershell',
    label: 'PowerShell',
    language: 'powershell',
    clients: ['Invoke-WebRequest', 'Invoke-RestMethod'],
  },
  {
    key: 'python',
    label: 'Python',
    language: 'python',
    clients: ['http.client', 'Requests', 'aiohttp', 'HTTPX (Sync)', 'HTTPX (Async)'],
  },
  { key: 'r', label: 'R', language: 'r', clients: ['httr2'] },
  { key: 'ruby', label: 'Ruby', language: 'ruby', clients: ['net::http'] },
  { key: 'rust', label: 'Rust', language: 'rust', clients: ['reqwest'] },
  { key: 'shell', label: 'Shell', language: 'http', clients: ['Curl', 'Wget', 'HTTPie'] },
  { key: 'swift', label: 'Swift', language: 'swift', clients: ['NSURLSession'] },
]

const collapseText = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()

const escapeBlockComment = (value) => collapseText(value).replace(/\*\//g, '*\\/')

const describePropertyText = (property) => {
  const parts = []

  if (property.description) {
    parts.push(collapseText(property.description))
  }
  if (property.enumValues?.length) {
    parts.push(`Values: ${property.enumValues.join(' | ')}`)
  }
  if (property.deprecated) {
    parts.push('Deprecated.')
  }

  return parts.join(' ')
}

const indentLines = (lines, spaces) => lines.map((line) => (line ? `${' '.repeat(spaces)}${line}` : line))

const tsType = (type) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array'
        ? `Array<${tsType(type.items)}>`
        : type.kind === 'map'
          ? `Record<string, ${tsType(type.values)}>`
          : ({ string: 'string', integer: 'number', number: 'number', boolean: 'boolean', null: 'null' })[type.name] ??
            'unknown'

  return type.nullable ? `${base} | null` : base
}

const printTypeScript = (model) => {
  const lines = []

  for (const definition of model.defs) {
    lines.push(...(definition.description ? [`/** ${escapeBlockComment(definition.description)} */`] : []))
    lines.push(`export interface ${definition.name} {`)

    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`  /** ${escapeBlockComment(description)} */`)
      }
      const name = isIdentifier(property.name) ? property.name : JSON.stringify(property.name)
      lines.push(`  ${name}${property.required ? '' : '?'}: ${tsType(property.type)}`)
    }

    lines.push('}', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`export type ${model.rootName} = ${tsType(model.root)}`)
  }

  return lines.join('\n').trim()
}

const csharpPrimitive = (type) => {
  switch (type.name) {
    case 'string':
      return 'string'
    case 'integer':
      return type.format === 'int64' ? 'long' : 'int'
    case 'number':
      return 'double'
    case 'boolean':
      return 'bool'
    case 'null':
      return 'object'
    default:
      return 'JsonElement'
  }
}

const csharpType = (type) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array'
        ? `List<${csharpType({ ...type.items, nullable: false })}>`
        : type.kind === 'map'
          ? `Dictionary<string, ${csharpType({ ...type.values, nullable: false })}>`
          : csharpPrimitive(type)

  return type.nullable ? `${base}?` : base
}

const printCSharp = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`/// <summary>${escapeBlockComment(definition.description)}</summary>`)
    }
    lines.push(`public sealed class ${definition.name}`, '{')

    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    /// <summary>${escapeBlockComment(description)}</summary>`)
      }
      lines.push(`    [JsonPropertyName(${JSON.stringify(property.name)})]`)
      const type = csharpType({ ...property.type, nullable: property.type.nullable || property.nullable || !property.required })
      const modifier = property.required ? 'required ' : ''
      lines.push(`    public ${modifier}${type} ${toPascalCase(property.name)} { get; init; }`, '')
    }

    lines.push('}', '')
  }

  if (model.root.kind !== 'ref') {
    if (model.root.kind === 'array') {
      lines.push(`public sealed class ${model.rootName} : List<${csharpType({ ...model.root.items, nullable: false })}> { }`)
    } else if (model.root.kind === 'map') {
      lines.push(`public sealed class ${model.rootName} : Dictionary<string, ${csharpType({ ...model.root.values, nullable: false })}> { }`)
    } else {
      lines.push(`public sealed record ${model.rootName}(${csharpType(model.root)} Value);`)
    }
  }

  const body = lines.join('\n')
  const usings = ['using System.Text.Json.Serialization;']

  if (body.includes('List<') || body.includes('Dictionary<')) {
    usings.unshift('using System.Collections.Generic;')
  }
  if (body.includes('JsonElement')) {
    usings.push('using System.Text.Json;')
  }

  return [...usings, '', body].join('\n').trim()
}

const javaPrimitive = (type, boxed) => {
  switch (type.name) {
    case 'string':
      return 'String'
    case 'integer':
      return boxed ? 'Integer' : 'int'
    case 'number':
      return boxed ? 'Double' : 'double'
    case 'boolean':
      return boxed ? 'Boolean' : 'boolean'
    default:
      return 'Object'
  }
}

const javaType = (type, boxed = false) => {
  if (type.kind === 'ref') {
    return type.name
  }
  if (type.kind === 'array') {
    return `List<${javaType({ ...type.items, nullable: true }, true)}>`
  }
  if (type.kind === 'map') {
    return `Map<String, ${javaType({ ...type.values, nullable: true }, true)}>`
  }

  return javaPrimitive(type, boxed || type.nullable)
}

const printJava = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`/** ${escapeBlockComment(definition.description)} */`)
    }
    lines.push(`public record ${definition.name}(`)
    definition.properties.forEach((property, index) => {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    /** ${escapeBlockComment(description)} */`)
      }
      const type = javaType({ ...property.type, nullable: property.nullable || !property.required }, !property.required)
      const separator = index === definition.properties.length - 1 ? '' : ','
      lines.push(`    ${type} ${property.name}${separator}`)
    })
    lines.push(') {}', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`public record ${model.rootName}(${javaType({ ...model.root, nullable: true }, true)} value) {}`)
  }

  const body = lines.join('\n')
  const imports = []
  if (body.includes('List<')) {
    imports.push('import java.util.List;')
  }
  if (body.includes('Map<')) {
    imports.push('import java.util.Map;')
  }

  return [...(imports.length ? [...imports, ''] : []), body].join('\n').trim()
}

const pythonType = (type) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array'
        ? `list[${pythonType(type.items)}]`
        : type.kind === 'map'
          ? `dict[str, ${pythonType(type.values)}]`
          : ({ string: 'str', integer: 'int', number: 'float', boolean: 'bool', null: 'None' })[type.name] ?? 'Any'

  return type.nullable ? `${base} | None` : base
}

const printPython = (model) => {
  const lines = ['from typing import Any, NotRequired, TypedDict', '']

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`# ${collapseText(definition.description)}`)
    }
    lines.push(`class ${definition.name}(TypedDict):`)
    if (definition.properties.length === 0) {
      lines.push('    pass')
    }
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    # ${collapseText(description)}`)
      }
      if (!isIdentifier(property.name)) {
        lines.push(`    # Skipped ${JSON.stringify(property.name)}: not a valid Python identifier.`)
        continue
      }
      const type = property.required
        ? pythonType(property.type)
        : `NotRequired[${pythonType({ ...property.type, nullable: property.type.nullable || property.nullable || !property.required })}]`
      lines.push(`    ${property.name}: ${type}`)
    }
    lines.push('', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`${model.rootName} = ${pythonType({ ...model.root, nullable: false })}`)
  }

  return lines.join('\n').trim()
}

const phpPrimitive = (type) => {
  switch (type.name) {
    case 'string':
      return 'string'
    case 'integer':
      return 'int'
    case 'number':
      return 'float'
    case 'boolean':
      return 'bool'
    default:
      return 'mixed'
  }
}

const phpType = (type) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array' || type.kind === 'map'
        ? 'array'
        : phpPrimitive(type)

  return type.nullable ? `?${base}` : base
}

const printPhp = (model) => {
  const lines = ['<?php', '']

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`/** ${escapeBlockComment(definition.description)} */`)
    }
    lines.push(`final class ${definition.name}`, '{')
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    /** ${escapeBlockComment(description)} */`)
      }
      const type = phpType({ ...property.type, nullable: property.type.nullable || property.nullable || !property.required })
      const defaultValue = property.required ? '' : ' = null'
      lines.push(`    public ${type} $${property.name}${defaultValue};`, '')
    }
    if (definition.properties.length > 0) {
      lines.pop()
    }
    lines.push('}', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`final class ${model.rootName}`, '{', `    public ${phpType({ ...model.root, nullable: true })} $value;`, '}')
  }

  return lines.join('\n').trim()
}

const goPrimitive = (type) => {
  switch (type.name) {
    case 'string':
      return 'string'
    case 'integer':
      return type.format === 'int64' ? 'int64' : 'int'
    case 'number':
      return 'float64'
    case 'boolean':
      return 'bool'
    default:
      return 'any'
  }
}

const goType = (type, optional) => {
  if (type.kind === 'ref') {
    return type.nullable || optional ? `*${type.name}` : type.name
  }
  if (type.kind === 'array') {
    return `[]${goType({ ...type.items, nullable: false }, false)}`
  }
  if (type.kind === 'map') {
    return `map[string]${goType({ ...type.values, nullable: false }, false)}`
  }

  const base = goPrimitive(type)
  return type.nullable || optional ? `*${base}` : base
}

const printGo = (model) => {
  const lines = []

  for (const definition of model.defs) {
    const description = collapseText(definition.description)
    lines.push(`// ${definition.name} ${description}`.trimEnd())
    lines.push(`type ${definition.name} struct {`)
    for (const property of definition.properties) {
      const propertyDescription = describePropertyText(property)
      if (propertyDescription) {
        lines.push(`\t// ${collapseText(propertyDescription)}`)
      }
      const tag = `json:"${property.name}${property.required ? '' : ',omitempty'}"`
      lines.push(`\t${toPascalCase(property.name)} ${goType(property.type, !property.required)} \`${tag}\``)
    }
    lines.push('}', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`type ${model.rootName} ${goType({ ...model.root, nullable: false }, false)}`)
  }

  return lines.join('\n').trim()
}

const rustPrimitive = (type) => {
  switch (type.name) {
    case 'string':
      return 'String'
    case 'integer':
      return type.format === 'int64' ? 'i64' : 'i32'
    case 'number':
      return 'f64'
    case 'boolean':
      return 'bool'
    default:
      return 'serde_json::Value'
  }
}

const rustType = (type, optional) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array'
        ? `Vec<${rustType({ ...type.items, nullable: false }, false)}>`
        : type.kind === 'map'
          ? `std::collections::HashMap<String, ${rustType({ ...type.values, nullable: false }, false)}>`
          : rustPrimitive(type)

  return type.nullable || optional ? `Option<${base}>` : base
}

const printRust = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`/// ${collapseText(definition.description)}`)
    }
    lines.push('#[derive(Debug, Clone, Serialize, Deserialize)]')
    lines.push(`pub struct ${definition.name} {`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    /// ${collapseText(description)}`)
      }
      if (property.name !== toSnakeCase(property.name)) {
        lines.push(`    #[serde(rename = "${property.name.replace(/"/g, '\\"')}")]`)
      }
      if (!property.required) {
        lines.push(`    #[serde(default, skip_serializing_if = "Option::is_none")]`)
      }
      lines.push(`    pub ${toSnakeCase(property.name) || 'value'}: ${rustType(property.type, !property.required)},`)
    }
    lines.push('}', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`pub type ${model.rootName} = ${rustType({ ...model.root, nullable: false }, false)};`)
  }

  const body = lines.join('\n')
  const header = body.includes('serde_json::Value')
    ? 'use serde::{Deserialize, Serialize};\nuse serde_json::Value;'
    : 'use serde::{Deserialize, Serialize};'

  return `${header}\n\n${body}`.trim()
}

const swiftPrimitive = (type) => {
  switch (type.name) {
    case 'string':
      return 'String'
    case 'integer':
      return type.format === 'int64' ? 'Int64' : 'Int'
    case 'number':
      return 'Double'
    case 'boolean':
      return 'Bool'
    default:
      return 'Any'
  }
}

const swiftType = (type) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array'
        ? `[${swiftType({ ...type.items, nullable: false })}]`
        : type.kind === 'map'
          ? `[String: ${swiftType({ ...type.values, nullable: false })}]`
          : swiftPrimitive(type)

  return type.nullable ? `${base}?` : base
}

const printSwift = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`/// ${collapseText(definition.description)}`)
    }
    lines.push(`public struct ${definition.name}: Codable {`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    /// ${collapseText(description)}`)
      }
      lines.push(`    public let ${property.name}: ${swiftType({ ...property.type, nullable: property.type.nullable || !property.required })}`)
    }
    lines.push('}', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`public typealias ${model.rootName} = ${swiftType({ ...model.root, nullable: false })}`)
  }

  return lines.join('\n').trim()
}

const kotlinPrimitive = (type) => {
  switch (type.name) {
    case 'string':
      return 'String'
    case 'integer':
      return type.format === 'int64' ? 'Long' : 'Int'
    case 'number':
      return 'Double'
    case 'boolean':
      return 'Boolean'
    default:
      return 'Any'
  }
}

const kotlinType = (type) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array'
        ? `List<${kotlinType({ ...type.items, nullable: false })}>`
        : type.kind === 'map'
          ? `Map<String, ${kotlinType({ ...type.values, nullable: false })}>`
          : kotlinPrimitive(type)

  return type.nullable ? `${base}?` : base
}

const printKotlin = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`/** ${escapeBlockComment(definition.description)} */`)
    }

    // A data class needs at least one constructor property, so empty schemas become a plain class.
    if (definition.properties.length === 0) {
      lines.push(`class ${definition.name}`, '')
      continue
    }

    lines.push(`data class ${definition.name}(`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    /** ${escapeBlockComment(description)} */`)
      }
      const type = kotlinType({ ...property.type, nullable: property.type.nullable || property.nullable || !property.required })
      lines.push(`    val ${property.name}: ${type}${property.required ? '' : ' = null'},`)
    }
    lines.push(')', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`typealias ${model.rootName} = ${kotlinType({ ...model.root, nullable: false })}`)
  }

  return lines.join('\n').trim()
}

const dartPrimitive = (type) => {
  switch (type.name) {
    case 'string':
      return 'String'
    case 'integer':
      return 'int'
    case 'number':
      return 'double'
    case 'boolean':
      return 'bool'
    default:
      return 'dynamic'
  }
}

const dartType = (type) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array'
        ? `List<${dartType({ ...type.items, nullable: false })}>`
        : type.kind === 'map'
          ? `Map<String, ${dartType({ ...type.values, nullable: false })}>`
          : dartPrimitive(type)

  return type.nullable ? `${base}?` : base
}

const printDart = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`/// ${collapseText(definition.description)}`)
    }
    lines.push(`class ${definition.name} {`)

    const constructorArguments = definition.properties.map((property) =>
      property.required ? `required this.${property.name}` : `this.${property.name}`,
    )
    lines.push(`  ${definition.name}({${constructorArguments.join(', ')}});`, '')

    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`  /// ${collapseText(description)}`)
      }
      lines.push(`  final ${dartType({ ...property.type, nullable: property.type.nullable || !property.required })} ${property.name};`, '')
    }

    if (definition.properties.length > 0) {
      lines.pop()
    }
    lines.push('}', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`typedef ${model.rootName} = ${dartType({ ...model.root, nullable: false })};`)
  }

  return lines.join('\n').trim()
}

const cType = (type) => {
  if (type.kind === 'ref') {
    return `${type.name} *`
  }
  if (type.kind === 'array') {
    return `${cType(type.items)} *`
  }
  if (type.kind === 'map') {
    return 'char *'
  }

  const base =
    { string: 'char *', integer: 'int', number: 'double', boolean: 'bool', null: 'void *' }[type.name] ?? 'void *'
  return type.nullable && !base.endsWith('*') ? `${base} *` : base
}

const printC = (model) => {
  const lines = []

  for (const definition of model.defs) {
    lines.push(`typedef struct ${definition.name} ${definition.name};`)
  }
  if (lines.length > 0) {
    lines.push('')
  }

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`/* ${escapeBlockComment(definition.description)} */`)
    }
    lines.push(`struct ${definition.name} {`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    /* ${escapeBlockComment(description)} */`)
      }
      lines.push(`    ${cType(property.type)} ${toSnakeCase(property.name)};`)
    }
    lines.push('};', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`typedef ${cType(model.root)} ${model.rootName};`)
  }

  return lines.join('\n').trim()
}

const printClojure = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`;; ${collapseText(definition.description)}`)
    }
    lines.push(`(defrecord ${definition.name}`)
    lines.push('  [')
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      lines.push(`   ${property.name}${description ? ` ; ${collapseText(description)}` : ''}`)
    }
    lines.push('  ])', '')
  }

  return lines.join('\n').trim()
}

const fsharpType = (type) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array'
        ? `list<${fsharpType({ ...type.items, nullable: false })}>`
        : type.kind === 'map'
          ? `Map<string, ${fsharpType({ ...type.values, nullable: false })}>`
          : ({ string: 'string', integer: 'int', number: 'float', boolean: 'bool', null: 'obj' })[type.name] ?? 'obj'

  return type.nullable ? `option<${base}>` : base
}

const printFSharp = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`/// ${collapseText(definition.description)}`)
    }
    lines.push(`type ${definition.name} = {`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    /// ${collapseText(description)}`)
      }
      const type = fsharpType({ ...property.type, nullable: property.type.nullable || !property.required })
      lines.push(`    ${toPascalCase(property.name)}: ${type}`)
    }
    lines.push('}', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push(`type ${model.rootName} = ${fsharpType({ ...model.root, nullable: false })}`)
  }

  return lines.join('\n').trim()
}

const jsdocType = (type) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array'
        ? `${jsdocType(type.items)}[]`
        : type.kind === 'map'
          ? `Object.<string, ${jsdocType(type.values)}>`
          : ({ string: 'string', integer: 'number', number: 'number', boolean: 'boolean', null: 'null' })[type.name] ?? '*'

  return type.nullable ? `?${base}` : base
}

const printJavaScript = (model) => {
  const lines = []

  for (const definition of model.defs) {
    lines.push('/**')
    if (definition.description) {
      lines.push(` * ${collapseText(definition.description)}`)
    }
    lines.push(` * @typedef {Object} ${definition.name}`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      const name = property.required ? property.name : `[${property.name}]`
      lines.push(` * @property {${jsdocType(property.type)}} ${name}${description ? ` - ${collapseText(description)}` : ''}`)
    }
    lines.push(' */', '')
  }

  if (model.root.kind !== 'ref') {
    lines.push('/**')
    lines.push(` * @typedef {${jsdocType({ ...model.root, nullable: false })}} ${model.rootName}`)
    lines.push(' */')
  }

  return lines.join('\n').trim()
}

const juliaType = (type) => {
  const base =
    type.kind === 'ref'
      ? type.name
      : type.kind === 'array'
        ? `Vector{${juliaType({ ...type.items, nullable: false })}}`
        : type.kind === 'map'
          ? `Dict{String, ${juliaType({ ...type.values, nullable: false })}}`
          : ({ string: 'String', integer: 'Int64', number: 'Float64', boolean: 'Bool', null: 'Nothing' })[type.name] ?? 'Any'

  return type.nullable ? `Union{Nothing, ${base}}` : base
}

const printJulia = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`# ${collapseText(definition.description)}`)
    }
    lines.push(`struct ${definition.name}`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    # ${collapseText(description)}`)
      }
      lines.push(`    ${toSnakeCase(property.name)}::${juliaType(property.type)}`)
    }
    lines.push('end', '')
  }

  return lines.join('\n').trim()
}

const objcType = (type) => {
  if (type.kind === 'ref') {
    return `${type.name} *`
  }
  if (type.kind === 'array') {
    return `NSArray<${objcType(type.items)}> *`
  }
  if (type.kind === 'map') {
    return `NSDictionary<NSString *, ${objcType(type.values)}> *`
  }

  return { string: 'NSString *', integer: 'NSInteger', number: 'double', boolean: 'BOOL', null: 'id' }[type.name] ?? 'id'
}

const printObjectiveC = (model) => {
  const lines = []

  for (const definition of model.defs) {
    lines.push(`@class ${definition.name};`)
  }
  if (lines.length > 0) {
    lines.push('')
  }

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`/// ${collapseText(definition.description)}`)
    }
    lines.push(`@interface ${definition.name} : NSObject`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`/// ${collapseText(description)}`)
      }
      const type = objcType(property.type)
      const nullable = property.type.nullable || !property.required ? ', nullable' : ''
      const attribute = type.endsWith('*') ? 'copy' : 'assign'
      lines.push(`@property (nonatomic, ${attribute}${nullable}) ${type} ${property.name};`)
    }
    lines.push('@end', '')
  }

  return lines.join('\n').trim()
}

const ocamlType = (type) => {
  const base =
    type.kind === 'ref'
      ? toSnakeCase(type.name)
      : type.kind === 'array'
        ? `${ocamlType({ ...type.items, nullable: false })} list`
        : type.kind === 'map'
          ? `(string * ${ocamlType({ ...type.values, nullable: false })}) list`
          : ({ string: 'string', integer: 'int', number: 'float', boolean: 'bool', null: 'unit' })[type.name] ?? 'unit'

  return type.nullable ? `${base} option` : base
}

const printOCaml = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`(* ${escapeBlockComment(definition.description)} *)`)
    }
    lines.push(`type ${toSnakeCase(definition.name)} = {`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`  (* ${escapeBlockComment(description)} *)`)
      }
      lines.push(`  ${toSnakeCase(property.name)} : ${ocamlType(property.type)};`)
    }
    lines.push('}', '')
  }

  return lines.join('\n').trim()
}

const powershellType = (type) => {
  if (type.kind === 'ref') {
    return `[${type.name}]`
  }
  if (type.kind === 'array') {
    return `[${powershellType(type.items).replace(/^\[|\]$/g, '')}[]]`
  }
  if (type.kind === 'map') {
    return '[hashtable]'
  }

  return (
    { string: '[string]', integer: '[long]', number: '[double]', boolean: '[bool]', null: '[object]' }[type.name] ?? '[object]'
  )
}

const printPowerShell = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`# ${collapseText(definition.description)}`)
    }
    lines.push(`class ${definition.name} {`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      if (description) {
        lines.push(`    # ${collapseText(description)}`)
      }
      lines.push(`    ${powershellType(property.type)}$${toPascalCase(property.name)}`)
    }
    lines.push('}', '')
  }

  return lines.join('\n').trim()
}

const rType = (type) => {
  if (type.kind === 'ref' || type.kind === 'map' || type.kind === 'array') {
    return 'list()'
  }

  return (
    { string: 'character()', integer: 'integer()', number: 'double()', boolean: 'logical()', null: 'NULL' }[type.name] ??
    'list()'
  )
}

const printR = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`# ${collapseText(definition.description)}`)
    }
    lines.push(`${definition.name} <- list(`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      lines.push(
        `  ${toSnakeCase(property.name)} = ${rType(property.type)}${description ? ` # ${collapseText(description)}` : ''},`,
      )
    }
    lines.push(')', '')
  }

  return lines.join('\n').trim()
}

const rubyType = (type) => {
  if (type.kind === 'ref') {
    return type.name
  }
  if (type.kind === 'array') {
    return 'Array'
  }
  if (type.kind === 'map') {
    return 'Hash'
  }

  return (
    { string: 'String', integer: 'Integer', number: 'Float', boolean: 'Boolean', null: 'NilClass' }[type.name] ?? 'Object'
  )
}

const printRuby = (model) => {
  const lines = []

  for (const definition of model.defs) {
    if (definition.description) {
      lines.push(`# ${collapseText(definition.description)}`)
    }
    lines.push(`class ${definition.name}`)
    for (const property of definition.properties) {
      const description = describePropertyText(property)
      lines.push(`  # ${property.name}: ${rubyType(property.type)}${description ? ` — ${collapseText(description)}` : ''}`)
    }
    if (definition.properties.length > 0) {
      lines.push(`  attr_accessor ${definition.properties.map((property) => `:${property.name}`).join(', ')}`)
    }
    lines.push('end', '')
  }

  return lines.join('\n').trim()
}

/**
 * Prints the type model in the requested language.
 */
export const printModel = (model, language) => {
  switch (language) {
    case 'csharp':
      return printCSharp(model)
    case 'java':
      return printJava(model)
    case 'python':
      return printPython(model)
    case 'php':
      return printPhp(model)
    case 'go':
      return printGo(model)
    case 'rust':
      return printRust(model)
    case 'swift':
      return printSwift(model)
    case 'kotlin':
      return printKotlin(model)
    case 'dart':
      return printDart(model)
    case 'c':
      return printC(model)
    case 'clojure':
      return printClojure(model)
    case 'fsharp':
      return printFSharp(model)
    case 'javascript':
      return printJavaScript(model)
    case 'julia':
      return printJulia(model)
    case 'objectivec':
      return printObjectiveC(model)
    case 'ocaml':
      return printOCaml(model)
    case 'powershell':
      return printPowerShell(model)
    case 'r':
      return printR(model)
    case 'ruby':
      return printRuby(model)
    default:
      return printTypeScript(model)
  }
}

// ---------------------------------------------------------------------------
// Snippet language detection
// ---------------------------------------------------------------------------

const LABEL_LANGUAGE_PATTERNS = [
  { language: 'kotlin', pattern: /\bkotlin\b/i },
  { language: 'fsharp', pattern: /(^|[^a-z0-9])(f#|fsharp)([^a-z0-9]|$)/i },
  { language: 'csharp', pattern: /(^|[^a-z0-9])(c#|csharp|\.net|dotnet)([^a-z0-9]|$)/i },
  { language: 'javascript', pattern: /\b(javascript|node(\.js)?|fetch|xhr|jquery|ofetch)\b/i },
  { language: 'typescript', pattern: /\btypescript\b/i },
  { language: 'python', pattern: /\bpython\b/i },
  { language: 'php', pattern: /\bphp\b/i },
  { language: 'rust', pattern: /\brust\b/i },
  { language: 'swift', pattern: /\bswift\b/i },
  { language: 'dart', pattern: /\bdart\b/i },
  { language: 'go', pattern: /(^|[^a-z0-9])(go|golang)([^a-z0-9]|$)/i },
  { language: 'java', pattern: /\bjava\b/i },
  { language: 'c', pattern: /\blibcurl\b/i },
  { language: 'clojure', pattern: /\bclojure\b|clj-http/i },
  { language: 'julia', pattern: /\bjulia\b|http\.jl/i },
  { language: 'objectivec', pattern: /\bobjective-c\b|\bobjc\b/i },
  { language: 'ocaml', pattern: /\bocaml\b|cohttp/i },
  { language: 'powershell', pattern: /\bpowershell\b|invoke-(restmethod|webrequest)/i },
  { language: 'r', pattern: /\bhttr2\b/i },
  { language: 'ruby', pattern: /\bruby\b|net::http/i },
  { language: 'http', pattern: /(^|[^a-z0-9])(curl|shell|http|wget)([^a-z0-9]|$)/i },
]

const CODE_LANGUAGE_PATTERNS = [
  { language: 'fsharp', pattern: /\bopen\s+System\.Net\.Http|\blet\s+\w+\s*=|FSharp/i },
  { language: 'javascript', pattern: /\baxios\b|XMLHttpRequest|\$\.ajax|\bofetch\b|\bsuperagent\b|\bfetch\s*\(/i },
  { language: 'csharp', pattern: /System\.Net\.Http|\bHttpClient\b|\bRestClient\b|RestSharp/ },
  { language: 'python', pattern: /\bimport requests\b|\brequests\.|\bhttpx\b|\baiohttp\b/ },
  { language: 'php', pattern: /GuzzleHttp|guzzlehttp|\$client->request|\bcurl_init\b/ },
  { language: 'kotlin', pattern: /\bval\s+\w+\s*=\s*OkHttpClient|io\.ktor|\bimport\s+okhttp3/ },
  { language: 'java', pattern: /OkHttp|\bjava\.net\.http\b|HttpRequest\.newBuilder|HttpClient\.newHttpClient/ },
  { language: 'go', pattern: /\bnet\/http\b|http\.NewRequest|http\.Get\(/ },
  { language: 'rust', pattern: /\breqwest\b|\.send\(\)\.await|\buse\s+reqwest/ },
  { language: 'swift', pattern: /URLSession|URLRequest/ },
  { language: 'dart', pattern: /\bpackage:http\b|\bdart:io\b|\bhttp\.(get|post)\(/ },
  { language: 'c', pattern: /\bcurl_easy_init\b|#include\s*<curl\/curl\.h>/ },
  { language: 'clojure', pattern: /\(defrecord|clj-http|clojure\.http/i },
  { language: 'julia', pattern: /\busing\s+HTTP\b|HTTP\.(get|post)\(/ },
  { language: 'objectivec', pattern: /NSURLSession|NSURLRequest/ },
  { language: 'ocaml', pattern: /\bCohttp\b|open\s+Cohttp/i },
  { language: 'powershell', pattern: /Invoke-RestMethod|Invoke-WebRequest/ },
  { language: 'r', pattern: /\bhttr2\b|\brequest\(/i },
  { language: 'ruby', pattern: /\bnet\/http\b|Net::HTTP/ },
  { language: 'http', pattern: /\bcurl\s+-|\bwget\s+/ },
]

const matchLanguage = (patterns, text) => {
  if (!text) {
    return undefined
  }

  for (const { language, pattern } of patterns) {
    if (pattern.test(text)) {
      return language
    }
  }

  return undefined
}

/** Detects a language from a code snippet's client label, for example `C# HttpClient`. */
export const detectLanguageFromLabel = (text) => matchLanguage(LABEL_LANGUAGE_PATTERNS, text)

/** Detects a language from the generated request code. */
export const detectLanguageFromCode = (text) => matchLanguage(CODE_LANGUAGE_PATTERNS, text)

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

const createSvgIcon = (viewBox, pathData, { fill = 'currentColor' } = {}) => {
  const svg = document.createElementNS(SVG_NAMESPACE, 'svg')
  svg.setAttribute('viewBox', viewBox)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.setAttribute('fill', fill)

  if (fill === 'none') {
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '2')
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
  }

  const path = document.createElementNS(SVG_NAMESPACE, 'path')
  path.setAttribute('d', pathData)
  svg.appendChild(path)
  return svg
}

// Same icons the code sample section uses, so the card reads as part of the same panel.
const createChevron = () => createSvgIcon('0 0 24 24', 'm9 18 6-6-6-6', { fill: 'none' })
const createDownChevron = () =>
  createSvgIcon('0 0 256 256', 'M216.49,104.49l-80,80a12,12,0,0,1-17,0l-80-80a12,12,0,0,1,17-17L128,159l71.51-71.52a12,12,0,0,1,17,17Z')
const createCopyIcon = () =>
  createSvgIcon(
    '0 0 256 256',
    'M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z',
  )

// ---------------------------------------------------------------------------
// Code highlighting
// ---------------------------------------------------------------------------

const CODE_KEYWORDS = {
  typescript: [
    'export', 'interface', 'type', 'extends', 'readonly', 'import', 'from', 'as', 'new', 'const', 'let', 'var',
    'true', 'false', 'null', 'undefined', 'string', 'number', 'boolean', 'unknown', 'Array', 'Record',
  ],
  csharp: [
    'using', 'public', 'private', 'sealed', 'class', 'record', 'struct', 'required', 'get', 'init', 'set', 'new',
    'int', 'long', 'double', 'bool', 'string', 'object', 'decimal', 'float', 'List', 'Dictionary', 'JsonElement',
    'JsonPropertyName', 'var', 'return', 'namespace', 'true', 'false', 'null',
  ],
  java: [
    'public', 'private', 'final', 'record', 'class', 'interface', 'extends', 'implements', 'import', 'new', 'int',
    'long', 'double', 'boolean', 'float', 'String', 'Object', 'List', 'Map', 'true', 'false', 'null',
  ],
  python: [
    'from', 'import', 'class', 'pass', 'None', 'True', 'False', 'int', 'float', 'str', 'bool', 'Any',
    'NotRequired', 'TypedDict', 'list', 'dict',
  ],
  php: [
    'final', 'class', 'public', 'private', 'protected', 'function', 'array', 'int', 'float', 'string', 'bool',
    'mixed', 'null', 'true', 'false', 'namespace', 'use',
  ],
  go: [
    'package', 'import', 'type', 'struct', 'map', 'string', 'int', 'int64', 'float64', 'bool', 'any', 'func',
    'var', 'const', 'nil', 'true', 'false',
  ],
  rust: [
    'use', 'pub', 'struct', 'enum', 'impl', 'fn', 'type', 'let', 'mut', 'Option', 'Vec', 'String', 'HashMap',
    'i32', 'i64', 'f64', 'bool', 'Value', 'true', 'false', 'None', 'Some',
  ],
  swift: [
    'public', 'private', 'struct', 'class', 'enum', 'protocol', 'let', 'var', 'typealias', 'Codable', 'Int',
    'Int64', 'Double', 'String', 'Bool', 'Any', 'true', 'false', 'nil',
  ],
  kotlin: [
    'data', 'class', 'val', 'var', 'fun', 'object', 'interface', 'typealias', 'Int', 'Long', 'Double', 'String',
    'Boolean', 'Any', 'List', 'Map', 'null', 'true', 'false',
  ],
  dart: [
    'class', 'typedef', 'final', 'const', 'required', 'int', 'double', 'String', 'bool', 'List', 'Map', 'dynamic',
    'null', 'true', 'false',
  ],
  c: [
    '#include', 'typedef', 'struct', 'enum', 'const', 'char', 'int', 'double', 'bool', 'void', 'NULL', 'true', 'false',
  ],
  clojure: ['defrecord', 'def', 'let', 'fn', 'nil', 'true', 'false'],
  fsharp: ['type', 'list', 'Map', 'option', 'string', 'int', 'float', 'bool', 'obj', 'None', 'Some'],
  javascript: ['const', 'let', 'var', 'function', 'class', 'return', 'null', 'undefined', 'true', 'false', 'new'],
  julia: ['struct', 'mutable', 'Vector', 'Dict', 'String', 'Int64', 'Float64', 'Bool', 'Nothing', 'Union'],
  objectivec: [
    '@interface', '@end', '@property', '@class', 'nonatomic', 'copy', 'assign', 'strong', 'nullable', 'NSObject',
    'NSString', 'NSInteger', 'NSArray', 'NSDictionary', 'BOOL',
  ],
  ocaml: ['type', 'list', 'option', 'string', 'int', 'float', 'bool', 'unit'],
  powershell: ['class', 'string', 'long', 'double', 'bool', 'object', 'hashtable'],
  r: ['list', 'character', 'integer', 'double', 'logical', 'NULL'],
  ruby: ['class', 'attr_accessor', 'String', 'Integer', 'Float', 'Array', 'Hash', 'Boolean', 'nil'],
  json: ['true', 'false', 'null'],
}

const CODE_SYNTAX = {
  typescript: { lineComment: '//', blockComment: true },
  csharp: { lineComment: '//', blockComment: true },
  java: { lineComment: '//', blockComment: true },
  python: { lineComment: '#', blockComment: false },
  php: { lineComment: '//', blockComment: true },
  go: { lineComment: '//', blockComment: true },
  rust: { lineComment: '//', blockComment: true },
  swift: { lineComment: '//', blockComment: true },
  kotlin: { lineComment: '//', blockComment: true },
  dart: { lineComment: '//', blockComment: true },
  c: { lineComment: '//', blockComment: true },
  clojure: { lineComment: ';', blockComment: false },
  fsharp: { lineComment: '//', blockComment: true },
  javascript: { lineComment: '//', blockComment: true },
  julia: { lineComment: '#', blockComment: true },
  objectivec: { lineComment: '//', blockComment: true },
  ocaml: { lineComment: null, blockComment: false },
  powershell: { lineComment: '#', blockComment: true },
  r: { lineComment: '#', blockComment: false },
  ruby: { lineComment: '#', blockComment: false },
  json: { lineComment: null, blockComment: false },
}

const keywordSets = new Map()
const keywordsOf = (language) => {
  if (!keywordSets.has(language)) {
    keywordSets.set(language, new Set(CODE_KEYWORDS[language] ?? CODE_KEYWORDS.typescript))
  }
  return keywordSets.get(language)
}

/**
 * Splits generated code into highlight.js tokens.
 *
 * Scalar ships the highlight.js theme, so reusing its `hljs-*` class names gives the generated code the same
 * colors as the request code snippet. The tokenizer is intentionally small: it understands comments, strings,
 * numbers, keywords, type names, punctuation and operators for the supported languages.
 */
export const tokenizeCode = (code, language) => {
  const syntax = CODE_SYNTAX[language] ?? CODE_SYNTAX.typescript
  const keywords = keywordsOf(language)
  const tokens = []
  let index = 0

  const push = (text, className) => {
    if (text.length === 0) {
      return
    }
    tokens.push(className ? { text, className } : { text })
  }

  while (index < code.length) {
    const rest = code.slice(index)

    if (syntax.blockComment) {
      const blockComment = /^\/\*[\s\S]*?\*\//.exec(rest)
      if (blockComment) {
        push(blockComment[0], 'hljs-comment')
        index += blockComment[0].length
        continue
      }
    }

    if (syntax.lineComment === '//') {
      const lineComment = /^\/\/[^\n]*/.exec(rest)
      if (lineComment) {
        push(lineComment[0], 'hljs-comment')
        index += lineComment[0].length
        continue
      }
    }

    if (syntax.lineComment === '#') {
      const lineComment = /^#[^\n]*/.exec(rest)
      if (lineComment) {
        push(lineComment[0], 'hljs-comment')
        index += lineComment[0].length
        continue
      }
    }

    const string = /^"(?:[^"\\]|\\.)*"/.exec(rest) ?? /^'(?:[^'\\]|\\.)*'/.exec(rest) ?? /^`(?:[^`\\]|\\.)*`/.exec(rest)
    if (string) {
      push(string[0], 'hljs-string')
      index += string[0].length
      continue
    }

    const number = /^\d+(?:\.\d+)?/.exec(rest)
    if (number) {
      push(number[0], 'hljs-number')
      index += number[0].length
      continue
    }

    const identifier = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(rest)
    if (identifier) {
      const word = identifier[0]
      const remainder = rest.slice(word.length)

      if (keywords.has(word)) {
        push(word, 'hljs-keyword')
      } else if (/^[A-Z]/.test(word)) {
        push(word, 'hljs-title class_')
      } else if (/^\s*\(/.test(remainder)) {
        push(word, 'hljs-title function_')
      } else {
        push(word)
      }

      index += word.length
      continue
    }

    const punctuation = /^[{}()[\];,.:]/.exec(rest)
    if (punctuation) {
      push(punctuation[0], 'hljs-punctuation')
      index += punctuation[0].length
      continue
    }

    const operator = /^[=+\-*/<>!&|?~^%]/.exec(rest)
    if (operator) {
      push(operator[0], 'hljs-operator')
      index += operator[0].length
      continue
    }

    const whitespace = /^\s+/.exec(rest)
    if (whitespace) {
      push(whitespace[0])
      index += whitespace[0].length
      continue
    }

    // Unknown characters are kept verbatim so the highlighted output always matches the generated code.
    push(rest[0])
    index += 1
  }

  return tokens
}

const highlightCode = (code, language, doc = document) => {
  const fragment = doc.createDocumentFragment()

  for (const token of tokenizeCode(code, language)) {
    if (!token.className) {
      fragment.appendChild(doc.createTextNode(token.text))
      continue
    }

    const span = doc.createElement('span')
    span.className = token.className
    span.textContent = token.text
    fragment.appendChild(span)
  }

  return fragment
}

// ---------------------------------------------------------------------------
// Response types card
// ---------------------------------------------------------------------------

const responseTypeHosts = new WeakMap()
const responseTypeStates = new WeakMap()

const findSnippetScope = (host) => {
  let root = host.parentElement

  for (let depth = 0; root && root !== document.body && depth < 8; depth += 1) {
    const hasSnippet = [...root.querySelectorAll('pre, code')].some(
      (element) => !host.contains(element) && !element.contains(host),
    )
    if (hasSnippet) {
      return root
    }
    root = root.parentElement
  }

  return host.parentElement ?? document.body
}

const TARGET_LANGUAGES = {
  curl: 'http',
  shell: 'http',
  http: 'http',
  powershell: 'powershell',
  javascript: 'javascript',
  js: 'javascript',
  node: 'javascript',
  typescript: 'typescript',
  python: 'python',
  php: 'php',
  java: 'java',
  csharp: 'csharp',
  'c#': 'csharp',
  fsharp: 'fsharp',
  'f#': 'fsharp',
  c: 'c',
  clojure: 'clojure',
  dart: 'dart',
  go: 'go',
  julia: 'julia',
  kotlin: 'kotlin',
  objc: 'objectivec',
  objectivec: 'objectivec',
  ocaml: 'ocaml',
  r: 'r',
  ruby: 'ruby',
  rust: 'rust',
  swift: 'swift',
}

/** Maps the configured default client (`defaultHttpClient`) to a response type language. */
export const preferredLanguageFromConfig = (config) => {
  const client = config?.defaultHttpClient
  if (!client) {
    return undefined
  }

  const target = typeof client === 'string' ? client.split('/')[0] : (client.targetKey ?? client.target ?? '')
  return TARGET_LANGUAGES[String(target).trim().toLowerCase()]
}

const findSnippetLanguage = (root, ownHost) => {
  if (!root) {
    return undefined
  }

  // The generated code block carries the exact client target in its highlight class (for example
  // `language-fsharp`). Prefer it over labels and code heuristics, which cannot distinguish every client.
  for (const element of root.querySelectorAll('code[class*="language-"], pre[class*="language-"]')) {
    if (ownHost.contains(element) || element.contains(ownHost)) {
      continue
    }

    for (const className of element.classList) {
      if (!className.startsWith('language-')) {
        continue
      }

      const language = TARGET_LANGUAGES[className.slice('language-'.length).toLowerCase()]
      if (language) {
        return language
      }
    }
  }

  // The client picker trigger always shows the current selection, even while the language popover is open. Reading
  // it (instead of every label in the panel) avoids picking up the language names inside the open dropdown.
  const pickers = root.querySelectorAll(
    '[data-testid="client-picker"], button[aria-label^="Change code sample language"]',
  )

  for (const picker of pickers) {
    if (ownHost.contains(picker) || picker.contains(ownHost)) {
      continue
    }

    const label = (picker.getAttribute('aria-label') || '').replace(/^[^:]*:\s*/, '') || picker.textContent || ''
    const language = detectLanguageFromLabel(label)
    if (language) {
      return language
    }
  }

  const snippets = [...root.querySelectorAll('pre, code')].filter(
    (element) => !ownHost.contains(element) && !element.contains(ownHost),
  )

  return detectLanguageFromCode(snippets.map((element) => element.textContent ?? '').join('\n'))
}

const operationTypeToken = (token) => {
  if (/^[A-Z0-9]+$/.test(token)) {
    return `${token.charAt(0)}${token.slice(1).toLowerCase()}`
  }
  return `${token.charAt(0).toUpperCase()}${token.slice(1)}`
}

const rootTypeName = (operation) => {
  const source =
    (typeof operation?.operationId === 'string' && operation.operationId) ||
    `${operation?.method ?? ''} ${operation?.path ?? ''}`
  const name = String(source)
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map(operationTypeToken)
    .join('')

  if (!name) {
    return 'Response'
  }

  return /Res$/.test(name) ? name : `${name}Res`
}

/** Finds the request panel that hosts the card. */
const findPanel = (component) => {
  const parent = component.$el?.parentElement
  return parent?.closest?.('[role="tabpanel"]') ?? parent
}

/** Finds the element used to read the selected snippet client and language. */
const findScope = (host) => host.parentElement?.closest?.('[role="tabpanel"]') ?? findSnippetScope(host)

/**
 * Keeps the card at the bottom of the request panel, after the code snippet section.
 *
 * Appending to the panel works whether the snippet is expanded or collapsed, which the previous placement (looking
 * for the rendered `<pre>`) could not handle.
 */
const placeAtPanelEnd = (component, host) => {
  const panel = findPanel(component)
  if (!panel || panel.lastElementChild === host) {
    return
  }

  panel.appendChild(host)
}

/**
 * Creates the response types card.
 *
 * The card follows the language of the request code snippet. When the snippet cannot be read, it keeps the last
 * detected language and still lets the user pick one manually.
 */
const copyText = async (text) => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.cssText = 'position:fixed;left:-9999px;top:0;'
  document.body.appendChild(textarea)
  textarea.select()

  const copied = document.execCommand('copy')
  textarea.remove()

  if (!copied) {
    throw new Error('Copy failed')
  }
}

const SNIPPET_COPY_CLASS =
  'group/copy-button z-0 flex items-center justify-center size-6 p-1.25 -m-1 rounded text-xs bg-b-2 text-c-2 hover:text-c-1 opacity-0 group-hocus-within/code-block:opacity-100 scalar-code-copy absolute top-2.5 right-2.5'

const showCopyToast = (button, messages) => {
  const mount = button.closest('[role="dialog"], .scalar-client, #app') ?? document.body
  const rect = button.getBoundingClientRect()
  const toast = document.createElement('div')
  toast.textContent = messages?.copied ?? 'Copied'
  toast.setAttribute('role', 'status')
  toast.style.cssText = [
    'position:fixed',
    'z-index:2147483000',
    `top:${Math.max(8, rect.top - 30)}px`,
    `left:${Math.max(8, rect.left + rect.width / 2 - 30)}px`,
    'padding:3px 8px',
    'border-radius:4px',
    'background:var(--scalar-background-1, #fff)',
    'border:1px solid var(--scalar-border-color, rgb(225, 225, 223))',
    'box-shadow:0 4px 12px rgba(0, 0, 0, 0.12)',
    'color:var(--scalar-color-1, inherit)',
    'font-family:var(--scalar-font, inherit)',
    'font-size:12px',
    'pointer-events:none',
  ].join(';')
  mount.appendChild(toast)
  window.setTimeout(() => toast.remove(), 1200)
}

/**
 * Builds a copy button that matches the request code snippet's copy button.
 *
 * The live snippet button is cloned so its markup, classes and hover behaviour stay identical to the Scalar UI. When
 * the snippet button is not rendered (for example while the snippet is collapsed), the same markup is built from the
 * classes and icon the snippet uses.
 */
const createSnippetCopyButton = ({ root, getCode, getLanguage, messages }) => {
  const template = root?.querySelector?.('.scalar-code-copy')
  const templateLabel = template?.getAttribute('aria-label')?.replace(/^Copy\s+/, '').replace(/\s+code$/, '') ?? ''

  const button = template ? template.cloneNode(true) : document.createElement('button')
  button.removeAttribute('aria-controls')
  button.removeAttribute('id')

  if (!template) {
    button.type = 'button'
    button.className = SNIPPET_COPY_CLASS
    const icon = createCopyIcon()
    icon.style.cssText = 'width:100%;height:100%;'
    button.appendChild(icon)
  }

  const updateLabel = () => {
    const language = getLanguage()
    button.setAttribute('aria-label', `Copy ${language} code`)
    if (!templateLabel) {
      return
    }

    for (const span of button.querySelectorAll('span')) {
      if (span.textContent === templateLabel) {
        span.textContent = language
      }
    }
  }

  updateLabel()

  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    void copyText(getCode())
      .then(() => {
        const labels = [...button.querySelectorAll('span')].filter((span) => span.textContent === 'Copy')
        if (labels.length === 0) {
          showCopyToast(button, messages)
          return
        }

        for (const label of labels) {
          label.textContent = messages?.copied ?? 'Copied'
        }
        window.setTimeout(() => {
          for (const label of labels) {
            if (label.isConnected) {
              label.textContent = 'Copy'
            }
          }
        }, 1200)
      })
      .catch(() => undefined)
  })

  return { button, updateLabel, fromTemplate: Boolean(template) }
}

const syncCardVisibility = (component, host) => {
  const panel = findPanel(component)
  const snippetButton = [...(panel?.querySelectorAll('button') ?? [])].find((button) =>
    (button.textContent || '').includes('Code Snippet'),
  )
  const state = responseTypeStates.get(component)

  // Keep the response definitions attached to the code snippet, and honor the page-level visibility setting.
  host.style.display =
    state?.visible === false || snippetButton?.getAttribute('aria-expanded') === 'false' ? 'none' : ''
}

export const createResponseTypesComponent = ({ runtime, messages }) => {
  const ensureHost = (component) => {
    const anchor = component.$el
    const parent = anchor?.parentElement
    if (!parent) {
      return undefined
    }

    let host = responseTypeHosts.get(component)
    if (!host || !host.isConnected) {
      host = document.createElement('div')
      host.className = 'scalar-aspnetcore-response-types'
      host.style.cssText = 'width:100%;font-family:inherit;'
      responseTypeHosts.set(component, host)
      parent.insertBefore(host, anchor.nextSibling)
    }

    return host
  }

  const effectiveLanguage = (state) =>
    state.manual ?? state.detected ?? runtime.preferredLanguage ?? 'typescript'

  const languageLabel = (state) => LANGUAGE_LABELS[effectiveLanguage(state)] ?? effectiveLanguage(state)

  const buildLanguagePicker = (state, onChange) => {
    const wrapper = document.createElement('div')
    wrapper.style.cssText = 'position:relative;display:flex;align-items:center;'

    const button = document.createElement('button')
    button.type = 'button'
    button.className =
      'scalar-button cursor-pointer items-center justify-center rounded -outline-offset-1 scalar-button-ghost bg-transparent active:text-c-1 text-c-2 hover:text-c-1 flex h-full w-fit gap-1.5 px-0.5 py-0 text-base font-normal'
    button.setAttribute('aria-haspopup', 'listbox')
    button.setAttribute('aria-expanded', 'false')
    button.setAttribute('aria-label', `${messages.responseParameters}: ${languageLabel(state)}`)

    const label = document.createElement('span')
    label.textContent = languageLabel(state)
    label.style.cssText = 'white-space:nowrap;'

    const chevron = createDownChevron()
    chevron.style.cssText = 'width:12px;height:12px;flex:0 0 auto;color:var(--scalar-color-3, #888);'

    button.append(label, chevron)
    wrapper.appendChild(button)

    let panel
    let close

    const open = () => {
      if (panel) {
        return
      }

      panel = document.createElement('div')
      panel.setAttribute('role', 'listbox')
      panel.setAttribute('aria-label', messages.responseParameters)
      panel.style.cssText = [
        'position:fixed',
        'inset:auto',
        'z-index:2147483000',
        'width:240px',
        'max-height:min(320px, calc(100vh - 16px))',
        'overflow:auto',
        'box-sizing:border-box',
        'padding:6px',
        'background:var(--scalar-background-1, #fff)',
        'border:1px solid var(--scalar-border-color, rgb(225, 225, 223))',
        'border-radius:8px',
        'box-shadow:0 12px 32px rgba(0, 0, 0, 0.16)',
        'font-family:var(--scalar-font, inherit)',
      ].join(';')

      const list = document.createElement('div')
      list.style.cssText = 'display:flex;flex-direction:column;gap:2px;'

      const snippetClientLabel = () => {
        const root = button.closest('[role="dialog"], .scalar-client, #app') ?? document
        const picker = root.querySelector('button[aria-label^="Change code sample language"]')
        return ((picker?.getAttribute('aria-label') || picker?.textContent || '').replace(/^[^:]*:\s*/, '')).trim()
      }

      const createRow = (label, selected, onSelect) => {
        const row = document.createElement('button')
        row.type = 'button'
        row.setAttribute('role', 'option')
        row.setAttribute('aria-selected', String(selected))
        row.className = ''
        row.style.cssText = [
          'display:flex',
          'width:100%',
          'box-sizing:border-box',
          'align-items:center',
          'gap:8px',
          'padding:4px 8px',
          'border:0',
          'border-radius:4px',
          `background:${selected ? 'var(--scalar-background-2, rgb(241, 241, 239))' : 'transparent'}`,
          'color:var(--scalar-color-1, inherit)',
          'font:inherit',
          'font-size:13px',
          'line-height:1.5',
          'text-align:left',
          'cursor:pointer',
        ].join(';')
        row.addEventListener('mouseenter', () => {
          if (!selected) {
            row.style.background = 'var(--scalar-background-2, rgb(241, 241, 239))'
          }
        })
        row.addEventListener('mouseleave', () => {
          if (!selected) {
            row.style.background = 'transparent'
          }
        })

        const dot = document.createElement('span')
        dot.style.cssText = [
          'display:inline-block',
          'width:12px',
          'height:12px',
          'flex:0 0 12px',
          'box-sizing:border-box',
          'border-radius:50%',
          `border:1px solid ${selected ? 'var(--scalar-color-accent, #0b6bcb)' : 'var(--scalar-color-3, #888)'}`,
          selected ? 'background:var(--scalar-color-accent, #0b6bcb)' : 'transparent',
        ].join(';')

        const text = document.createElement('span')
        text.textContent = label
        text.style.cssText = 'flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'

        row.append(dot, text)
        row.addEventListener('click', onSelect)
        return row
      }

      const renderGroups = () => {
        list.replaceChildren()

        list.appendChild(
          createRow(messages.followSnippet, !state.manual, () => {
            state.manual = undefined
            state.manualGroup = undefined
            state.manualClient = undefined
            state.collapsed = false
            close()
            onChange()
          }),
        )

        const currentClient = snippetClientLabel().toLowerCase()

        for (const group of SNIPPET_CLIENT_GROUPS) {
          const header = document.createElement('div')
          header.textContent = group.label
          header.style.cssText =
            'padding:6px 8px 2px;font-size:11px;font-weight:600;line-height:1.4;color:var(--scalar-color-3, #888);'
          list.appendChild(header)

          const groupLanguageCount = SNIPPET_CLIENT_GROUPS.filter(
            (candidate) => candidate.language === group.language,
          ).length

          for (const client of group.clients) {
            const selected = state.manual
              ? state.manualGroup === group.key && (state.manualClient ?? group.clients[0]) === client
              : effectiveLanguage(state) === group.language &&
                currentClient.includes(client.toLowerCase()) &&
                (groupLanguageCount === 1 || currentClient.includes(group.label.toLowerCase()))

            list.appendChild(
              createRow(client, selected, () => {
                state.manual = group.language
                state.manualGroup = group.key
                state.manualClient = client
                state.collapsed = false
                close()
                onChange()
              }),
            )
          }
        }
      }

      panel.style.zIndex = '2147483000'
      panel.append(list)
      // Use the popover top layer so the menu stays above the API client dialog and its sticky headers.
      panel.setAttribute('popover', 'manual')
      panel.style.left = '0px'
      panel.style.top = '0px'
      document.body.appendChild(panel)
      panel.showPopover?.()

      const rect = button.getBoundingClientRect()
      const width = 240
      renderGroups()
      const panelHeight = panel.offsetHeight
      const maxTop = Math.max(8, window.innerHeight - panelHeight - 8)
      let top = rect.bottom + 4
      if (top > maxTop) {
        top = Math.max(8, rect.top - panelHeight - 4)
      }
      top = Math.min(top, maxTop)

      panel.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`
      panel.style.top = `${top}px`

      const onOutside = (event) => {
        if (!panel?.contains(event.target) && !button.contains(event.target)) {
          close()
        }
      }

      const onKey = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          close()
        }
      }

      close = () => {
        document.removeEventListener('mousedown', onOutside, true)
        document.removeEventListener('keydown', onKey, true)
        panel?.hidePopover?.()
        panel?.remove()
        panel = undefined
        button.setAttribute('aria-expanded', 'false')
      }

      document.addEventListener('mousedown', onOutside, true)
      document.addEventListener('keydown', onKey, true)
      button.setAttribute('aria-expanded', 'true')
    }

    button.addEventListener('click', open)
    return wrapper
  }

  const ensureVisibilityToggle = (component) => {
    const state = responseTypeStates.get(component)
    if (!state) {
      return
    }

    const root = document
    const existing = root.querySelector('[data-scalar-response-types-toggle]')
    if (existing) {
      const input = existing.querySelector('input')
      if (input) {
        input.checked = state.visible !== false
      }
      return
    }

    const previewButton = [...root.querySelectorAll('button')].find((button) =>
      /^(Preview|预览)$/i.test((button.textContent || '').trim()),
    )
    if (!previewButton) {
      // The response tabs are mounted after the request card on first render. Retry briefly instead of leaving the
      // setting unavailable for this operation.
      state.toggleAttempt = (state.toggleAttempt ?? 0) + 1
      if (state.toggleAttempt <= 20 && !state.toggleRetry) {
        state.toggleRetry = window.setTimeout(() => {
          state.toggleRetry = undefined
          ensureVisibilityToggle(component)
        }, 150)
      }
      return
    }
    state.toggleAttempt = 0

    const label = document.createElement('label')
    label.setAttribute('data-scalar-response-types-toggle', 'true')
    label.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'gap:6px',
      'margin-right:12px',
      'font-size:12px',
      'color:var(--scalar-color-2, #6b6b69)',
      'cursor:pointer',
      'user-select:none',
      'white-space:nowrap',
    ].join(';')

    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = state.visible !== false
    input.style.cssText = 'margin:0;accent-color:var(--scalar-color-accent, #0b6bcb);cursor:pointer;'
    input.addEventListener('change', () => {
      state.visible = input.checked
      writeBoolean(STORAGE_KEY_RESPONSE_TYPES_VISIBLE, input.checked)
      render(component)
    })

    const text = document.createElement('span')
    text.textContent = messages.parameterDefinitions
    label.append(input, text)

    const descriptionsToggle = root.querySelector('[data-scalar-descriptions-toggle]')
    if (descriptionsToggle?.parentElement) {
      descriptionsToggle.after(label)
    } else {
      const tabGroup = previewButton.parentElement
      tabGroup?.parentElement?.insertBefore(label, tabGroup)
    }
  }

  const render = (component) => {
    const host = ensureHost(component)
    if (!host) {
      return
    }

    const state = responseTypeStates.get(component) ?? {
      manual: undefined,
      detected: undefined,
      collapsed: true,
      toggleAttempt: 0,
      toggleRetry: undefined,
      visible: readBoolean(STORAGE_KEY_RESPONSE_TYPES_VISIBLE, true),
    }
    responseTypeStates.set(component, state)
    ensureVisibilityToggle(component)

    const operation = component.operation
    const documentRef = runtime.document
    const found = operation ? findResponseTypeSchema(operation, documentRef) : undefined

    host.replaceChildren()
    placeAtPanelEnd(component, host)

    if (!found) {
      const note = document.createElement('div')
      note.textContent = messages.noResponseSchema
      note.style.cssText = `padding:8px 12px;color:${COLORS.muted};font-size:12px;`
      host.appendChild(note)
      return
    }

    const model = buildTypeModel(found.schema, documentRef, { rootName: rootTypeName(operation) })

    // Section chrome that matches the request panel sections: one top border, a 32px secondary header and a
    // primary-background code area.
    host.style.cssText = [
      'width:100%',
      'border-top:1px solid var(--scalar-border-color, rgb(225, 225, 223))',
      'color:var(--scalar-color-2, inherit)',
      'font-family:inherit',
    ].join(';')

    const header = document.createElement('div')
    header.style.cssText = [
      'display:flex',
      'align-items:center',
      'height:32px',
      'background:var(--scalar-background-2, rgb(241, 241, 239))',
    ].join(';')

    const titleButton = document.createElement('button')
    titleButton.type = 'button'
    titleButton.setAttribute('aria-expanded', String(!state.collapsed))
    titleButton.style.cssText = [
      'display:flex',
      'align-items:center',
      'gap:10px',
      'flex:1',
      'min-width:0',
      'background:transparent',
      'border:0',
      'padding:6px 4px 6px 6px',
      'cursor:pointer',
      'color:inherit',
      'font:inherit',
      'text-align:left',
    ].join(';')

    const chevron = createChevron()
    chevron.style.cssText = `width:16px;height:16px;flex:0 0 auto;color:var(--scalar-color-3, #888);transition:transform 100ms;transform:rotate(${state.collapsed ? 0 : 90}deg);`

    const title = document.createElement('span')
    title.textContent = messages.responseParameters
    title.style.cssText =
      'font-size:14px;font-weight:500;line-height:20px;color:var(--scalar-color-1, inherit);white-space:nowrap;'

    const meta = document.createElement('span')
    meta.textContent = `${found.status} · ${found.contentType}`
    meta.style.cssText = `font-size:11px;color:${COLORS.muted};margin-left:8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;`

    titleButton.append(chevron, title, meta)

    const controls = document.createElement('div')
    controls.style.cssText = 'display:flex;align-items:center;gap:8px;padding-right:6px;'

    const picker = document.createElement('div')
    picker.style.cssText = 'position:relative;display:flex;align-items:center;'

    picker.append(buildLanguagePicker(state, () => render(component)))
    controls.append(picker)
    header.append(titleButton, controls)

    const content = document.createElement('div')
    content.className = 'group/code-block'
    content.style.cssText = [
      `display:${state.collapsed ? 'none' : 'block'}`,
      'position:relative',
      'border-top:1px solid var(--scalar-border-color, rgb(225, 225, 223))',
      'background:var(--scalar-background-1, transparent)',
    ].join(';')

    const codeWrap = document.createElement('div')
    codeWrap.style.cssText = 'padding:8px;overflow:auto;max-height:320px;'

    const pre = document.createElement('pre')
    pre.style.cssText = `margin:0;font-family:${FONT_CODE};font-size:14px;line-height:1.4;color:var(--scalar-color-1, inherit);white-space:pre;tab-size:2;`
    const codeElement = document.createElement('code')
    codeElement.style.cssText = 'font:inherit;color:inherit;'
    pre.appendChild(codeElement)
    codeWrap.appendChild(pre)

    const note = document.createElement('div')
    note.style.cssText = `padding:8px 12px 0;color:${COLORS.muted};font-size:11px;`
    note.textContent = messages.noTypeDefinition

    const getLanguageLabel = () => languageLabel(state)

    let copyState = createSnippetCopyButton({
      root: findPanel(component),
      getCode: () => codeElement.textContent ?? '',
      getLanguage: getLanguageLabel,
      messages,
    })

    const updateCode = () => {
      const nextLanguage = state.manual ?? state.detected ?? runtime.preferredLanguage ?? 'typescript'
      const nextCode =
        nextLanguage === 'http'
          ? JSON.stringify(buildSchemaExample(found.schema, documentRef), null, 2)
          : printModel(model, nextLanguage)
      const highlightLanguage = nextLanguage === 'http' ? 'json' : nextLanguage

      codeElement.className = `hljs language-${highlightLanguage}`
      codeElement.replaceChildren(highlightCode(nextCode, highlightLanguage, document))
      note.style.display = nextLanguage === 'http' ? 'block' : 'none'
      copyState.updateLabel()
    }

    // The card is rendered before the code snippet, so the snippet's copy button may not exist yet. Upgrade the
    // fallback to a clone of the real button as soon as it is available.
    const upgradeCopyButton = (attempt = 0) => {
      if (copyState.fromTemplate) {
        return
      }

      const panel = findPanel(component)
      const candidates = [...(panel?.querySelectorAll('.scalar-code-copy') ?? [])].filter(
        (element) => !host.contains(element),
      )
      const template = candidates[0]
      if (!template) {
        if (attempt < 10) {
          window.setTimeout(() => upgradeCopyButton(attempt + 1), 50)
        }
        return
      }

      const next = createSnippetCopyButton({
        root: template.parentElement,
        getCode: () => codeElement.textContent ?? '',
        getLanguage: getLanguageLabel,
        messages,
      })
      if (!next.fromTemplate) {
        return
      }

      copyState.button.replaceWith(next.button)
      copyState = next
      updateCode()
    }

    titleButton.addEventListener('click', () => {
      state.collapsed = !state.collapsed
      content.style.display = state.collapsed ? 'none' : 'block'
      chevron.style.transform = `rotate(${state.collapsed ? 0 : 90}deg)`
      titleButton.setAttribute('aria-expanded', String(!state.collapsed))
    })

    content.append(note, codeWrap, copyState.button)
    host.append(header, content)
    updateCode()
    syncCardVisibility(component, host)
    window.setTimeout(upgradeCopyButton, 0)

    const panel = findPanel(component)
    if (panel) {
      state.copyObserver?.disconnect()
      state.copyObserver = new MutationObserver(() => upgradeCopyButton())
      state.copyObserver.observe(panel, { childList: true, subtree: true })
    }
  }

  return {
    name: 'ScalarAspNetCoreResponseTypes',
    props: ['operation'],
    render() {
      return null
    },
    mounted() {
      const host = ensureHost(this)
      if (!host) {
        return
      }

      const state = responseTypeStates.get(this) ?? {
        manual: undefined,
        detected: undefined,
        collapsed: true,
        toggleAttempt: 0,
        toggleRetry: undefined,
        visible: readBoolean(STORAGE_KEY_RESPONSE_TYPES_VISIBLE, true),
      }
      responseTypeStates.set(this, state)

      const scope = findScope(host)
      state.detected = findSnippetLanguage(scope, host)
      placeAtPanelEnd(this, host)
      syncCardVisibility(this, host)

      const snippetButton = [...(findPanel(this)?.querySelectorAll('button') ?? [])].find((button) =>
        (button.textContent || '').includes('Code Snippet'),
      )
      state.snippetExpanded = snippetButton?.getAttribute('aria-expanded') !== 'false'

      state.messageListener = () => render(this)
      window.addEventListener('scalar-aspnetcore:messages-changed', state.messageListener)

      const observer = new MutationObserver(() => {
        window.clearTimeout(state.timer)
        state.timer = window.setTimeout(() => {
          const currentHost = responseTypeHosts.get(this) ?? host
          if (!currentHost.isConnected) {
            return
          }

          // The panel may re-render the snippet; keep the card at the end of the request panel.
          placeAtPanelEnd(this, currentHost)
          syncCardVisibility(this, currentHost)

          const currentSnippet = [...(findPanel(this)?.querySelectorAll('button') ?? [])].find((button) =>
            (button.textContent || '').includes('Code Snippet'),
          )
          const expanded = currentSnippet?.getAttribute('aria-expanded') !== 'false'
          if (expanded && state.snippetExpanded === false) {
            state.snippetExpanded = true
            // Rebuild once the snippet (and its copy button) is visible, so the card can clone the real button.
            render(this)
            return
          }
          state.snippetExpanded = expanded

          const next = findSnippetLanguage(findScope(currentHost), currentHost)
          if (!next || next === state.detected) {
            return
          }
          state.detected = next
          // A new snippet language wins over a manual pick so the card keeps following the snippet.
          state.manual = undefined
          state.manualGroup = undefined
          state.manualClient = undefined
          render(this)
        }, 150)
      })
      observer.observe(scope, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['aria-expanded'],
      })
      state.observer = observer

      render(this)
    },
    updated() {
      render(this)
    },
    beforeUnmount() {
      const state = responseTypeStates.get(this)
      state?.observer?.disconnect()
      state?.copyObserver?.disconnect()
      window.clearTimeout(state?.toggleRetry)
      if (state?.messageListener) {
        window.removeEventListener('scalar-aspnetcore:messages-changed', state.messageListener)
      }
      responseTypeStates.delete(this)
      responseTypeHosts.get(this)?.remove()
      responseTypeHosts.delete(this)
    },
  }
}

// ---------------------------------------------------------------------------
// Client plugin
// ---------------------------------------------------------------------------

const REQUEST_CACHE_PREFIX = 'ScalarAspNetCoreCacheApi'
const REQUEST_CACHE_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'trace']

/**
 * Captures the request builder in the shape used by the Scalar client.
 *
 * `URLSearchParams` and `Headers` are stored as entry arrays so the snapshot stays plain JSON while keeping the
 * original Scalar request structure.
 */
export const serializeRequestBuilder = (builder) => ({
  method: String(builder?.method ?? '').toUpperCase(),
  baseUrl: builder?.baseUrl ?? '',
  proxyUrl: builder?.proxyUrl ?? '',
  path: {
    raw: builder?.path?.raw ?? '',
    variables: builder?.path?.variables ?? {},
  },
  query: [...(builder?.query?.entries?.() ?? [])],
  headers: [...(builder?.headers?.entries?.() ?? [])],
  body: builder?.body ?? null,
  cookies: builder?.cookies ?? [],
  security: builder?.security ?? [],
  cache: builder?.cache ?? 'default',
})

const REQUEST_SECTION_TABLE_INDEX = {
  path: 0,
  variables: 0,
  cookie: 1,
  header: 2,
  headers: 2,
  query: 3,
}

const requestDocumentKey = (documentRef) => {
  const explicit =
    documentRef?.slug ??
    documentRef?.name ??
    documentRef?.['x-scalar-active-document'] ??
    documentRef?.['x-scalar-document-name']
  if (typeof explicit === 'string' && explicit.trim()) {
    return explicit.trim()
  }

  const source = documentRef?.servers?.find((server) => typeof server?.url === 'string')?.url ?? ''
  return `${window.location.pathname}|${source}`
}

const legacyRequestDocumentKey = (documentRef) =>
  `${window.location.pathname}|${documentRef?.info?.title ?? ''}|${documentRef?.info?.version ?? ''}`

const requestCacheKey = (documentRef, method, path, legacy = false) =>
  `${REQUEST_CACHE_PREFIX}:${legacy ? legacyRequestDocumentKey(documentRef) : requestDocumentKey(documentRef)}:${String(method).toLowerCase()}:${path}`

const saveRequestCache = (documentRef, builder) => {
  try {
    const snapshot = serializeRequestBuilder(builder)
    if (!snapshot.path.raw) {
      return
    }

    // Global parameters are injected into the request list for display; they are not part of the operation draft.
    snapshot.query = snapshot.query.filter(([name, value]) => !isGlobalRequestValue('query', name, value))
    snapshot.headers = snapshot.headers.filter(([name, value]) => !isGlobalRequestValue('header', name, value))

    window.localStorage.setItem(
      requestCacheKey(documentRef, snapshot.method, snapshot.path.raw),
      JSON.stringify(snapshot),
    )
  } catch {
    // Storage can be unavailable or full. Request caching is best effort.
  }
}

const loadRequestCache = (documentRef, method, path) => {
  try {
    for (const legacy of [false, true]) {
      const raw = window.localStorage.getItem(requestCacheKey(documentRef, method, path, legacy))
      if (!raw) {
        continue
      }

      const snapshot = JSON.parse(raw)
      return snapshot && typeof snapshot === 'object' ? snapshot : undefined
    }

    return undefined
  } catch {
    return undefined
  }
}

const readCurrentRequestTarget = () => {
  const bar = document.querySelector('.address-bar-bg-states')
  if (!bar) {
    return undefined
  }

  const text = bar.textContent || ''
  const leaves = [...bar.querySelectorAll('*')].filter((element) => element.children.length === 0)
  const methodElement = leaves.find((element) =>
    /^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|TRACE)$/i.test((element.textContent || '').trim()),
  )
  const pathElement = leaves.find((element) => (element.textContent || '').trim().startsWith('/'))
  let path = bar.querySelector('.endpoint-path')?.textContent?.trim() ?? pathElement?.textContent?.trim()
  const method = methodElement?.textContent?.trim() || (text.match(/^(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|TRACE)\b/) ?? [])[1]
  if (!path) {
    path = (text.match(/^(?:GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD|TRACE)\s*(\/.+?)(?:复制 URL|Copy URL|发送|Send|$)/) ?? [])[1]
  }

  return path && method ? { method: method.toLowerCase(), path: path.trim() } : undefined
}


const findRequestPanel = () => {
  const addressBar = document.querySelector('.address-bar-bg-states')
  const sendButton = [...document.querySelectorAll('button')].find((button) => {
    const text = (button.textContent || '').replace(/\s+/g, ' ')
    return (
      /Send (get|post|put|patch|delete|options|head|trace) request to/i.test(text) ||
      /发送.*\b(get|post|put|patch|delete|options|head|trace)\b.*请求/i.test(text)
    )
  })
  const anchor = addressBar ?? sendButton

  if (!anchor) {
    return undefined
  }

  return (
    anchor.closest('[role="dialog"], .scalar-container, .scalar-app') ??
    anchor.closest('[role="tabpanel"]') ??
    document.body
  )
}

const isKeyEditor = (editor) => /(key|键)/i.test(editor.getAttribute('aria-label') || '')
const isValueEditor = (editor) => /(value|值)/i.test(editor.getAttribute('aria-label') || '')

const findKeyEditor = (panel, name) =>
  [...panel.querySelectorAll('.code-input-lite__editor')].find(
    (editor) => isKeyEditor(editor) && (editor.textContent || '').trim() === name,
  )

const findValueEditor = (keyEditor) => {
  let node = keyEditor
  for (let level = 0; node && level < 6; level += 1) {
    const value = [...(node.querySelectorAll?.('.code-input-lite__editor') ?? [])].find(
      (editor) => editor !== keyEditor && isValueEditor(editor),
    )
    if (value) {
      return value
    }
    node = node.parentElement
  }

  return undefined
}

const setEditorText = (editor, value) => {
  if (!editor || !value) {
    return false
  }

  if ((editor.textContent || '').trim() !== '') {
    return false
  }

  editor.focus()
  const selection = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(editor)
  selection?.removeAllRanges()
  selection?.addRange(range)
  document.execCommand('insertText', false, value)

  if ((editor.textContent || '').trim() !== value) {
    editor.textContent = value
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }))
  }

  return true
}

const setInputValue = (input, value) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  if (setter) {
    setter.call(input, value)
  } else {
    input.value = value
  }

  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

const toPairs = (value) => {
  if (Array.isArray(value)) {
    return value.filter((entry) => Array.isArray(entry) && entry.length >= 2)
  }

  return Object.entries(value ?? {})
}

const findSectionTable = (panel, section) => {
  const index = REQUEST_SECTION_TABLE_INDEX[section]
  if (index === undefined) {
    return panel
  }

  const tables = [...panel.querySelectorAll('.scalar-data-table')]
  return tables[index] ?? panel
}

const restoreRows = (panel, entries, section) => {
  for (const [name, value] of toPairs(entries)) {
    if (!name || value === undefined || value === null || value === '') {
      continue
    }

    const table = findSectionTable(panel, section)
    const scope = table ?? panel
    let keyEditor = findKeyEditor(scope, name)
    let added = false
    if (!keyEditor) {
      keyEditor = [...scope.querySelectorAll('.code-input-lite__editor')].find(
        (editor) => isKeyEditor(editor) && (editor.textContent || '').trim() === '',
      )
      if (keyEditor) {
        added = setEditorText(keyEditor, String(name))
      }
    }

    if (!keyEditor) {
      continue
    }

    const currentKeyEditor = added ? (findKeyEditor(scope, String(name)) ?? keyEditor) : keyEditor
    setEditorText(findValueEditor(currentKeyEditor), String(value))
  }
}

const restoreSecurity = (panel, security) => {
  for (const entry of Array.isArray(security) ? security : []) {
    if (!entry?.name || !entry?.value) {
      continue
    }

    const keyEditor =
      [...panel.querySelectorAll('.code-input-lite__editor')].find(
        (editor) => (editor.textContent || '').trim() === entry.name,
      ) ?? findKeyEditor(panel, entry.name)
    if (!keyEditor) {
      continue
    }

    setEditorText(findValueEditor(keyEditor), entry.value)

    let node = keyEditor
    for (let level = 0; node && level < 6; level += 1) {
      const input = node.querySelector?.('input')
      if (input) {
        setInputValue(input, entry.value)
        break
      }
      node = node.parentElement
    }
  }
}

const restoreBody = (panel, body) => {
  const value = typeof body?.value === 'string' ? body.value : ''
  if (!value) {
    return true
  }

  const content = panel.querySelector('.cm-content')
  if (!content) {
    return false
  }

  if ((content.textContent || '').trim() !== '') {
    return true
  }

  content.focus()
  const selection = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(content)
  selection?.removeAllRanges()
  selection?.addRange(range)
  document.execCommand('insertText', false, value)
  return true
}

const applyRequestSnapshot = (panel, snapshot, state) => {
  restoreRows(panel, snapshot.query, 'query')
  restoreRows(panel, snapshot.headers, 'header')
  restoreRows(panel, snapshot.cookies, 'cookie')
  restoreRows(panel, snapshot.path?.variables, 'path')

  restoreSecurity(panel, snapshot.security)

  if (typeof snapshot.body?.value === 'string' && snapshot.body.value) {
    if (!panel.querySelector('.cm-content')) {
      if (!state.bodyClicked) {
        state.bodyClicked = true
        const bodyButton = [...panel.querySelectorAll('button')].find(
          (button) => (button.textContent || '').trim() === 'Body',
        )
        bodyButton?.click()
        return false
      }

      return true
    }

    restoreBody(panel, snapshot.body)
  }

  return true
}

let requestRestoreToken = 0

const scheduleRequestRestore = (documentRef, onDone) => {
  const token = ++requestRestoreToken
  const state = { bodyClicked: false }
  let attempts = 0
  let snapshot
  let finished = false

  const finish = () => {
    if (finished) {
      return
    }

    finished = true
    onDone?.()
  }

  const attempt = () => {
    if (token !== requestRestoreToken) {
      return
    }

    if (!snapshot) {
      const target = readCurrentRequestTarget()
      if (target) {
        snapshot = loadRequestCache(documentRef, target.method, target.path)
        if (!snapshot) {
          finish()
          return
        }
      }
    }

    if (!snapshot) {
      if (attempts++ < 600) {
        window.setTimeout(attempt, 100)
      } else {
        finish()
      }
      return
    }

    const panel = findRequestPanel()
    if (panel && panel.querySelector('.code-input-lite__editor') && applyRequestSnapshot(panel, snapshot, state)) {
      finish()
      return
    }

    if (attempts++ < 600) {
      window.setTimeout(attempt, 100)
    } else {
      finish()
    }
  }

  window.setTimeout(attempt, 0)
}

const GLOBAL_PARAMETERS_KEY = 'ScalarAspNetCoreGlobalParameters:v1'

const loadGlobalParameters = () => {
  try {
    const raw = window.localStorage.getItem(GLOBAL_PARAMETERS_KEY)
    const value = raw ? JSON.parse(raw) : []
    return Array.isArray(value)
      ? value.filter(
          (entry) =>
            entry &&
            typeof entry === 'object' &&
            (entry.type === 'header' || entry.type === 'query'),
        )
      : []
  } catch {
    return []
  }
}

const isGlobalRequestValue = (type, name, value) =>
  loadGlobalParameters().some((entry) => {
    if (!entry?.enabled || !entry.name || entry.value !== value) {
      return false
    }

    if (entry.type !== type) {
      return false
    }

    return type === 'query'
      ? entry.name === name
      : String(entry.name).toLowerCase() === String(name).toLowerCase()
  })

const saveGlobalParameters = (entries) => {
  try {
    window.localStorage.setItem(GLOBAL_PARAMETERS_KEY, JSON.stringify(entries))
  } catch {
    // Storage can be unavailable or full. Global parameters stay in memory for this page.
  }
}

const applyGlobalParameters = (builder) => {
  for (const entry of loadGlobalParameters()) {
    if (!entry?.enabled || !entry.name || typeof entry.value !== 'string' || entry.value === '') {
      continue
    }

    const name = String(entry.name)
    const value = entry.value

    if (entry.type === 'header') {
      if (!builder.headers?.has?.(name)) {
        builder.headers?.set?.(name, value)
      }
    } else if (entry.type === 'query') {
      if (!builder.query?.has?.(name)) {
        builder.query?.set?.(name, value)
      }
    }
  }
}

const GLOBAL_DISPLAY_STATE = { added: [], filled: [], signature: undefined, panel: undefined }

const GLOBAL_SECTION_LABELS = {
  header: ['Headers', 'Request Headers', '请求头'],
  query: ['Query Parameters', 'Query', '查询参数'],
}

const sectionHeadings = (panel) => {
  const labels = Object.values(GLOBAL_SECTION_LABELS).flat()
  return [...panel.querySelectorAll('button, h2, h3, h4, div, span')]
    .map((element) => {
      const text = (element.textContent || '').trim()
      const type = Object.entries(GLOBAL_SECTION_LABELS).find(([, values]) => values.includes(text))?.[0]
      return type ? { element, type } : undefined
    })
    .filter(Boolean)
}

const sectionTypeOf = (headings, editor) => {
  let type
  for (const heading of headings) {
    if (heading.element.compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING) {
      type = heading.type
    }
  }
  return type
}

const findRowElement = (keyEditor) => {
  let node = keyEditor
  while (node) {
    if (node.querySelector?.('.code-input-lite__editor[aria-label=" Value"]')) {
      return node
    }
    node = node.parentElement
  }
  return undefined
}

const clearEditor = (editor) => {
  if (!editor?.isConnected) {
    return
  }

  editor.focus()
  const selection = window.getSelection()
  const range = document.createRange()
  range.selectNodeContents(editor)
  selection?.removeAllRanges()
  selection?.addRange(range)
  document.execCommand('delete')

  if ((editor.textContent || '') !== '') {
    editor.textContent = ''
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }))
  }
}

const clearGlobalDisplay = () => {
  for (const entry of GLOBAL_DISPLAY_STATE.added) {
    clearEditor(entry.valueEditor)
    clearEditor(entry.keyEditor)
  }

  for (const entry of GLOBAL_DISPLAY_STATE.filled) {
    if (entry.valueEditor?.isConnected && (entry.valueEditor.textContent || '') === entry.value) {
      clearEditor(entry.valueEditor)
    }
  }

  GLOBAL_DISPLAY_STATE.added = []
  GLOBAL_DISPLAY_STATE.filled = []
  GLOBAL_DISPLAY_STATE.signature = undefined
  GLOBAL_DISPLAY_STATE.panel = undefined
}

const applyGlobalDisplay = () => {
  const panel = findRequestPanel()
  if (!panel) {
    return false
  }

  const entries = loadGlobalParameters().filter((entry) => entry.enabled && entry.name && entry.value)
  const signature = JSON.stringify(entries)

  if (GLOBAL_DISPLAY_STATE.panel !== panel || GLOBAL_DISPLAY_STATE.signature !== signature) {
    clearGlobalDisplay()
    GLOBAL_DISPLAY_STATE.panel = panel
    GLOBAL_DISPLAY_STATE.signature = signature
  }

  if (entries.length === 0) {
    return true
  }

  const headings = sectionHeadings(panel)

  for (const entry of entries) {
    // Re-read the editors after every insertion: a blank row is rendered asynchronously.
    const keyEditors = [...panel.querySelectorAll('.code-input-lite__editor[aria-label=" Key"]')]
    const existing = keyEditors.find(
      (editor) =>
        (editor.textContent || '').trim() === entry.name && sectionTypeOf(headings, editor) === entry.type,
    )
    if (existing) {
      const valueEditor = findValueEditor(existing)
      if (valueEditor && (valueEditor.textContent || '').trim() === '') {
        setEditorText(valueEditor, entry.value)
        GLOBAL_DISPLAY_STATE.filled.push({ valueEditor, value: entry.value })
      }
      continue
    }

    const blank = keyEditors.find(
      (editor) => (editor.textContent || '').trim() === '' && sectionTypeOf(headings, editor) === entry.type,
    )
    if (!blank) {
      return false
    }

    setEditorText(blank, entry.name)
    const valueEditor = findValueEditor(blank)
    if (!valueEditor) {
      return false
    }

    setEditorText(valueEditor, entry.value)
    const row = findRowElement(blank)
    row?.setAttribute('data-scalar-global-row', 'true')
    GLOBAL_DISPLAY_STATE.added.push({ keyEditor: blank, valueEditor })
  }

  return true
}

let globalDisplayToken = 0

const scheduleGlobalDisplay = () => {
  const token = ++globalDisplayToken
  let attempts = 0

  const attempt = () => {
    if (token !== globalDisplayToken) {
      return
    }

    if (applyGlobalDisplay()) {
      return
    }

    if (attempts++ < 50) {
      window.setTimeout(attempt, 100)
    }
  }

  window.setTimeout(attempt, 0)
}

const mountGlobalParameters = ({ messages }) => {
  let dialog
  let closeHandler

  const countEnabled = () =>
    loadGlobalParameters().filter((entry) => entry.enabled && entry.name && entry.value).length

  const updateBadge = (item) => {
    const badge = item?.querySelector('[data-scalar-global-parameters-badge]')
    if (badge) {
      const next = countEnabled() > 0 ? String(countEnabled()) : ''
      if (badge.textContent !== next) {
        badge.textContent = next
      }
    }
  }

  const ensureItem = () => {
    const list = document.querySelector('.scalar-sidebar-items')
    if (!list) {
      return
    }

    let item = list.querySelector('[data-scalar-global-parameters]')
    if (!item) {
      item = document.createElement('li')
      item.className = 'group/item flex flex-col text-base relative'
      item.setAttribute('data-scalar-global-parameters', 'true')

      const link = document.createElement('a')
      link.className =
        'scalar-sidebar-button group/button peer/button flex items-stretch rounded p-2 font-sidebar text-base/4 text-sidebar-c-2 no-underline wrap-break-word hover:bg-sidebar-b-hover hover:text-sidebar-c-hover'
      link.href = '#'
      link.setAttribute('role', 'button')
      link.addEventListener('click', (event) => {
        event.preventDefault()
        openDialog()
      })

      const indent = document.createElement('div')
      indent.className = 'scalar-sidebar-indent flex justify-center -my-2'

      const label = document.createElement('div')
      label.className = 'group/button-label min-w-0 flex-1'
      label.textContent = messages.globalParameters

      const badge = document.createElement('span')
      badge.setAttribute('data-scalar-global-parameters-badge', 'true')
      badge.style.cssText = 'margin-left:6px;font-size:11px;color:var(--scalar-color-3,#888);'
      label.appendChild(badge)

      link.append(indent, label)
      item.appendChild(link)
      list.appendChild(item)
    }

    updateBadge(item)
  }

  const inputStyle =
    'min-width:0;border:1px solid var(--scalar-border-color, rgb(225, 225, 223));border-radius:4px;background:var(--scalar-background-1, #fff);color:var(--scalar-color-1, inherit);font:inherit;font-size:13px;padding:4px 6px;'

  const openDialog = () => {
    if (dialog) {
      return
    }

    const opener = document.activeElement
    const entries = loadGlobalParameters()

    const overlay = document.createElement('div')
    overlay.setAttribute('role', 'presentation')
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,0.4);'

    const panel = document.createElement('div')
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-modal', 'true')
    panel.setAttribute('aria-label', messages.globalParameters)
    panel.setAttribute('data-scalar-global-parameters-dialog', 'true')
    panel.style.cssText =
      'width:min(760px, 100%);max-height:min(80vh, 640px);overflow:auto;background:var(--scalar-background-1, #fff);border:1px solid var(--scalar-border-color, rgb(225, 225, 223));border-radius:8px;box-shadow:0 16px 48px rgba(0,0,0,0.2);padding:16px;font-family:var(--scalar-font, inherit);color:var(--scalar-color-1, inherit);'

    const title = document.createElement('div')
    title.style.cssText = 'font-size:16px;font-weight:600;margin-bottom:4px;'
    title.textContent = messages.globalParameters

    const hint = document.createElement('div')
    hint.style.cssText = 'font-size:12px;color:var(--scalar-color-3, #888);margin-bottom:12px;'
    hint.textContent = messages.globalParametersHint

    const rows = document.createElement('div')

    const renderRows = () => {
      rows.replaceChildren()

      for (const [index, entry] of entries.entries()) {
        const row = document.createElement('div')
        row.style.cssText =
          'display:grid;grid-template-columns:24px 110px minmax(100px, 1fr) minmax(140px, 1.4fr) 32px;gap:8px;align-items:center;margin-bottom:6px;'

        const enabled = document.createElement('input')
        enabled.type = 'checkbox'
        enabled.checked = entry.enabled !== false
        enabled.setAttribute('aria-label', messages.globalParameters)
        enabled.style.cssText = 'margin:0;accent-color:var(--scalar-color-accent, #0b6bcb);cursor:pointer;'
        enabled.addEventListener('change', () => {
          entry.enabled = enabled.checked
        })

        const type = document.createElement('select')
        type.style.cssText = `${inputStyle}cursor:pointer;`
        type.setAttribute('aria-label', messages.type)
        for (const [value, label] of [
          ['header', messages.header],
          ['query', messages.query],
        ]) {
          const option = document.createElement('option')
          option.value = value
          option.textContent = label
          option.selected = entry.type === value
          type.appendChild(option)
        }
        type.value = entry.type === 'query' ? 'query' : 'header'
        type.addEventListener('change', () => {
          entry.type = type.value
        })

        const name = document.createElement('input')
        name.type = 'text'
        name.value = entry.name ?? ''
        name.placeholder = messages.name
        name.setAttribute('aria-label', messages.name)
        name.style.cssText = inputStyle
        name.addEventListener('input', () => {
          entry.name = name.value
        })

        const value = document.createElement('input')
        value.type = 'text'
        value.value = entry.value ?? ''
        value.placeholder = messages.value
        value.setAttribute('aria-label', messages.value)
        value.style.cssText = inputStyle
        value.addEventListener('input', () => {
          entry.value = value.value
        })

        const remove = document.createElement('button')
        remove.type = 'button'
        remove.textContent = '×'
        remove.title = messages.delete
        remove.setAttribute('aria-label', messages.delete)
        remove.style.cssText =
          'border:0;background:transparent;color:var(--scalar-color-3, #888);font-size:18px;line-height:1;cursor:pointer;'
        remove.addEventListener('click', () => {
          entries.splice(index, 1)
          renderRows()
        })

        row.append(enabled, type, name, value, remove)
        rows.appendChild(row)
      }
    }

    const add = document.createElement('button')
    add.type = 'button'
    add.textContent = `+ ${messages.add}`
    add.style.cssText =
      'margin-top:4px;border:1px dashed var(--scalar-border-color, rgb(225, 225, 223));border-radius:4px;background:transparent;color:var(--scalar-color-2, inherit);font:inherit;font-size:13px;padding:4px 8px;cursor:pointer;'
    add.addEventListener('click', () => {
      entries.push({ enabled: true, type: 'header', name: '', value: '' })
      renderRows()
    })

    const footer = document.createElement('div')
    footer.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:16px;'

    const close = document.createElement('button')
    close.type = 'button'
    close.textContent = messages.close
    close.style.cssText = `${inputStyle}cursor:pointer;`
    close.addEventListener('click', closeDialog)

    const save = document.createElement('button')
    save.type = 'button'
    save.textContent = messages.save
    save.style.cssText = `${inputStyle}background:var(--scalar-color-accent, #0b6bcb);border-color:var(--scalar-color-accent, #0b6bcb);color:#fff;cursor:pointer;`
    save.addEventListener('click', () => {
      saveGlobalParameters(entries)
      const list = document.querySelector('.scalar-sidebar-items')
      if (list) {
        updateBadge(list.querySelector('[data-scalar-global-parameters]'))
      }
      scheduleGlobalDisplay()
      closeDialog()
    })

    footer.append(close, save)
    panel.append(title, hint, rows, add, footer)
    overlay.appendChild(panel)
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) {
        closeDialog()
      }
    })

    closeHandler = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closeDialog()
      }
    }
    document.addEventListener('keydown', closeHandler, true)

    renderRows()
    document.body.appendChild(overlay)
    dialog = overlay
    panel.querySelector('input')?.focus()

    function closeDialog() {
      document.removeEventListener('keydown', closeHandler, true)
      overlay.remove()
      dialog = undefined
      if (opener instanceof HTMLElement) {
        opener.focus()
      }
    }
  }

  ensureItem()
  let scheduled = false
  const observer = new MutationObserver(() => {
    if (scheduled) {
      return
    }

    scheduled = true
    window.setTimeout(() => {
      scheduled = false
      ensureItem()
    }, 100)
  })
  observer.observe(document.body, { childList: true, subtree: true })
}

const hideDeveloperToolbarActions = () => {
  if (typeof window === 'undefined') {
    return
  }

  const isHiddenAction = (text) =>
    /^(分享|share)$/i.test(text) ||
    /^(生成\s*sdk|generate\s*sdk)$/i.test(text) ||
    /^(部署.*|deploy.*)$/i.test(text)

  let scheduled = false
  const apply = () => {
    for (const toolbar of document.querySelectorAll('.references-shell-toolbar, .api-reference-toolbar')) {
      for (const button of toolbar.querySelectorAll('button')) {
        if (isHiddenAction((button.textContent || '').replace(/\s+/g, ' ').trim())) {
          button.style.display = 'none'
        }
      }
    }
  }

  apply()
  const observer = new MutationObserver(() => {
    if (scheduled) {
      return
    }

    scheduled = true
    window.setTimeout(() => {
      scheduled = false
      apply()
    }, 100)
  })
  observer.observe(document.body, { childList: true, subtree: true })
}

const createClientPlugin = (runtime, messages, features) => {
  const plugin = {
    hooks: {
      onRequestMount({ document, operation }) {
        runtime.document = document
        runtime.operation = operation

        if (features.has(FEATURES.requestCache)) {
          scheduleRequestRestore(
            document,
            features.has(FEATURES.globalParameters) ? scheduleGlobalDisplay : undefined,
          )
        } else if (features.has(FEATURES.globalParameters)) {
          scheduleGlobalDisplay()
        }
      },
      beforeRequest({ document, requestBuilder }) {
        if (features.has(FEATURES.requestCache)) {
          saveRequestCache(document, requestBuilder)
        }

        if (features.has(FEATURES.globalParameters)) {
          applyGlobalParameters(requestBuilder)
        }
      },
      responseReceived({ response, operation, document }) {
        runtime.operation = operation
        runtime.document = document

        const status = response?.status
        runtime.status = typeof status === 'number' ? status : undefined

        const contentType = response?.headers?.get?.('content-type')
        runtime.contentType = typeof contentType === 'string' ? contentType : ''

        // Keep the response value for the line annotations. The preview itself is not read, so the annotations also
        // work for long bodies where CodeMirror only renders the visible lines.
        runtime.bodyValue = undefined
        runtime.bodyToken = (runtime.bodyToken ?? 0) + 1
        const token = runtime.bodyToken

        try {
          runtime.bodyPromise = response
            .clone()
            .text()
            .then((text) => {
              if (runtime.bodyToken !== token) {
                return undefined
              }

              try {
                runtime.bodyValue = JSON.parse(text)
              } catch {
                runtime.bodyValue = undefined
              }

              return runtime.bodyValue
            })
            .catch(() => undefined)
        } catch {
          runtime.bodyPromise = undefined
        }
      },
    },
  }

  const components = {}

  if (features.has(FEATURES.responseDocs)) {
    components.response = {
      component: createResponseAnnotationsComponent({ runtime, messages }),
    }
  }

  if (features.has(FEATURES.responseTypes)) {
    components.request = {
      component: createResponseTypesComponent({ runtime, messages }),
    }
  }

  if (Object.keys(components).length > 0) {
    plugin.components = components
  }

  return plugin
}

/**
 * Creates the API reference plugin that registers the enabled client enhancements.
 */
export const createEnhancementsPlugin = ({
  features = [FEATURES.responseDocs, FEATURES.responseTypes, FEATURES.requestCache, FEATURES.globalParameters],
  language,
} = {}) => {
  const enabled = new Set(features)
  const messages = { ...(language ? resolveMessages(language) : detectMessages()) }
  const runtime = {
    operation: undefined,
    document: undefined,
    status: undefined,
    contentType: '',
    preferredLanguage: undefined,
    bodyValue: undefined,
    bodyPromise: undefined,
    bodyToken: 0,
  }
  const apiClientPlugins = []

  const hasClientEnhancement =
    enabled.has(FEATURES.responseDocs) ||
    enabled.has(FEATURES.responseTypes) ||
    enabled.has(FEATURES.requestCache) ||
    enabled.has(FEATURES.globalParameters)
  if (hasClientEnhancement && typeof window !== 'undefined') {
    apiClientPlugins.push(createClientPlugin(runtime, messages, enabled))
  }

  if (enabled.has(FEATURES.globalParameters) && typeof window !== 'undefined') {
    mountGlobalParameters({ messages })
  }

  if (typeof window !== 'undefined') {
    hideDeveloperToolbarActions()
  }

  return {
    name: PLUGIN_NAME,
    extensions: [],
    apiClientPlugins,
    hooks: {
      onInit(context = {}) {
        const preferred = preferredLanguageFromConfig(context.config)
        if (preferred) {
          runtime.preferredLanguage = preferred
        }

        const configuredLanguage =
          (typeof context.config?.localization?.locale === 'string' &&
            context.config.localization.locale.trim()) ||
          (typeof context.config?.language === 'string' && context.config.language.trim()) ||
          (typeof context.config?.locale === 'string' && context.config.locale.trim())
        if (configuredLanguage) {
          Object.assign(messages, resolveMessages(configuredLanguage))
          window.dispatchEvent(new Event('scalar-aspnetcore:messages-changed'))
        }
      },
    },
  }
}

/**
 * Default export consumed by the Scalar API reference plugin loader.
 */
export default function scalarAspNetCoreEnhancements() {
  const { features } = parseEnhancementsOptions(import.meta.url)
  return createEnhancementsPlugin({ features })
}

import type { JsonSchemaProperty, ToolDefinition } from '@gemini-chrome/shared';

export type GeminiSchemaType =
  | 'OBJECT'
  | 'STRING'
  | 'INTEGER'
  | 'NUMBER'
  | 'BOOLEAN'
  | 'ARRAY';

export interface GeminiSchemaNode {
  type: GeminiSchemaType;
  description?: string;
  enum?: string[];
  items?: GeminiSchemaNode;
  properties?: Record<string, GeminiSchemaNode>;
  required?: string[];
}

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters?: GeminiSchemaNode;
}

export interface OpenAiFunctionTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required?: string[];
    };
  };
}

export interface AnthropicTool {
  name: string;
  description: string;
  input_schema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

// Gemini REST OpenAPI Schema 易触发 400 的校验字段
const GEMINI_STRIPPED_FIELDS = new Set([
  'default',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'additionalProperties'
]);

const GEMINI_TYPE_MAP: Record<string, GeminiSchemaType> = {
  object: 'OBJECT',
  string: 'STRING',
  integer: 'INTEGER',
  number: 'NUMBER',
  boolean: 'BOOLEAN',
  array: 'ARRAY'
};

function toGeminiType(rawType: string | undefined): GeminiSchemaType {
  if (!rawType) return 'STRING';
  return GEMINI_TYPE_MAP[rawType.toLowerCase()] ?? 'STRING';
}

function sanitizeGeminiSchemaNode(
  prop: JsonSchemaProperty,
  isTopLevel: boolean
): GeminiSchemaNode {
  const type = toGeminiType(prop.type);
  const node: GeminiSchemaNode = { type };

  if (typeof prop.description === 'string' && prop.description.trim()) {
    node.description = prop.description;
  }

  if (Array.isArray(prop.enum) && prop.enum.length > 0 && type === 'STRING') {
    node.enum = prop.enum.map((v) => String(v));
  }

  if (type === 'ARRAY') {
    node.items = prop.items
      ? sanitizeGeminiSchemaNode(prop.items, false)
      : { type: 'STRING' };
  }

  if (type === 'OBJECT') {
    const sourceProps = prop.properties ?? {};
    const cleanedProps: Record<string, GeminiSchemaNode> = {};

    for (const [key, childProp] of Object.entries(sourceProps)) {
      if (!childProp || typeof childProp !== 'object') continue;
      cleanedProps[key] = sanitizeGeminiSchemaNode(childProp, false);
    }

    // 嵌套 OBJECT 在 Gemini REST 中禁止空 properties，补充通用占位字段以保证合法性
    if (!isTopLevel && Object.keys(cleanedProps).length === 0) {
      cleanedProps.arg = {
        type: 'STRING',
        description: '可选子工具参数字段'
      };
    }

    node.properties = cleanedProps;

    if (Array.isArray(prop.required) && prop.required.length > 0) {
      const validRequired = prop.required.filter((key) =>
        Object.prototype.hasOwnProperty.call(cleanedProps, key)
      );
      if (validRequired.length > 0) {
        node.required = validRequired;
      }
    }
  }

  return node;
}

function cloneOpenAiProperty(raw: unknown): unknown {
  if (Array.isArray(raw)) {
    return raw.map((item) => cloneOpenAiProperty(item));
  }
  if (!raw || typeof raw !== 'object') {
    return raw;
  }
  const src = raw as Record<string, unknown>;
  const cloned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(src)) {
    if (val === undefined) continue;
    cloned[key] = cloneOpenAiProperty(val);
  }
  return cloned;
}

/**
 * 将浏览器工具定义转换为 Gemini REST API functionDeclarations 格式。
 */
export function toGeminiFunctionDeclarations(
  tools: ToolDefinition[]
): GeminiFunctionDeclaration[] {
  return tools.map((tool) => {
    const cleaned = sanitizeGeminiSchemaNode(
      {
        type: tool.inputSchema.type,
        properties: tool.inputSchema.properties,
        required: tool.inputSchema.required
      },
      true
    );

    const hasProperties =
      cleaned.properties !== undefined &&
      Object.keys(cleaned.properties).length > 0;

    // 无参工具省略 parameters 字段，避免 Gemini REST 报空 OBJECT 400 错误
    if (!hasProperties) {
      return {
        name: tool.name,
        description: tool.description
      };
    }

    return {
      name: tool.name,
      description: tool.description,
      parameters: cleaned
    };
  });
}

function buildJsonSchemaParameters(tool: ToolDefinition): {
  type: 'object';
  properties: Record<string, unknown>;
  required?: string[];
} {
  const properties = cloneOpenAiProperty(tool.inputSchema.properties ?? {}) as Record<
    string,
    unknown
  >;
  const parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  } = {
    type: 'object',
    properties
  };
  if (Array.isArray(tool.inputSchema.required) && tool.inputSchema.required.length > 0) {
    parameters.required = [...tool.inputSchema.required];
  }
  return parameters;
}

/**
 * 将浏览器工具定义转换为标准 OpenAI Function Calling tools 数组。
 */
export function toOpenAiTools(tools: ToolDefinition[]): OpenAiFunctionTool[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: buildJsonSchemaParameters(tool)
    }
  }));
}

/**
 * 将浏览器工具定义转换为标准 Anthropic Messages API tools 数组。
 */
export function toAnthropicTools(tools: ToolDefinition[]): AnthropicTool[] {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: buildJsonSchemaParameters(tool)
  }));
}

export function isGeminiStrippedField(fieldName: string): boolean {
  return GEMINI_STRIPPED_FIELDS.has(fieldName);
}

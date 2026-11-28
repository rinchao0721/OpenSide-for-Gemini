// 按模型 id/展示名识别所属模型系列，用于标签组等只需系列名的场景
const MODEL_FAMILY_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/claude/, 'Claude'],
  [/gemini/, 'Gemini'],
  [/gemma/, 'Gemma'],
  [/deepseek/, 'DeepSeek'],
  [/(^|[/:])(chat)?gpt|(^|[/:])o\d+(-|$)/, 'GPT'],
  [/qwen|qwq/, 'Qwen'],
  [/glm/, 'GLM'],
  [/kimi|moonshot/, 'Kimi'],
  [/grok/, 'Grok'],
  [/llama/, 'Llama'],
  [/mistral|mixtral|codestral|magistral/, 'Mistral'],
  [/doubao/, 'Doubao'],
  [/minimax|abab/, 'MiniMax'],
  [/hunyuan/, 'Hunyuan'],
  [/ernie/, 'ERNIE']
];

export function resolveModelFamilyName(modelId: string, label?: string): string | null {
  const candidates = [modelId, label ?? '']
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  for (const [pattern, family] of MODEL_FAMILY_RULES) {
    if (candidates.some((c) => pattern.test(c))) return family;
  }
  return null;
}

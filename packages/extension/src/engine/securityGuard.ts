import {
  DEFAULT_AGENT_CONFIG,
  DEFAULT_SECURITY_CONFIG,
  type AgentConfig,
  type BrowserToolName,
  type PermissionRequest,
  type SecurityConfig
} from '@gemini-chrome/shared';

export const SETTINGS_STORAGE_KEY = 'gemini_chrome_settings_v1';

const RESTRICTED_EXACT_SCHEMES = [
  'chrome://',
  'chrome-extension://',
  'edge://',
  'about:',
  'devtools://',
  'view-source:',
  'chrome-search://',
  'data:',
  'javascript:'
];

const SOFT_RESTRICTED_SCHEMES = ['file:', 'blob:', 'filesystem:'];

const RESTRICTED_WEBSTORE_PREFIXES = [
  'https://chrome.google.com/webstore',
  'https://chromewebstore.google.com'
];

const READ_AND_META_TOOLS: ReadonlySet<BrowserToolName> = new Set([
  'read_page',
  'get_page_text',
  'find',
  'read_console_messages',
  'read_network_requests',
  'tabs_context',
  'tabs_context_mcp',
  'tabs_create',
  'tabs_create_mcp',
  'tabs_close_mcp',
  'shortcuts_list',
  'update_plan',
  'turn_answer_start',
  'gif_creator'
]);

const PURE_META_TOOLS: ReadonlySet<BrowserToolName> = new Set([
  'tabs_context',
  'tabs_context_mcp',
  'shortcuts_list',
  'update_plan',
  'turn_answer_start',
  'gif_creator'
]);

interface StoredSettingsShape {
  security?: Partial<SecurityConfig>;
  agentConfig?: AgentConfig;
  profiles?: Array<AgentConfig & { id?: string }>;
  activeProfileId?: string;
}

function globToRegex(pattern: string, allowSlashInWildcard: boolean): RegExp {
  const wildcard = allowSlashInWildcard ? '.*' : '[^/]*';
  const body = pattern
    .split('*')
    .map((segment) => segment.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join(wildcard);
  return new RegExp(`^${body}$`, 'i');
}

function stripHttpAndWww(value: string, stripWww: boolean): string {
  let result = value.trim().toLowerCase();
  if (result.startsWith('https://')) {
    result = result.slice('https://'.length);
  } else if (result.startsWith('http://')) {
    result = result.slice('http://'.length);
  }
  if (stripWww && result.startsWith('www.')) {
    result = result.slice('www.'.length);
  }
  return result;
}

function splitHostAndPath(normalized: string): { host: string; path: string } {
  const slashIndex = normalized.indexOf('/');
  if (slashIndex === -1) {
    return { host: normalized, path: '/' };
  }
  return {
    host: normalized.slice(0, slashIndex),
    path: normalized.slice(slashIndex) || '/'
  };
}

function hasCustomScheme(value: string): boolean {
  const idx = value.indexOf('://');
  if (idx <= 0) {
    return /^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:/i.test(value);
  }
  const scheme = value.slice(0, idx).toLowerCase();
  return scheme !== 'http' && scheme !== 'https';
}

function normalizeHostname(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.+$/, '');
}

function parseHttpLikeUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed);
    } catch {
      return null;
    }
  }
  if (hasCustomScheme(trimmed) || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return null;
  }
  try {
    return new URL(`https://${trimmed}`);
  } catch {
    return null;
  }
}

function getSoftRestrictedScheme(url: string): string | null {
  const lower = url.trim().toLowerCase();
  return SOFT_RESTRICTED_SCHEMES.find((scheme) => lower.startsWith(scheme)) ?? null;
}

function isSoftRestrictedAllowed(url: string, security?: SecurityConfig): boolean {
  if (!security?.allowedDomains?.length) return false;
  const scheme = getSoftRestrictedScheme(url);
  if (!scheme) return false;
  return security.allowedDomains.some((rule) => {
    const lowerRule = rule.trim().toLowerCase();
    return lowerRule.startsWith(scheme) && matchDomainPattern(url, rule);
  });
}

export function extractDomain(url: string): string {
  const raw = url.trim();
  if (!raw) return '';
  if (hasCustomScheme(raw)) {
    const softScheme = getSoftRestrictedScheme(raw);
    if (softScheme === 'blob:' || softScheme === 'filesystem:') {
      const inner = raw.slice(softScheme.length);
      if (/^https?:\/\//i.test(inner)) {
        const parsedInner = parseHttpLikeUrl(inner);
        return parsedInner ? normalizeHostname(parsedInner.hostname).replace(/^www\./, '') : '';
      }
    }
    try {
      const parsed = new URL(raw);
      return normalizeHostname(parsed.hostname);
    } catch {
      return '';
    }
  }
  const parsed = parseHttpLikeUrl(raw);
  if (!parsed || !parsed.hostname) return '';
  return normalizeHostname(parsed.hostname).replace(/^www\./, '');
}

export function isHardRestrictedBrowserUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return true;
  if (RESTRICTED_EXACT_SCHEMES.some((prefix) => trimmed.startsWith(prefix))) {
    return true;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = parseHttpLikeUrl(trimmed);
    if (!parsed || !parsed.hostname) return true;
    const host = normalizeHostname(parsed.hostname);
    const path = parsed.pathname.toLowerCase();
    if (
      host === 'chromewebstore.google.com' ||
      (host === 'chrome.google.com' && path.startsWith('/webstore'))
    ) {
      return true;
    }
  }
  if (RESTRICTED_WEBSTORE_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return true;
  }
  return false;
}

export function isRestrictedBrowserUrl(url: string, security?: SecurityConfig): boolean {
  if (isHardRestrictedBrowserUrl(url)) {
    return true;
  }
  if (getSoftRestrictedScheme(url)) {
    return !isSoftRestrictedAllowed(url, security);
  }
  return false;
}

export function matchDomainPattern(url: string, pattern: string): boolean {
  const rawUrl = url.trim();
  const rawPattern = pattern.trim().toLowerCase();
  if (!rawUrl || !rawPattern) return false;

  // 协议前缀模式（如 chrome://*、file:///C:/dev/*）直接匹配完整 URL
  if (hasCustomScheme(rawPattern)) {
    return globToRegex(rawPattern, true).test(rawUrl.toLowerCase());
  }

  // 非 http(s) 的受限协议 URL 不匹配普通域名规则
  if (hasCustomScheme(rawUrl)) {
    return false;
  }

  const parsedUrl = parseHttpLikeUrl(rawUrl);
  if (!parsedUrl || !parsedUrl.hostname) {
    return false;
  }
  const targetHost = normalizeHostname(parsedUrl.hostname);
  const targetHostNoWww = targetHost.replace(/^www\./, '');
  const targetPath = (parsedUrl.pathname || '/').toLowerCase();

  const normalizedPattern = stripHttpAndWww(rawPattern, true);
  if (!normalizedPattern) return false;

  const patternHasPath = normalizedPattern.includes('/');
  const effectivePattern = patternHasPath
    ? normalizedPattern
    : `${normalizedPattern}/*`;

  const { host: rawPatternHost, path: patternPath } = splitHostAndPath(effectivePattern);
  const hostNoUser = rawPatternHost.includes('@')
    ? rawPatternHost.slice(rawPatternHost.lastIndexOf('@') + 1)
    : rawPatternHost;
  const patternHost = normalizeHostname(hostNoUser.split(':')[0] ?? hostNoUser).replace(
    /^www\./,
    ''
  );
  if (!patternHost) return false;

  const pathRegex = globToRegex(patternPath, true);
  if (!pathRegex.test(targetPath)) {
    return false;
  }

  if (!patternHost.includes('*')) {
    return (
      targetHost === patternHost ||
      targetHost.endsWith(`.${patternHost}`) ||
      targetHostNoWww === patternHost ||
      targetHostNoWww.endsWith(`.${patternHost}`)
    );
  }

  const hostRegex = globToRegex(patternHost, false);
  if (hostRegex.test(targetHost) || hostRegex.test(targetHostNoWww)) {
    return true;
  }

  if (patternHost.startsWith('*.')) {
    const apexRegex = globToRegex(patternHost.slice(2), false);
    return apexRegex.test(targetHost) || apexRegex.test(targetHostNoWww);
  }

  return false;
}

// 完全访问模式下跳过黑名单与受限页拦截；仅登记运行时副本，持久化配置无法携带该标记
const unrestrictedConfigs = new WeakSet<SecurityConfig>();

export function withFullAccessBypass(security: SecurityConfig): SecurityConfig {
  const copy: SecurityConfig = { ...security };
  unrestrictedConfigs.add(copy);
  return copy;
}

export function isUrlGuardBypassed(security: SecurityConfig): boolean {
  return unrestrictedConfigs.has(security);
}

export interface UrlAccessResult {
  allowed: boolean;
  reason?: 'restricted' | 'blocked';
  matchedRule?: string;
  domain: string;
}

export function checkUrlAccess(
  url: string,
  security: SecurityConfig
): UrlAccessResult {
  const domain = extractDomain(url);
  const trimmed = url.trim();

  if (!trimmed) {
    return { allowed: false, reason: 'restricted', domain };
  }

  if (isUrlGuardBypassed(security)) {
    return { allowed: true, domain };
  }

  // 解析失败的 http(s) URL 直接视为受限
  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = parseHttpLikeUrl(trimmed);
    if (!parsed || !parsed.hostname) {
      return {
        allowed: false,
        reason: 'restricted',
        matchedRule: trimmed,
        domain
      };
    }
  }

  // 先匹配用户显式配置的黑名单规则（如 chrome://* 或 *.bank.*），优先级高于白名单
  for (const rule of security.blockedDomains) {
    if (matchDomainPattern(trimmed, rule)) {
      return {
        allowed: false,
        reason: 'blocked',
        matchedRule: rule,
        domain
      };
    }
  }

  if (isRestrictedBrowserUrl(trimmed, security)) {
    return {
      allowed: false,
      reason: 'restricted',
      matchedRule: trimmed.split('/')[0] || trimmed,
      domain
    };
  }

  return { allowed: true, domain };
}

function isDomainWhitelisted(target: string, security: SecurityConfig): boolean {
  if (!target.trim()) return false;
  return security.allowedDomains.some((rule) => matchDomainPattern(target, rule));
}

function buildPermissionRequest(
  toolName: BrowserToolName,
  domain: string,
  input: Record<string, unknown>,
  riskLevel: 'normal' | 'high'
): PermissionRequest {
  const targetCandidate =
    (typeof input.url === 'string' && input.url) ||
    (typeof input.ref === 'string' && input.ref) ||
    (typeof input.action === 'string' && input.action) ||
    domain ||
    '当前页面';

  return {
    id: `perm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    domain: extractDomain(domain) || domain || 'unknown',
    actionLabel: toolName,
    targetLabel: String(targetCandidate).slice(0, 120),
    riskLevel,
    status: 'pending'
  };
}

export interface ToolPermissionEvaluation {
  decision: 'allow' | 'ask' | 'block';
  permissionRequest?: PermissionRequest;
  matchedRule?: string;
  blockReason?: 'restricted' | 'blocked';
}

export function evaluateToolPermission(
  toolName: BrowserToolName,
  input: Record<string, unknown>,
  domain: string,
  agentConfig: AgentConfig,
  security: SecurityConfig
): ToolPermissionEvaluation {
  // navigate 优先校检目标 URL 安全性
  if (toolName === 'navigate') {
    const targetUrl = typeof input.url === 'string' ? input.url : domain;
    const access = checkUrlAccess(targetUrl, security);
    if (!access.allowed) {
      return {
        decision: 'block',
        matchedRule: access.matchedRule,
        blockReason: access.reason
      };
    }
    const targetDomain = access.domain || domain;
    const whitelisted = isDomainWhitelisted(targetUrl, security);
    if (
      whitelisted ||
      agentConfig.permissionMode === 'auto' ||
      agentConfig.permissionMode === 'full' ||
      agentConfig.autoApprove.clickAndInput
    ) {
      return { decision: 'allow' };
    }
    return {
      decision: 'ask',
      permissionRequest: buildPermissionRequest(toolName, targetDomain, input, 'normal')
    };
  }

  // 检查当前页面域名是否触发黑名单或受限页
  const trimmedDomain = domain.trim();
  if (trimmedDomain && !isUrlGuardBypassed(security)) {
    for (const rule of security.blockedDomains) {
      if (matchDomainPattern(trimmedDomain, rule)) {
        return {
          decision: 'block',
          matchedRule: rule,
          blockReason: 'blocked'
        };
      }
    }
    if (!PURE_META_TOOLS.has(toolName) && isRestrictedBrowserUrl(trimmedDomain, security)) {
      return {
        decision: 'block',
        matchedRule: trimmedDomain,
        blockReason: 'restricted'
      };
    }
  }

  // 新建标签页若附带 URL，也需检查目标 URL
  if (
    (toolName === 'tabs_create' || toolName === 'tabs_create_mcp') &&
    typeof input.url === 'string' &&
    input.url.trim()
  ) {
    const targetAccess = checkUrlAccess(input.url, security);
    if (!targetAccess.allowed) {
      return {
        decision: 'block',
        matchedRule: targetAccess.matchedRule,
        blockReason: targetAccess.reason
      };
    }
  }

  // 批处理逐项聚合最高风险决策：任一步骤 block 整批 block；任一步骤 ask 聚合为整批授权
  if (toolName === 'browser_batch') {
    const steps = Array.isArray(input.steps) ? input.steps : [];
    const stepTools: string[] = [];
    let hasAsk = false;
    let maxRiskLevel: 'normal' | 'high' = 'normal';

    for (const rawStep of steps) {
      if (!rawStep || typeof rawStep !== 'object') continue;
      const step = rawStep as Record<string, unknown>;
      const stepTool =
        typeof step.toolName === 'string'
          ? (step.toolName as BrowserToolName)
          : typeof step.tool === 'string'
            ? (step.tool as BrowserToolName)
            : 'computer';
      const stepInput =
        step.input && typeof step.input === 'object'
          ? (step.input as Record<string, unknown>)
          : step;
      stepTools.push(stepTool);

      const evaluated = evaluateToolPermission(
        stepTool,
        stepInput,
        domain,
        agentConfig,
        security
      );
      if (evaluated.decision === 'block') {
        return evaluated;
      }
      if (evaluated.decision === 'ask') {
        hasAsk = true;
        if (evaluated.permissionRequest?.riskLevel === 'high') {
          maxRiskLevel = 'high';
        }
      }
    }

    if (hasAsk) {
      return {
        decision: 'ask',
        permissionRequest: {
          id: `perm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          domain: extractDomain(domain) || domain || 'unknown',
          actionLabel: 'browser_batch',
          targetLabel: (stepTools.join(' → ') || 'browser_batch').slice(0, 120),
          riskLevel: maxRiskLevel,
          status: 'pending'
        }
      };
    }

    return { decision: 'allow' };
  }

  // 纯元工具直接放行
  if (PURE_META_TOOLS.has(toolName)) {
    return { decision: 'allow' };
  }

  const whitelisted = isDomainWhitelisted(trimmedDomain, security);
  const isFull = agentConfig.permissionMode === 'full';
  const isAuto = agentConfig.permissionMode === 'auto' || isFull;

  // 只读与标签管理工具
  if (READ_AND_META_TOOLS.has(toolName)) {
    if (isAuto || agentConfig.autoApprove.readPage || whitelisted) {
      return { decision: 'allow' };
    }
    return {
      decision: 'ask',
      permissionRequest: buildPermissionRequest(toolName, trimmedDomain, input, 'normal')
    };
  }

  // JS 注入工具独立受 autoApprove.executeJs 控制
  if (toolName === 'javascript_tool') {
    if (isFull || agentConfig.autoApprove.executeJs) {
      return { decision: 'allow' };
    }
    return {
      decision: 'ask',
      permissionRequest: buildPermissionRequest(toolName, trimmedDomain, input, 'high')
    };
  }

  // computer 只读类子动作（screenshot / zoom / wait）沿用 readPage 策略
  if (toolName === 'computer') {
    const action = typeof input.action === 'string' ? input.action : '';
    if (action === 'screenshot' || action === 'zoom' || action === 'wait') {
      if (isAuto || agentConfig.autoApprove.readPage || whitelisted) {
        return { decision: 'allow' };
      }
      return {
        decision: 'ask',
        permissionRequest: buildPermissionRequest(toolName, trimmedDomain, input, 'normal')
      };
    }
  }

  // 表单显式提交受 autoApprove.formSubmit 控制
  if (toolName === 'form_input' && input.submit === true) {
    if (isFull || whitelisted || agentConfig.autoApprove.formSubmit) {
      return { decision: 'allow' };
    }
    return {
      decision: 'ask',
      permissionRequest: buildPermissionRequest(toolName, trimmedDomain, input, 'normal')
    };
  }

  // 文件上传风险等级更高，仍可由白名单或自动模式+点击放行
  if (toolName === 'file_upload' || toolName === 'upload_image') {
    if (isFull || whitelisted || (isAuto && agentConfig.autoApprove.clickAndInput)) {
      return { decision: 'allow' };
    }
    return {
      decision: 'ask',
      permissionRequest: buildPermissionRequest(toolName, trimmedDomain, input, 'high')
    };
  }

  // 常规交互工具（computer / form_input / resize_window / shortcuts_execute / browser_batch）
  if (whitelisted || isAuto || agentConfig.autoApprove.clickAndInput) {
    return { decision: 'allow' };
  }

  return {
    decision: 'ask',
    permissionRequest: buildPermissionRequest(toolName, trimmedDomain, input, 'normal')
  };
}

export async function loadSecurityAndAgentConfig(): Promise<{
  security: SecurityConfig;
  agentConfig: AgentConfig;
}> {
  const fallbackSecurity = structuredClone(DEFAULT_SECURITY_CONFIG);
  const fallbackConfig = structuredClone(DEFAULT_AGENT_CONFIG);

  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return { security: fallbackSecurity, agentConfig: fallbackConfig };
  }

  try {
    const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
    const raw = stored?.[SETTINGS_STORAGE_KEY] as StoredSettingsShape | undefined;
    if (!raw || typeof raw !== 'object') {
      return { security: fallbackSecurity, agentConfig: fallbackConfig };
    }

    const security: SecurityConfig = {
      blockedDomains: Array.isArray(raw.security?.blockedDomains)
        ? raw.security.blockedDomains
        : fallbackSecurity.blockedDomains,
      allowedDomains: Array.isArray(raw.security?.allowedDomains)
        ? raw.security.allowedDomains
        : fallbackSecurity.allowedDomains,
      redactSensitiveFields:
        typeof raw.security?.redactSensitiveFields === 'boolean'
          ? raw.security.redactSensitiveFields
          : fallbackSecurity.redactSensitiveFields
    };

    const legacyProfile =
      Array.isArray(raw.profiles) && raw.profiles.length > 0
        ? (raw.profiles.find((p) => p.id === raw.activeProfileId) ?? raw.profiles[0])
        : undefined;
    const agentConfig = raw.agentConfig ?? legacyProfile ?? fallbackConfig;

    return { security, agentConfig };
  } catch {
    return { security: fallbackSecurity, agentConfig: fallbackConfig };
  }
}

export async function redirectTabToBlocked(
  tabId: number,
  blockedUrl: string,
  matchedRule?: string
): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.getURL || !chrome.tabs?.update) {
    return;
  }
  const domain = extractDomain(blockedUrl) || blockedUrl;
  const baseUrl = chrome.runtime.getURL('blocked.html');
  const params = new URLSearchParams();
  params.set('domain', domain);
  if (matchedRule) {
    params.set('rule', matchedRule);
  }
  await chrome.tabs.update(tabId, { url: `${baseUrl}?${params.toString()}` });
}

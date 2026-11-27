import type { McpServerEntry, McpServersJson, McpTransport } from '@gemini-chrome/shared';
import { getT } from '../i18n/runtimeLocale';

export function formatMcpServersToJson(servers: McpServerEntry[]): string {
  const mcpServers: McpServersJson['mcpServers'] = {};
  for (const srv of servers) {
    const entry: McpServersJson['mcpServers'][string] = {
      transport: srv.transport,
      disabled: !srv.enabled
    };
    if (srv.transport === 'stdio') {
      entry.command = srv.command ?? 'npx';
      entry.args = srv.args ?? [];
    } else if (srv.url) {
      entry.url = srv.url;
    }
    if (srv.env && Object.keys(srv.env).length > 0) {
      entry.env = srv.env;
    }
    mcpServers[srv.name || srv.id] = entry;
  }
  return JSON.stringify({ mcpServers }, null, 2);
}

export type ParseMcpResult =
  | { ok: true; servers: McpServerEntry[] }
  | { ok: false; error: string };

function normalizeTransport(raw?: string, hasUrl?: boolean): McpTransport {
  if (raw === 'stdio' || raw === 'sse' || raw === 'streamable-http') {
    return raw;
  }
  return hasUrl ? 'streamable-http' : 'stdio';
}

// 解析并严格校验标准 mcpServers.json，支持与卡片视图双向同步
export function parseMcpServersJson(
  rawJson: string,
  previousServers: McpServerEntry[] = []
): ParseMcpResult {
  const t = getT();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: t('runtime.mcpJson.invalidSyntax') };
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !('mcpServers' in parsed)
  ) {
    return { ok: false, error: t('runtime.mcpJson.missingRootObject') };
  }

  const serversObj = (parsed as { mcpServers: unknown }).mcpServers;
  if (!serversObj || typeof serversObj !== 'object' || Array.isArray(serversObj)) {
    return { ok: false, error: t('runtime.mcpJson.invalidServersField') };
  }

  const prevMap = new Map(previousServers.map((item) => [item.id, item]));
  const result: McpServerEntry[] = [];

  for (const [key, value] of Object.entries(serversObj)) {
    const cleanKey = key.trim();
    if (!cleanKey) {
      return { ok: false, error: t('runtime.mcpJson.emptyServerKey') };
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {
        ok: false,
        error: t('runtime.mcpJson.serverConfigNotObject', { key: cleanKey })
      };
    }

    const cfg = value as Record<string, unknown>;
    const hasUrl = typeof cfg.url === 'string' && cfg.url.trim().length > 0;
    const transport = normalizeTransport(
      typeof cfg.transport === 'string' ? cfg.transport : undefined,
      hasUrl
    );

    if (transport === 'stdio' && (typeof cfg.command !== 'string' || !cfg.command.trim())) {
      return {
        ok: false,
        error: t('runtime.mcpJson.stdioMissingCommand', { key: cleanKey })
      };
    }
    if (transport !== 'stdio' && !hasUrl) {
      return {
        ok: false,
        error: t('runtime.mcpJson.remoteMissingUrl', { key: cleanKey })
      };
    }

    let env: Record<string, string> | undefined;
    if (cfg.env !== undefined) {
      if (!cfg.env || typeof cfg.env !== 'object' || Array.isArray(cfg.env)) {
        return {
          ok: false,
          error: t('runtime.mcpJson.invalidEnvObject', { key: cleanKey })
        };
      }
      env = {};
      for (const [ek, ev] of Object.entries(cfg.env)) {
        env[ek] = String(ev ?? '');
      }
    }

    const enabled = cfg.disabled === true ? false : true;
    const prev = prevMap.get(cleanKey);

    result.push({
      id: cleanKey,
      name: cleanKey,
      enabled,
      transport,
      command: typeof cfg.command === 'string' ? cfg.command.trim() : undefined,
      args: Array.isArray(cfg.args) ? cfg.args.map((item) => String(item)) : undefined,
      url: typeof cfg.url === 'string' ? cfg.url.trim() : undefined,
      env,
      toolCount: prev?.toolCount,
      status: enabled ? prev?.status ?? 'disconnected' : 'disconnected',
      lastCheckedMs: prev?.lastCheckedMs
    });
  }

  return { ok: true, servers: result };
}

export function buildChromeBridgeSnippet(wsPort: number): string {
  return JSON.stringify(
    {
      mcpServers: {
        'gemini-chrome-bridge': {
          command: 'gemini-chrome-mcp',
          args: ['--port', String(wsPort), '--client-name', 'Gemini CLI']
        }
      }
    },
    null,
    2
  );
}

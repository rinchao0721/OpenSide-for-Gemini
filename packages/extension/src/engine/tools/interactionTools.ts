import { cdpManager, EngineError, type Point2D } from '../cdpManager';
import { gifRecorder } from '../gifRecorder';
import { checkUrlAccess, redirectTabToBlocked } from '../securityGuard';
import { throwIfAborted, type RegisteredTool } from './types';

const COMPUTER_ACTIONS = new Set([
  'left_click',
  'right_click',
  'double_click',
  'triple_click',
  'hover',
  'left_click_drag',
  'scroll',
  'scroll_to',
  'type',
  'key',
  'wait',
  'screenshot',
  'zoom'
]);

function parseCoordinate(raw: unknown): Point2D | null {
  if (Array.isArray(raw) && raw.length >= 2) {
    const x = Number(raw[0]);
    const y = Number(raw[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const x = Number(obj.x);
    const y = Number(obj.y);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  return null;
}

async function resolvePoint(
  tabId: number,
  coordInput: unknown,
  refInput: unknown
): Promise<Point2D> {
  const coord = parseCoordinate(coordInput);
  if (coord) return coord;
  if (typeof refInput === 'string' && refInput.trim()) {
    return cdpManager.scrollIntoViewAndGetPoint(tabId, refInput.trim());
  }
  throw new EngineError('INVALID_INPUT', '请提供有效的 coordinate 坐标或 ref 节点引用');
}

async function notifyIndicator(tabId: number, statusText: string): Promise<void> {
  await chrome.tabs
    ?.sendMessage?.(tabId, {
      type: 'VISUAL_INDICATOR_START',
      tabId,
      statusText
    })
    .catch(() => {});
  await chrome.tabs
    ?.sendMessage?.(tabId, {
      type: 'CURSOR_DEMO_STEP',
      tabId,
      payload: { action: 'click_ripple' }
    })
    .catch(() => {});
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('__ENGINE_ABORTED__'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('__ENGINE_ABORTED__'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function normalizeNavigateUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export const interactionTools: RegisteredTool[] = [
  {
    definition: {
      name: 'computer',
      description:
        '通过 CDP 执行全功能鼠标、键盘、滚动、等待与屏幕采样（含区域放大 zoom），支持 coordinate 坐标或 ref_x 引用定位。',
      category: 'interaction',
      riskLevel: 'interact',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          action: {
            type: 'string',
            enum: Array.from(COMPUTER_ACTIONS),
            description: '执行的交互动作类型'
          },
          coordinate: {
            type: 'array',
            items: { type: 'number' },
            minItems: 2,
            maxItems: 2,
            description: '目标视口坐标 [x, y]'
          },
          start_coordinate: {
            type: 'array',
            items: { type: 'number' },
            minItems: 2,
            maxItems: 2,
            description: '拖拽起点坐标 [x, y]'
          },
          end_coordinate: {
            type: 'array',
            items: { type: 'number' },
            minItems: 2,
            maxItems: 2,
            description: '拖拽终点坐标 [x, y]'
          },
          ref: { type: 'string', description: '目标无障碍节点引用 ref_x' },
          end_ref: { type: 'string', description: '拖拽终点节点引用 ref_x' },
          text: { type: 'string', description: 'type 输入文本或 key 快捷键表达式' },
          repeat: { type: 'integer', minimum: 1, maximum: 20, description: '按键重复次数' },
          scroll_direction: {
            type: 'string',
            enum: ['up', 'down', 'left', 'right'],
            description: '滚动方向'
          },
          scroll_amount: { type: 'number', default: 3, description: '滚动幅度倍数' },
          duration: { type: 'number', description: 'wait 等待秒数（上限 30 秒）' },
          region: {
            type: 'array',
            items: { type: 'number' },
            minItems: 4,
            maxItems: 4,
            description: 'zoom 局部截图区域 [x1, y1, x2, y2]'
          }
        },
        required: ['action']
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      throwIfAborted(ctx.signal);
      const tabId = ctx.tabId!;
      const action = typeof input.action === 'string' ? input.action : '';
      if (!COMPUTER_ACTIONS.has(action)) {
        throw new EngineError('INVALID_INPUT', `不支持的 computer 动作: ${action}`);
      }

      if (action === 'screenshot') {
        const shot = await cdpManager.captureScreenshot(tabId, {
          redactSensitiveFields: ctx.security.redactSensitiveFields
        });
        return {
          tabId,
          text: `已捕获标签页 ${tabId} 屏幕截图`,
          imageBase64: shot.imageBase64,
          imageMimeType: shot.imageMimeType,
          data: { url: shot.url }
        };
      }

      if (action === 'zoom') {
        const region = input.region;
        if (!Array.isArray(region) || region.length < 4) {
          throw new EngineError('INVALID_INPUT', 'zoom 动作需要 [x1, y1, x2, y2] 区域坐标');
        }
        const [x1, y1, x2, y2] = region.map(Number);
        const x = Math.min(x1, x2);
        const y = Math.min(y1, y2);
        const width = Math.max(1, Math.abs(x2 - x1));
        const height = Math.max(1, Math.abs(y2 - y1));
        const shot = await cdpManager.captureScreenshot(tabId, {
          clip: { x, y, width, height, scale: 2 },
          redactSensitiveFields: ctx.security.redactSensitiveFields
        });
        return {
          tabId,
          text: `已捕获区域 (${x}, ${y}, ${width}x${height}) 放大截图`,
          imageBase64: shot.imageBase64,
          imageMimeType: shot.imageMimeType,
          data: { clip: { x, y, width, height }, url: shot.url }
        };
      }

      if (action === 'wait') {
        const sec = Math.min(30, Math.max(0.1, Number(input.duration ?? 1)));
        await abortableSleep(Math.round(sec * 1000), ctx.signal);
        return { tabId, text: `已等待 ${sec} 秒` };
      }

      if (action === 'scroll_to') {
        const ref = typeof input.ref === 'string' ? input.ref.trim() : '';
        if (!ref) {
          throw new EngineError('INVALID_INPUT', 'scroll_to 动作需要 ref 参数');
        }
        await notifyIndicator(tabId, `正在滚动定位 ${ref}`);
        const pt = await cdpManager.scrollIntoViewAndGetPoint(tabId, ref);
        return {
          tabId,
          text: `已将 ${ref} 滚动至视口中心 (${pt.x}, ${pt.y})`,
          data: pt
        };
      }

      if (action === 'scroll') {
        const pt =
          parseCoordinate(input.coordinate) ??
          (typeof input.ref === 'string'
            ? await cdpManager.scrollIntoViewAndGetPoint(tabId, input.ref)
            : { x: 400, y: 400 });
        const dir = typeof input.scroll_direction === 'string' ? input.scroll_direction : 'down';
        const amount = Math.max(1, Number(input.scroll_amount ?? 3)) * 120;
        const deltaX = dir === 'left' ? -amount : dir === 'right' ? amount : 0;
        const deltaY = dir === 'up' ? -amount : dir === 'down' ? amount : 0;
        await notifyIndicator(tabId, `正在向 ${dir} 滚动页面`);
        await cdpManager.dispatchScroll(tabId, pt.x, pt.y, deltaX, deltaY);
        await gifRecorder.maybeRecordFrame(ctx.sessionId, tabId, `scroll:${dir}`);
        return { tabId, text: `已向 ${dir} 滚动 (${deltaX}, ${deltaY})` };
      }

      if (action === 'type') {
        const text = typeof input.text === 'string' ? input.text : '';
        if (!text) {
          throw new EngineError('INVALID_INPUT', 'type 动作需要非空 text 参数');
        }
        await notifyIndicator(tabId, '正在输入文本');
        if (input.coordinate !== undefined || typeof input.ref === 'string') {
          const pt = await resolvePoint(tabId, input.coordinate, input.ref);
          await cdpManager.dispatchMouseAction(tabId, 'left_click', pt);
        }
        await cdpManager.insertText(tabId, text);
        await gifRecorder.maybeRecordFrame(ctx.sessionId, tabId, 'type');
        return { tabId, text: `已输入 ${text.length} 个字符` };
      }

      if (action === 'key') {
        const keyExpr =
          typeof input.text === 'string'
            ? input.text
            : typeof input.key === 'string'
              ? input.key
              : '';
        if (!keyExpr) {
          throw new EngineError('INVALID_INPUT', 'key 动作需要按键表达式');
        }
        const repeat = Math.min(20, Math.max(1, Math.round(Number(input.repeat ?? 1))));
        await notifyIndicator(tabId, `正在按下按键 ${keyExpr}`);
        for (let i = 0; i < repeat; i++) {
          throwIfAborted(ctx.signal);
          await cdpManager.dispatchKeySequence(tabId, keyExpr);
        }
        await gifRecorder.maybeRecordFrame(ctx.sessionId, tabId, `key:${keyExpr}`);
        return { tabId, text: `已发送按键 ${keyExpr} (${repeat} 次)` };
      }

      if (action === 'left_click_drag') {
        const start = await resolvePoint(
          tabId,
          input.start_coordinate ?? input.coordinate,
          input.ref
        );
        const end = await resolvePoint(
          tabId,
          input.end_coordinate ?? (input.start_coordinate ? input.coordinate : undefined),
          input.end_ref
        );
        await notifyIndicator(tabId, '正在拖拽元素');
        await cdpManager.dispatchMouseAction(tabId, 'left_click_drag', start, end);
        await gifRecorder.maybeRecordFrame(ctx.sessionId, tabId, 'drag');
        return {
          tabId,
          text: `已完成从 (${start.x}, ${start.y}) 到 (${end.x}, ${end.y}) 的拖拽`
        };
      }

      // 其余点击与悬停动作
      const clickAction = action as
        | 'left_click'
        | 'right_click'
        | 'double_click'
        | 'triple_click'
        | 'hover';
      const point = await resolvePoint(tabId, input.coordinate, input.ref);
      await notifyIndicator(tabId, `正在执行 ${clickAction}`);
      await cdpManager.dispatchMouseAction(tabId, clickAction, point);
      await gifRecorder.maybeRecordFrame(ctx.sessionId, tabId, clickAction);

      return {
        tabId,
        text: `已在 (${point.x}, ${point.y}) 执行 ${clickAction}`,
        data: point
      };
    }
  },
  {
    definition: {
      name: 'form_input',
      description: '向指定表单控件（ref_x）填充值并派发 React/Vue 兼容的 input/change 事件。',
      category: 'interaction',
      riskLevel: 'interact',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          ref: { type: 'string', description: '表单控件节点引用 ref_x' },
          value: { type: 'string', description: '写入的值（复选框传 "true"/"false"）' },
          submit: { type: 'boolean', default: false, description: '赋值后是否按 Enter 提交' }
        },
        required: ['ref', 'value']
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      throwIfAborted(ctx.signal);
      const tabId = ctx.tabId!;
      const ref = typeof input.ref === 'string' ? input.ref.trim() : '';
      if (!ref) {
        throw new EngineError('INVALID_INPUT', 'form_input 需要 ref 参数');
      }

      await notifyIndicator(tabId, `正在填写表单 ${ref}`);
      const results = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: (targetRef: string, val: unknown) => {
          const bridge = (
            window as unknown as {
              __geminiA11y?: {
                setFormValue: (
                  id: string,
                  v: string | boolean | number
                ) => { ok: boolean; refId: string; error?: string };
              };
            }
          ).__geminiA11y;
          return bridge?.setFormValue(targetRef, val as string | boolean | number) ?? null;
        },
        args: [ref, input.value as string]
      });

      const hit = results.find((r) => r.result?.ok);
      if (!hit) {
        const firstErr = results.find((r) => r.result?.error)?.result?.error;
        throw new EngineError('INVALID_INPUT', firstErr || `设置表单节点 ${ref} 失败`);
      }

      if (input.submit === true) {
        await cdpManager.dispatchKeySequence(tabId, 'Enter');
      }
      await gifRecorder.maybeRecordFrame(ctx.sessionId, tabId, 'form_input');

      return {
        tabId,
        text: `已更新表单字段 ${ref}`,
        data: hit.result
      };
    }
  },
  {
    definition: {
      name: 'navigate',
      description: '导航当前标签页至指定 URL，执行前强制校验本地安全策略网关并拦截高危站点。',
      category: 'interaction',
      riskLevel: 'interact',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          url: { type: 'string', description: '目标网页 URL' }
        },
        required: ['url']
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      throwIfAborted(ctx.signal);
      const tabId = ctx.tabId!;
      const rawUrl = typeof input.url === 'string' ? input.url : '';
      const normalizedUrl = normalizeNavigateUrl(rawUrl);
      if (!normalizedUrl) {
        throw new EngineError('INVALID_INPUT', 'navigate 需要有效的 url 参数');
      }

      const access = checkUrlAccess(normalizedUrl, ctx.security);
      if (!access.allowed) {
        if (access.reason === 'blocked') {
          await redirectTabToBlocked(tabId, normalizedUrl, access.matchedRule);
          throw new EngineError(
            'DOMAIN_BLOCKED',
            `目标域名命中本地高危黑名单 (${access.matchedRule ?? access.domain})，已阻止导航`
          );
        }
        throw new EngineError(
          'RESTRICTED_URL',
          `目标地址属于受限浏览器协议页面，禁止操作: ${normalizedUrl}`
        );
      }

      await chrome.tabs.update(tabId, { url: normalizedUrl });
      await gifRecorder.maybeRecordFrame(ctx.sessionId, tabId, `navigate:${access.domain}`);
      return {
        tabId,
        text: `已导航至 ${normalizedUrl}`,
        data: { url: normalizedUrl, domain: access.domain }
      };
    }
  },
  {
    definition: {
      name: 'javascript_tool',
      description: '通过 CDP Runtime.evaluate 在当前页面主上下文执行 JavaScript 代码。',
      category: 'interaction',
      riskLevel: 'high',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          code: { type: 'string', description: '待执行的 JavaScript 表达式或脚本' }
        },
        required: ['code']
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      throwIfAborted(ctx.signal);
      const tabId = ctx.tabId!;
      const code =
        typeof input.code === 'string'
          ? input.code
          : typeof input.expression === 'string'
            ? input.expression
            : '';
      if (!code.trim()) {
        throw new EngineError('INVALID_INPUT', 'javascript_tool 需要非空 code 参数');
      }

      const result = await cdpManager.evaluateScript(tabId, code);
      if (result.exceptionText) {
        throw new EngineError('CDP_COMMAND_FAILED', `脚本执行报错: ${result.exceptionText}`);
      }

      return {
        tabId,
        text:
          typeof result.value === 'string'
            ? result.value
            : JSON.stringify(result.value ?? null),
        data: result.value
      };
    }
  },
  {
    definition: {
      name: 'resize_window',
      description: '调整当前浏览器窗口或视口尺寸。',
      category: 'interaction',
      riskLevel: 'interact',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          width: { type: 'integer', minimum: 200, description: '目标宽度（像素）' },
          height: { type: 'integer', minimum: 200, description: '目标高度（像素）' }
        },
        required: ['width', 'height']
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      const tabId = ctx.tabId!;
      const width = Math.round(Number(input.width));
      const height = Math.round(Number(input.height));
      if (!Number.isFinite(width) || !Number.isFinite(height) || width < 200 || height < 200) {
        throw new EngineError('INVALID_INPUT', 'width 与 height 必须为不小于 200 的整数');
      }

      const tab = await chrome.tabs.get(tabId);
      if (typeof tab.windowId === 'number' && chrome.windows?.update) {
        await chrome.windows.update(tab.windowId, { width, height });
      } else {
        await cdpManager.sendCommand(tabId, 'Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: 1,
          mobile: false
        });
      }

      return {
        tabId,
        text: `已调整窗口尺寸为 ${width}x${height}`,
        data: { width, height }
      };
    }
  },
  {
    definition: {
      name: 'file_upload',
      description: '通过 CDP DOM.setFileInputFiles 向页面 file input 控件注入本地文件路径。',
      category: 'interaction',
      riskLevel: 'high',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          ref: { type: 'string', description: '目标文件输入框 ref_x' },
          selector: { type: 'string', description: '备用 CSS 选择器' },
          paths: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1,
            description: '待上传的本地文件绝对路径列表'
          }
        },
        required: ['paths']
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      const tabId = ctx.tabId!;
      const target =
        typeof input.ref === 'string' && input.ref.trim()
          ? input.ref.trim()
          : typeof input.selector === 'string' && input.selector.trim()
            ? input.selector.trim()
            : '';
      const paths = Array.isArray(input.paths)
        ? input.paths.filter((p): p is string => typeof p === 'string' && p.length > 0)
        : [];

      if (!target || paths.length === 0) {
        throw new EngineError('INVALID_INPUT', 'file_upload 需要目标 ref/selector 及 paths 列表');
      }

      await cdpManager.setFileInputFiles(tabId, target, paths);
      return {
        tabId,
        text: `已向 ${target} 注入 ${paths.length} 个文件`,
        data: { target, fileCount: paths.length }
      };
    }
  },
  {
    definition: {
      name: 'upload_image',
      description: '将 Base64 图片或 DataURL 以 File/DataTransfer 形式投递到页面指定拖拽区或文件控件。',
      category: 'interaction',
      riskLevel: 'interact',
      inputSchema: {
        type: 'object',
        properties: {
          tabId: { type: 'integer', description: '目标标签页 ID' },
          imageBase64: { type: 'string', description: '图片 Base64 数据或 DataURL' },
          mimeType: { type: 'string', default: 'image/png', description: '图片 MIME 类型' },
          fileName: { type: 'string', default: 'upload.png', description: '文件名' },
          ref: { type: 'string', description: '目标上传控件或拖拽区域 ref_x' },
          selector: { type: 'string', description: '备用 CSS 选择器' }
        },
        required: ['imageBase64']
      }
    },
    requiresTab: true,
    execute: async (input, ctx) => {
      const tabId = ctx.tabId!;
      const raw = typeof input.imageBase64 === 'string' ? input.imageBase64.trim() : '';
      if (!raw) {
        throw new EngineError('INVALID_INPUT', 'upload_image 需要 imageBase64 参数');
      }

      const mimeType = typeof input.mimeType === 'string' ? input.mimeType : 'image/png';
      const fileName = typeof input.fileName === 'string' ? input.fileName : 'upload.png';
      const target =
        typeof input.ref === 'string' && input.ref.trim()
          ? input.ref.trim()
          : typeof input.selector === 'string' && input.selector.trim()
            ? input.selector.trim()
            : 'input[type="file"]';

      const base64Body = raw.includes(',') ? raw.split(',')[1] ?? '' : raw;
      const results = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: (t: string, b64: string, mime: string, name: string) => {
          let el: Element | null = null;
          if (t.startsWith('ref_')) {
            const bridge = (
              window as unknown as {
                __geminiA11y?: { resolveRef?: (id: string) => Element | null };
              }
            ).__geminiA11y;
            el = bridge?.resolveRef?.(t) ?? null;
          } else {
            el = document.querySelector(t);
          }
          if (!el) return false;

          const bin = atob(b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
          }
          const file = new File([bytes], name, { type: mime });
          const dt = new DataTransfer();
          dt.items.add(file);

          if (el instanceof HTMLInputElement && el.type === 'file') {
            el.files = dt.files;
            el.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          }

          el.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }));
          return true;
        },
        args: [target, base64Body, mimeType, fileName]
      });

      if (!results.some((r) => r.result === true)) {
        throw new EngineError('INVALID_INPUT', `未找到可投递图片的页面目标: ${target}`);
      }

      return {
        tabId,
        text: `已将图片 ${fileName} 投递到 ${target}`
      };
    }
  }
];

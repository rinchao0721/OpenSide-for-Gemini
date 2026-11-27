export const CDP_MODIFIER_ALT = 1;
export const CDP_MODIFIER_CTRL = 2;
export const CDP_MODIFIER_META = 4;
export const CDP_MODIFIER_SHIFT = 8;

export interface ParsedKeyDescriptor {
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  modifiers: number;
  text?: string;
  isValid: boolean;
  raw: string;
}

interface KeyDef {
  key: string;
  code: string;
  vk: number;
  text?: string;
}

const NAMED_KEYS: Record<string, KeyDef> = {
  enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', vk: 9 },
  escape: { key: 'Escape', code: 'Escape', vk: 27 },
  esc: { key: 'Escape', code: 'Escape', vk: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  delete: { key: 'Delete', code: 'Delete', vk: 46 },
  del: { key: 'Delete', code: 'Delete', vk: 46 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  spacebar: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  insert: { key: 'Insert', code: 'Insert', vk: 45 },
  home: { key: 'Home', code: 'Home', vk: 36 },
  end: { key: 'End', code: 'End', vk: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', vk: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  up: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  down: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  right: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  capslock: { key: 'CapsLock', code: 'CapsLock', vk: 20 },
  contextmenu: { key: 'ContextMenu', code: 'ContextMenu', vk: 93 },
  printscreen: { key: 'PrintScreen', code: 'PrintScreen', vk: 44 },
  pause: { key: 'Pause', code: 'Pause', vk: 19 },
  plus: { key: '+', code: 'Equal', vk: 187, text: '+' },
  minus: { key: '-', code: 'Minus', vk: 189, text: '-' },
  comma: { key: ',', code: 'Comma', vk: 188, text: ',' },
  period: { key: '.', code: 'Period', vk: 190, text: '.' },
  slash: { key: '/', code: 'Slash', vk: 191, text: '/' }
};

const PUNCTUATION_MAP: Record<string, KeyDef> = {
  '-': { key: '-', code: 'Minus', vk: 189, text: '-' },
  '=': { key: '=', code: 'Equal', vk: 187, text: '=' },
  '+': { key: '+', code: 'Equal', vk: 187, text: '+' },
  '[': { key: '[', code: 'BracketLeft', vk: 219, text: '[' },
  ']': { key: ']', code: 'BracketRight', vk: 221, text: ']' },
  '\\': { key: '\\', code: 'Backslash', vk: 220, text: '\\' },
  ';': { key: ';', code: 'Semicolon', vk: 186, text: ';' },
  "'": { key: "'", code: 'Quote', vk: 222, text: "'" },
  ',': { key: ',', code: 'Comma', vk: 188, text: ',' },
  '.': { key: '.', code: 'Period', vk: 190, text: '.' },
  '/': { key: '/', code: 'Slash', vk: 191, text: '/' },
  '`': { key: '`', code: 'Backquote', vk: 192, text: '`' }
};

const MODIFIER_ALIASES: Record<string, number> = {
  alt: CDP_MODIFIER_ALT,
  option: CDP_MODIFIER_ALT,
  ctrl: CDP_MODIFIER_CTRL,
  control: CDP_MODIFIER_CTRL,
  meta: CDP_MODIFIER_META,
  cmd: CDP_MODIFIER_META,
  command: CDP_MODIFIER_META,
  win: CDP_MODIFIER_META,
  super: CDP_MODIFIER_META,
  shift: CDP_MODIFIER_SHIFT
};

function resolveSingleKey(token: string, hasShift: boolean, hasNonShiftMod: boolean): KeyDef | null {
  const lower = token.toLowerCase();

  if (lower in NAMED_KEYS) {
    return NAMED_KEYS[lower];
  }

  // F1 ~ F12 功能键
  const fnMatch = /^f([1-9]|1[0-2])$/.exec(lower);
  if (fnMatch) {
    const num = Number(fnMatch[1]);
    return {
      key: `F${num}`,
      code: `F${num}`,
      vk: 111 + num
    };
  }

  // 单个字母或数字或标点
  if (token.length === 1) {
    const ch = token;
    const upper = ch.toUpperCase();
    const code = upper.charCodeAt(0);

    if (code >= 65 && code <= 90) {
      const effectiveUpper = hasShift || ch === upper;
      const keyChar = effectiveUpper ? upper : upper.toLowerCase();
      return {
        key: keyChar,
        code: `Key${upper}`,
        vk: code,
        text: hasNonShiftMod ? undefined : keyChar
      };
    }

    if (code >= 48 && code <= 57) {
      return {
        key: ch,
        code: `Digit${ch}`,
        vk: code,
        text: hasNonShiftMod ? undefined : ch
      };
    }

    if (ch === ' ') {
      return {
        key: ' ',
        code: 'Space',
        vk: 32,
        text: hasNonShiftMod ? undefined : ' '
      };
    }

    if (ch in PUNCTUATION_MAP) {
      const def = PUNCTUATION_MAP[ch];
      return {
        ...def,
        text: hasNonShiftMod ? undefined : def.text
      };
    }
  }

  return null;
}

function splitKeyTokens(expr: string): string[] | null {
  const trimmed = expr.trim();
  if (!trimmed) return null;
  if (trimmed === '+') return ['+'];

  // 处理形如 "Ctrl++" 的末尾加号
  if (trimmed.endsWith('++')) {
    const prefix = trimmed.slice(0, -2);
    const parts = prefix.split('+').map((s) => s.trim());
    if (parts.some((p) => !p)) return null;
    return [...parts, '+'];
  }

  const parts = trimmed.split('+').map((s) => s.trim());
  if (parts.some((p) => !p)) return null;
  return parts;
}

export function parseKeyCombination(expr: string): ParsedKeyDescriptor {
  const raw = typeof expr === 'string' ? expr : '';
  const tokens = splitKeyTokens(raw);
  if (!tokens || tokens.length === 0) {
    return {
      key: '',
      code: '',
      windowsVirtualKeyCode: 0,
      modifiers: 0,
      isValid: false,
      raw
    };
  }

  let modifiers = 0;
  for (let i = 0; i < tokens.length - 1; i++) {
    const mod = MODIFIER_ALIASES[tokens[i].toLowerCase()];
    if (!mod) {
      return {
        key: '',
        code: '',
        windowsVirtualKeyCode: 0,
        modifiers: 0,
        isValid: false,
        raw
      };
    }
    modifiers |= mod;
  }

  const keyToken = tokens[tokens.length - 1];
  // 单独传修饰键名视为不完整组合
  if (tokens.length > 1 && keyToken.toLowerCase() in MODIFIER_ALIASES) {
    return {
      key: '',
      code: '',
      windowsVirtualKeyCode: 0,
      modifiers: 0,
      isValid: false,
      raw
    };
  }

  const hasShift = (modifiers & CDP_MODIFIER_SHIFT) !== 0;
  const hasNonShiftMod =
    (modifiers & (CDP_MODIFIER_ALT | CDP_MODIFIER_CTRL | CDP_MODIFIER_META)) !== 0;
  const resolved = resolveSingleKey(keyToken, hasShift, hasNonShiftMod);

  if (!resolved) {
    return {
      key: '',
      code: '',
      windowsVirtualKeyCode: 0,
      modifiers: 0,
      isValid: false,
      raw
    };
  }

  return {
    key: resolved.key,
    code: resolved.code,
    windowsVirtualKeyCode: resolved.vk,
    modifiers,
    text: resolved.text,
    isValid: true,
    raw
  };
}

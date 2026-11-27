import { describe, expect, it } from 'vitest';
import {
  CDP_MODIFIER_ALT,
  CDP_MODIFIER_CTRL,
  CDP_MODIFIER_META,
  CDP_MODIFIER_SHIFT,
  parseKeyCombination
} from '../keyMapping';

describe('keyMapping', () => {
  it('准确解析常用功能键与单字符键', () => {
    const enter = parseKeyCombination('Enter');
    expect(enter.isValid).toBe(true);
    expect(enter.key).toBe('Enter');
    expect(enter.code).toBe('Enter');
    expect(enter.windowsVirtualKeyCode).toBe(13);
    expect(enter.modifiers).toBe(0);
    expect(enter.text).toBe('\r');

    const esc = parseKeyCombination('Esc');
    expect(esc.isValid).toBe(true);
    expect(esc.key).toBe('Escape');
    expect(esc.windowsVirtualKeyCode).toBe(27);

    const arrow = parseKeyCombination('ArrowDown');
    expect(arrow.isValid).toBe(true);
    expect(arrow.key).toBe('ArrowDown');
    expect(arrow.windowsVirtualKeyCode).toBe(40);

    const f5 = parseKeyCombination('F5');
    expect(f5.isValid).toBe(true);
    expect(f5.key).toBe('F5');
    expect(f5.windowsVirtualKeyCode).toBe(116);
  });

  it('准确解析多修饰键组合及位掩码', () => {
    const ctrlShiftT = parseKeyCombination('Ctrl+Shift+T');
    expect(ctrlShiftT.isValid).toBe(true);
    expect(ctrlShiftT.code).toBe('KeyT');
    expect(ctrlShiftT.windowsVirtualKeyCode).toBe(84);
    expect(ctrlShiftT.modifiers).toBe(CDP_MODIFIER_CTRL | CDP_MODIFIER_SHIFT);
    expect(ctrlShiftT.text).toBeUndefined();

    const metaA = parseKeyCombination('Meta+A');
    expect(metaA.isValid).toBe(true);
    expect(metaA.code).toBe('KeyA');
    expect(metaA.modifiers).toBe(CDP_MODIFIER_META);

    const altLeft = parseKeyCombination('Alt+Left');
    expect(altLeft.isValid).toBe(true);
    expect(altLeft.key).toBe('ArrowLeft');
    expect(altLeft.modifiers).toBe(CDP_MODIFIER_ALT);

    const ctrlPlus = parseKeyCombination('Ctrl++');
    expect(ctrlPlus.isValid).toBe(true);
    expect(ctrlPlus.key).toBe('+');
    expect(ctrlPlus.modifiers).toBe(CDP_MODIFIER_CTRL);
  });

  it('对空串、悬空修饰键与未知键名安全容错', () => {
    expect(parseKeyCombination('').isValid).toBe(false);
    expect(parseKeyCombination('   ').isValid).toBe(false);
    expect(parseKeyCombination('Ctrl+').isValid).toBe(false);
    expect(parseKeyCombination('Ctrl+Alt').isValid).toBe(false);
    expect(parseKeyCombination('UnknownMagicKey').isValid).toBe(false);
    expect(parseKeyCombination('FooMod+A').isValid).toBe(false);
  });
});

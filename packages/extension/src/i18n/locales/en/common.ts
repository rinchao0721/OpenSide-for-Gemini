import type { WidenDict } from '../../types';
import type { common as zhCommon } from '../zh/common';

export const common: WidenDict<typeof zhCommon> = {
  appName: 'OpenSide',
  language: {
    label: 'Language',
    system: 'System default',
    zh: '中文',
    en: 'English'
  },
  theme: {
    dark: 'Dark mode',
    light: 'Light mode',
    toggle: 'Toggle theme',
    label: 'Theme',
    system: 'System default',
    lightShort: 'Light',
    darkShort: 'Dark'
  },
  action: {
    cancel: 'Cancel',
    confirm: 'Confirm',
    save: 'Save',
    delete: 'Delete',
    close: 'Close',
    copy: 'Copy',
    copied: 'Copied',
    edit: 'Edit',
    add: 'Add',
    back: 'Back',
    retry: 'Retry'
  },
  select: {
    placeholder: 'Select'
  },
  pageTitle: {
    sidepanel: 'OpenSide for Gemini',
    options: 'Settings — OpenSide',
    pairing: 'Connect MCP client — OpenSide',
    blocked: 'Page blocked by security rules — OpenSide',
    gifViewer: 'Replays — OpenSide'
  }
};

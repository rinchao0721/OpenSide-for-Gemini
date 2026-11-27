import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  DEFAULT_PROFILES,
  DEFAULT_SECURITY_CONFIG,
  type AgentProfile,
  type SecurityConfig
} from '@gemini-chrome/shared';
import {
  checkUrlAccess,
  evaluateToolPermission,
  isRestrictedBrowserUrl,
  matchDomainPattern,
  redirectTabToBlocked
} from '../securityGuard';

describe('securityGuard', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('matchDomainPattern', () => {
    it('支持通配符域名与路径匹配，忽略协议与 www 前缀及大小写', () => {
      expect(matchDomainPattern('https://my.bank.com/login', '*.bank.*')).toBe(true);
      expect(matchDomainPattern('HTTPS://WWW.BANK.CO.UK/Account', '*.bank.*')).toBe(true);
      expect(matchDomainPattern('https://evilbank.com/login', '*.bank.*')).toBe(false);
      expect(matchDomainPattern('https://evil.com/my.bank.com', '*.bank.*')).toBe(false);

      expect(matchDomainPattern('https://www.example.com/admin/users', 'example.com/admin/*')).toBe(
        true
      );
      expect(matchDomainPattern('http://EXAMPLE.COM/Admin/settings', 'example.com/admin/*')).toBe(
        true
      );
      expect(matchDomainPattern('https://example.com/public/home', 'example.com/admin/*')).toBe(
        false
      );

      expect(matchDomainPattern('https://www.alipay.com/cashier', '*.alipay.com')).toBe(true);
      expect(matchDomainPattern('https://pay.alipay.com/v1', '*.alipay.com')).toBe(true);
      expect(matchDomainPattern('https://fake-alipay.com', '*.alipay.com')).toBe(false);
    });

    it('裸域名自动视为 <domain>/* 且支持 chrome://* 协议匹配', () => {
      expect(matchDomainPattern('https://www.paypal.com/checkout', 'paypal.com')).toBe(true);
      expect(matchDomainPattern('https://paypal.com', 'paypal.com')).toBe(true);
      expect(matchDomainPattern('https://evilpaypal.com', 'paypal.com')).toBe(false);

      expect(matchDomainPattern('chrome://settings/security', 'chrome://*')).toBe(true);
      expect(matchDomainPattern('CHROME://EXTENSIONS', 'chrome://*')).toBe(true);
      expect(matchDomainPattern('https://chrome.com', 'chrome://*')).toBe(false);
    });
  });

  describe('isRestrictedBrowserUrl & checkUrlAccess', () => {
    it('准确识别受限浏览器协议与商店页', () => {
      expect(isRestrictedBrowserUrl('chrome://settings')).toBe(true);
      expect(isRestrictedBrowserUrl('chrome-extension://abcdef/sidepanel.html')).toBe(true);
      expect(isRestrictedBrowserUrl('edge://flags')).toBe(true);
      expect(isRestrictedBrowserUrl('about:blank')).toBe(true);
      expect(isRestrictedBrowserUrl('devtools://devtools/bundled/inspector.html')).toBe(true);
      expect(isRestrictedBrowserUrl('https://chromewebstore.google.com/detail/xyz')).toBe(true);
      expect(isRestrictedBrowserUrl('https://github.com/trending')).toBe(false);
    });

    it('checkUrlAccess 区分 blocked 与 restricted 原因', () => {
      const bankAccess = checkUrlAccess('https://ebank.bank.com/transfer', DEFAULT_SECURITY_CONFIG);
      expect(bankAccess.allowed).toBe(false);
      expect(bankAccess.reason).toBe('blocked');
      expect(bankAccess.matchedRule).toBe('*.bank.*');

      const edgeAccess = checkUrlAccess('edge://settings', DEFAULT_SECURITY_CONFIG);
      expect(edgeAccess.allowed).toBe(false);
      expect(edgeAccess.reason).toBe('restricted');

      const normalAccess = checkUrlAccess('https://github.com/trending', DEFAULT_SECURITY_CONFIG);
      expect(normalAccess.allowed).toBe(true);
      expect(normalAccess.domain).toBe('github.com');
    });
  });

  describe('evaluateToolPermission 多级权限矩阵', () => {
    const askProfile: AgentProfile = structuredClone(DEFAULT_PROFILES[0]);
    const autoProfile: AgentProfile = structuredClone(DEFAULT_PROFILES[2]);
    const security: SecurityConfig = structuredClone(DEFAULT_SECURITY_CONFIG);

    it('高危域名对所有工具直接返回 block', () => {
      expect(
        evaluateToolPermission('read_page', {}, 'https://my.bank.com', autoProfile, security)
          .decision
      ).toBe('block');
      expect(
        evaluateToolPermission(
          'navigate',
          { url: 'https://www.paypal.com/signin' },
          'https://github.com',
          autoProfile,
          security
        ).decision
      ).toBe('block');
      expect(
        evaluateToolPermission('javascript_tool', { code: '1+1' }, 'pay.alipay.com', autoProfile, security)
          .decision
      ).toBe('block');
    });

    it('只读工具受 autoApprove.readPage 与白名单控制', () => {
      expect(
        evaluateToolPermission('read_page', {}, 'https://example.com', askProfile, security)
          .decision
      ).toBe('allow');

      const strictReadProfile: AgentProfile = {
        ...askProfile,
        autoApprove: { ...askProfile.autoApprove, readPage: false }
      };
      const res = evaluateToolPermission(
        'read_page',
        {},
        'https://example.com',
        strictReadProfile,
        security
      );
      expect(res.decision).toBe('ask');
      expect(res.permissionRequest?.domain).toBe('example.com');
    });

    it('交互工具结合白名单、permissionMode 与 clickAndInput / formSubmit 判定', () => {
      // 白名单站点允许常规点击/输入
      expect(
        evaluateToolPermission(
          'computer',
          { action: 'left_click', ref: 'ref_1' },
          'https://github.com/trending',
          askProfile,
          security
        ).decision
      ).toBe('allow');

      // 非白名单 + ask 模式默认询问
      const askClick = evaluateToolPermission(
        'computer',
        { action: 'left_click', ref: 'ref_1' },
        'https://example.com/form',
        askProfile,
        security
      );
      expect(askClick.decision).toBe('ask');
      expect(askClick.permissionRequest?.riskLevel).toBe('normal');

      // auto 模式自动放行普通点击与输入
      expect(
        evaluateToolPermission(
          'form_input',
          { ref: 'ref_2', value: 'hello' },
          'https://example.com/form',
          autoProfile,
          security
        ).decision
      ).toBe('allow');

      // 显式提交表单受 formSubmit 控制
      expect(
        evaluateToolPermission(
          'form_input',
          { ref: 'ref_2', value: 'hello', submit: true },
          'https://example.com/form',
          autoProfile,
          security
        ).decision
      ).toBe('ask');
    });

    it('javascript_tool 严格受 autoApprove.executeJs 控制', () => {
      const denied = evaluateToolPermission(
        'javascript_tool',
        { code: 'document.title' },
        'https://github.com',
        autoProfile,
        security
      );
      expect(denied.decision).toBe('ask');
      expect(denied.permissionRequest?.riskLevel).toBe('high');

      const jsAllowedProfile: AgentProfile = {
        ...autoProfile,
        autoApprove: { ...autoProfile.autoApprove, executeJs: true }
      };
      expect(
        evaluateToolPermission(
          'javascript_tool',
          { code: 'document.title' },
          'https://example.com',
          jsAllowedProfile,
          security
        ).decision
      ).toBe('allow');
    });
  });

  it('redirectTabToBlocked 会跳转至扩展 blocked.html 并附带 domain 与 rule 参数', async () => {
    const updateMock = vi.fn().mockResolvedValue({});
    vi.stubGlobal('chrome', {
      runtime: {
        getURL: (path: string) => `chrome-extension://ext-id/${path}`
      },
      tabs: {
        update: updateMock
      }
    });

    await redirectTabToBlocked(42, 'https://ebank.bank.com/login', '*.bank.*');
    expect(updateMock).toHaveBeenCalledTimes(1);
    const [tabId, payload] = updateMock.mock.calls[0];
    expect(tabId).toBe(42);
    expect(payload.url).toContain('chrome-extension://ext-id/blocked.html?');
    expect(payload.url).toContain('domain=ebank.bank.com');
    expect(payload.url).toContain('rule=*.bank.*');
  });
});

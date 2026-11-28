import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  DEFAULT_AGENT_CONFIG,
  DEFAULT_SECURITY_CONFIG,
  type AgentConfig,
  type SecurityConfig
} from '@gemini-chrome/shared';
import {
  checkUrlAccess,
  evaluateToolPermission,
  extractDomain,
  isHardRestrictedBrowserUrl,
  isUrlGuardBypassed,
  withFullAccessBypass,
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

    it('防御 userinfo、末尾点、子域名与主域通配绕过', () => {
      // userinfo 欺骗
      expect(checkUrlAccess('https://evil.com@paypal.com/', DEFAULT_SECURITY_CONFIG).allowed).toBe(
        false
      );
      expect(extractDomain('https://evil.com@paypal.com/')).toBe('paypal.com');
      expect(extractDomain('https://evil.com@github.com:8443/user')).toBe('github.com');

      // 末尾点绕过
      expect(checkUrlAccess('https://paypal.com./', DEFAULT_SECURITY_CONFIG).allowed).toBe(false);
      expect(extractDomain('https://paypal.com./')).toBe('paypal.com');

      // 裸域名规则匹配子域
      expect(checkUrlAccess('https://checkout.paypal.com/', DEFAULT_SECURITY_CONFIG).allowed).toBe(
        false
      );
      expect(matchDomainPattern('https://checkout.paypal.com/', 'paypal.com')).toBe(true);
      expect(matchDomainPattern('https://evilpaypal.com/', 'paypal.com')).toBe(false);

      // *.alipay.com 同时匹配主域 alipay.com
      expect(checkUrlAccess('https://alipay.com/', DEFAULT_SECURITY_CONFIG).allowed).toBe(false);
      expect(matchDomainPattern('https://alipay.com/', '*.alipay.com')).toBe(true);
      expect(matchDomainPattern('https://fake-alipay.com/', '*.alipay.com')).toBe(false);

      // 非法 http(s) URL 视为 restricted
      const malformed = checkUrlAccess('https://[invalid-host/', DEFAULT_SECURITY_CONFIG);
      expect(malformed.allowed).toBe(false);
      expect(malformed.reason).toBe('restricted');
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
      expect(isRestrictedBrowserUrl('https://evil@chromewebstore.google.com./detail/xyz')).toBe(true);
      expect(isRestrictedBrowserUrl('https://github.com/trending')).toBe(false);
    });

    it('区分硬受限与软受限协议，白名单仅可放行匹配的软受限协议且黑名单优先', () => {
      // 默认拦截 file: / blob: / filesystem:
      expect(checkUrlAccess('file:///C:/Users/secret.txt', DEFAULT_SECURITY_CONFIG)).toMatchObject({
        allowed: false,
        reason: 'restricted'
      });
      expect(checkUrlAccess('blob:https://x.com/1', DEFAULT_SECURITY_CONFIG)).toMatchObject({
        allowed: false,
        reason: 'restricted'
      });
      expect(
        checkUrlAccess('filesystem:https://x.com/temporary/a.txt', DEFAULT_SECURITY_CONFIG)
      ).toMatchObject({
        allowed: false,
        reason: 'restricted'
      });

      // 白名单放行匹配的 file:///C:/dev/*
      const fileAllowedSecurity: SecurityConfig = {
        ...DEFAULT_SECURITY_CONFIG,
        allowedDomains: ['file:///C:/dev/*', 'chrome://*'],
        blockedDomains: [...DEFAULT_SECURITY_CONFIG.blockedDomains, 'file:///C:/dev/secret/*']
      };
      expect(checkUrlAccess('file:///C:/dev/app/index.html', fileAllowedSecurity).allowed).toBe(true);
      expect(isRestrictedBrowserUrl('file:///C:/dev/app/index.html', fileAllowedSecurity)).toBe(
        false
      );

      // 黑名单优先于 file 白名单
      const blockedFile = checkUrlAccess('file:///C:/dev/secret/key.txt', fileAllowedSecurity);
      expect(blockedFile.allowed).toBe(false);
      expect(blockedFile.reason).toBe('blocked');

      // 硬受限协议任何情况下不可被白名单放行
      expect(isHardRestrictedBrowserUrl('chrome://settings')).toBe(true);
      expect(checkUrlAccess('chrome://settings', fileAllowedSecurity)).toMatchObject({
        allowed: false,
        reason: 'blocked'
      });
      const onlyWhitelistSecurity: SecurityConfig = {
        blockedDomains: [],
        allowedDomains: ['chrome://*', 'chrome-extension://*', 'javascript:*', 'data:*'],
        redactSensitiveFields: true
      };
      expect(checkUrlAccess('chrome://settings', onlyWhitelistSecurity)).toMatchObject({
        allowed: false,
        reason: 'restricted'
      });
      expect(checkUrlAccess('javascript:alert(1)', onlyWhitelistSecurity)).toMatchObject({
        allowed: false,
        reason: 'restricted'
      });
      expect(checkUrlAccess('data:text/html,<h1>x</h1>', onlyWhitelistSecurity)).toMatchObject({
        allowed: false,
        reason: 'restricted'
      });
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
    const askProfile: AgentConfig = structuredClone(DEFAULT_AGENT_CONFIG);
    const autoProfile: AgentConfig = {
      ...structuredClone(DEFAULT_AGENT_CONFIG),
      permissionMode: 'auto',
      autoApprove: {
        readPage: true,
        clickAndInput: true,
        formSubmit: false,
        executeJs: false
      },
      temperature: 0.1,
      maxRetries: 3
    };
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

      const strictReadProfile: AgentConfig = {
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

      const jsAllowedProfile: AgentConfig = {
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

    it('browser_batch 聚合全部步骤风险与目标摘要，且高危子步骤不受白名单/自动模式豁免', () => {
      const batchWithJs = evaluateToolPermission(
        'browser_batch',
        {
          steps: [
            { toolName: 'navigate', input: { url: 'https://example.com' } },
            { toolName: 'computer', input: { action: 'left_click', ref: 'ref_1' } },
            { toolName: 'javascript_tool', input: { code: 'document.cookie' } }
          ]
        },
        'https://github.com',
        autoProfile,
        security
      );
      expect(batchWithJs.decision).toBe('ask');
      expect(batchWithJs.permissionRequest?.riskLevel).toBe('high');
      expect(batchWithJs.permissionRequest?.actionLabel).toBe('browser_batch');
      expect(batchWithJs.permissionRequest?.targetLabel).toBe(
        'navigate → computer → javascript_tool'
      );

      // 含 block 步骤时整批直接 block
      const batchWithBlock = evaluateToolPermission(
        'browser_batch',
        {
          steps: [
            { toolName: 'read_page', input: {} },
            { toolName: 'navigate', input: { url: 'https://checkout.paypal.com/' } },
            { toolName: 'computer', input: { action: 'screenshot' } }
          ]
        },
        'https://github.com',
        autoProfile,
        security
      );
      expect(batchWithBlock.decision).toBe('block');
      expect(batchWithBlock.blockReason).toBe('blocked');
    });

    it('完全访问放行高风险操作，未经运行时放行标记的配置仍拦截黑名单与受限协议', () => {
      const fullProfile: AgentConfig = {
        ...structuredClone(askProfile),
        permissionMode: 'full',
        autoApprove: {
          readPage: false,
          clickAndInput: false,
          formSubmit: false,
          executeJs: false
        }
      };
      const site = 'https://example.com';

      expect(
        evaluateToolPermission('javascript_tool', { code: '1+1' }, site, fullProfile, security)
          .decision
      ).toBe('allow');
      expect(
        evaluateToolPermission('form_input', { submit: true }, site, fullProfile, security)
          .decision
      ).toBe('allow');
      expect(
        evaluateToolPermission('file_upload', {}, site, fullProfile, security).decision
      ).toBe('allow');
      expect(
        evaluateToolPermission('read_page', {}, site, fullProfile, security).decision
      ).toBe('allow');
      expect(
        evaluateToolPermission('navigate', { url: 'https://github.com' }, site, fullProfile, security)
          .decision
      ).toBe('allow');
      expect(
        evaluateToolPermission(
          'browser_batch',
          { steps: [{ toolName: 'javascript_tool', input: { code: '1' } }] },
          site,
          fullProfile,
          security
        ).decision
      ).toBe('allow');

      // 自动托管下 JS 注入仍需确认，确保 full 与 auto 语义区分
      expect(
        evaluateToolPermission('javascript_tool', { code: '1+1' }, site, autoProfile, security)
          .decision
      ).toBe('ask');

      expect(
        evaluateToolPermission('javascript_tool', { code: '1' }, 'https://my.bank.com', fullProfile, security)
      ).toMatchObject({ decision: 'block', blockReason: 'blocked' });
      expect(
        evaluateToolPermission(
          'navigate',
          { url: 'https://www.paypal.com/signin' },
          site,
          fullProfile,
          security
        ).decision
      ).toBe('block');
      expect(
        evaluateToolPermission('computer', { action: 'left_click' }, 'chrome://settings', fullProfile, security)
          .decision
      ).toBe('block');
    });

    it('完全访问放行标记后黑名单与受限页面均不再拦截，原配置不受影响', () => {
      const fullProfile: AgentConfig = {
        ...structuredClone(askProfile),
        permissionMode: 'full'
      };
      const bypassed = withFullAccessBypass(security);
      expect(isUrlGuardBypassed(bypassed)).toBe(true);
      expect(isUrlGuardBypassed(security)).toBe(false);
      expect(isUrlGuardBypassed({ ...bypassed })).toBe(false);

      expect(
        evaluateToolPermission('javascript_tool', { code: '1' }, 'https://my.bank.com', fullProfile, bypassed)
          .decision
      ).toBe('allow');
      expect(
        evaluateToolPermission('navigate', { url: 'https://www.paypal.com/signin' }, 'https://example.com', fullProfile, bypassed)
          .decision
      ).toBe('allow');
      expect(
        evaluateToolPermission('computer', { action: 'left_click' }, 'chrome://settings', fullProfile, bypassed)
          .decision
      ).toBe('allow');
      expect(checkUrlAccess('chrome://settings', bypassed).allowed).toBe(true);
      expect(checkUrlAccess('', bypassed).allowed).toBe(false);
      expect(checkUrlAccess('https://www.paypal.com/signin', security).allowed).toBe(false);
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

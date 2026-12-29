import React, { useEffect, useId, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Landmark,
  Lock,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { hqRequest } from './hq-api';
import type { HqChannelConfigsResp, HqChannelConfigTestResp } from './hq-types';

interface HqFinanceSettingsPanelProps {
  configs: HqChannelConfigsResp | null;
  isSuperAdmin: boolean;
  canTest: boolean;
  onSaved: (updated: HqChannelConfigsResp) => Promise<void>;
  onNotify: (text: string, tone?: 'ok' | 'warn' | 'info') => void;
  onAuthErr?: (err: unknown) => boolean;
  onCopyText: (text: string, label: string) => void;
}

export const HqFinanceSettingsPanel: React.FC<HqFinanceSettingsPanelProps> = ({
  configs,
  isSuperAdmin,
  canTest,
  onSaved,
  onNotify,
  onAuthErr,
  onCopyText,
}) => {
  const uid = useId();
  const [savingGroup, setSavingGroup] = useState<string | null>(null);
  const [testingGroup, setTestingGroup] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, HqChannelConfigTestResp>>({});

  // 1. WeChat Pay V3 form state
  const [wx, setWx] = useState({
    enabled: false,
    mch_id: '',
    app_id: '',
    mch_serial_no: '',
    auth_mode: 'public_key' as 'public_key' | 'auto_cert',
    public_key_id: '',
    private_key_pem: '',
    api_v3_key: '',
    public_key_pem: '',
    notify_url: '',
    refund_notify_url: '',
  });

  // 2. Alipay form state
  const [ali, setAli] = useState({
    enabled: false,
    app_id: '',
    seller_id: '',
    gateway_url: 'https://openapi.alipay.com/gateway.do',
    sign_type: 'RSA2' as 'RSA2' | 'RSA',
    private_key: '',
    alipay_public_key: '',
    notify_url: '',
    return_url: '',
  });

  // 3. Corporate Bank Transfer form state
  const [bank, setBank] = useState({
    enabled: true,
    account_name: '',
    bank_name: '',
    account_number: '',
    bank_branch_code: '',
    expire_hours: 168,
  });

  // 4. Finance & Invoice & V2.1 Policy form state
  const [pol, setPol] = useState({
    seller_company_name: '',
    seller_tax_no: '',
    seller_address_phone: '',
    default_invoice_type: 'vat_normal' as 'vat_normal' | 'vat_special',
    default_tax_rate_bps: 600,
    default_payment_expire_minutes: 120,
    v21_annual_only_new_contracts: false,
    public_webhook_base_url: 'https://edu.arena.yuanqee.cn',
  });

  useEffect(() => {
    if (!configs) return;
    setWx((prev) => ({
      ...prev,
      enabled: configs.wechat_v3.enabled,
      mch_id: configs.wechat_v3.mch_id || '',
      app_id: configs.wechat_v3.app_id || '',
      mch_serial_no: configs.wechat_v3.mch_serial_no || '',
      auth_mode: configs.wechat_v3.auth_mode || 'public_key',
      public_key_id: configs.wechat_v3.public_key_id || '',
      notify_url: configs.wechat_v3.notify_url || '',
      refund_notify_url: configs.wechat_v3.refund_notify_url || '',
      private_key_pem: '',
      api_v3_key: '',
      public_key_pem: '',
    }));
    setAli((prev) => ({
      ...prev,
      enabled: configs.alipay.enabled,
      app_id: configs.alipay.app_id || '',
      seller_id: configs.alipay.seller_id || '',
      gateway_url: configs.alipay.gateway_url || 'https://openapi.alipay.com/gateway.do',
      sign_type: configs.alipay.sign_type || 'RSA2',
      notify_url: configs.alipay.notify_url || '',
      return_url: configs.alipay.return_url || '',
      private_key: '',
      alipay_public_key: '',
    }));
    setBank({
      enabled: configs.bank_transfer.enabled,
      account_name: configs.bank_transfer.account_name || '',
      bank_name: configs.bank_transfer.bank_name || '',
      account_number: configs.bank_transfer.account_number || '',
      bank_branch_code: configs.bank_transfer.bank_branch_code || '',
      expire_hours: configs.bank_transfer.expire_hours || 168,
    });
    setPol({
      seller_company_name: configs.finance_policy.seller_company_name || '',
      seller_tax_no: configs.finance_policy.seller_tax_no || '',
      seller_address_phone: configs.finance_policy.seller_address_phone || '',
      default_invoice_type: configs.finance_policy.default_invoice_type || 'vat_normal',
      default_tax_rate_bps: configs.finance_policy.default_tax_rate_bps ?? 600,
      default_payment_expire_minutes: configs.finance_policy.default_payment_expire_minutes ?? 120,
      v21_annual_only_new_contracts: Boolean(configs.finance_policy.v21_annual_only_new_contracts),
      public_webhook_base_url: configs.finance_policy.public_webhook_base_url || 'https://edu.arena.yuanqee.cn',
    });
  }, [configs]);

  const handleSave = async (endpoint: string, groupKey: string, body: Record<string, unknown>, label: string) => {
    setSavingGroup(groupKey);
    try {
      const updated = await hqRequest<HqChannelConfigsResp>(`/billing/finance/channel-configs/${endpoint}`, {
        method: 'PUT',
        body,
      });
      await onSaved(updated);
      onNotify(`${label}已加密保存，无需重启即刻生效`);
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : `保存${label}失败`, 'warn');
      }
    } finally {
      setSavingGroup(null);
    }
  };

  const handleTest = async (group: 'wechat_v3' | 'alipay' | 'bank_transfer') => {
    setTestingGroup(group);
    try {
      const res = await hqRequest<HqChannelConfigTestResp>(`/billing/finance/channel-configs/${group}/test`, {
        method: 'POST',
      });
      setTestResults((prev) => ({ ...prev, [group]: res }));
      onNotify(res.summary, res.passed ? 'ok' : 'warn');
    } catch (err) {
      if (!onAuthErr?.(err)) {
        onNotify(err instanceof Error ? err.message : '通道自检失败', 'warn');
      }
    } finally {
      setTestingGroup(null);
    }
  };

  const renderTestResult = (group: string) => {
    const res = testResults[group];
    if (!res) return null;
    return (
      <div
        role="status"
        aria-live="polite"
        className={`mt-4 rounded-xl border p-3 text-xs ${
          res.passed
            ? 'border-[#B6DFC7] bg-[#E9F5EE] text-[#1D5C3B]'
            : 'border-[#F5BDBD] bg-[#FEECEB] text-[#B91C1C]'
        }`}
      >
        <div className="flex items-center gap-1.5 font-black">
          {res.passed ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
          {res.summary}
        </div>
        <ul className="mt-2 space-y-1">
          {res.checks.map((c) => (
            <li key={c.name} className="flex items-start gap-1.5">
              {c.ok ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#16A34A]" />
              ) : (
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#DC2626]" />
              )}
              <span>
                <strong className="font-bold">{c.name}：</strong>
                {c.message}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* 安全加密与零重启热生效横幅 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#C5D6F5] bg-[#F5F8FF] px-4 py-3 text-xs">
        <div className="flex items-start gap-2.5">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#0E3386]" />
          <div>
            <div className="font-black text-[#0E3386]">
              按租户隔离加密存储 · 修改后即时生效 · 仅当前租户超级管理员（SUPER_ADMIN）可修改
            </div>
            <div className="mt-0.5 text-[#475569]">
              所有微信支付私钥、APIv3 密钥、支付宝 RSA2 私钥及对公账号均按租户独立使用 AES-256-GCM 加密存储，页面不回传明文私钥；
              {configs?.wechat_v3.source === 'platform_fallback' || configs?.bank_transfer.source === 'platform_fallback'
                ? ' 当前部分通道正使用「元企平台代收兜底」配置，保存自有参数后将立即切换为本租户独立收款。'
                : ' 留空密钥框执行保存会自动保留本租户已存储密文。'}
            </div>
          </div>
        </div>
        {configs && (
          <span className="shrink-0 rounded-full bg-white px-3 py-1 font-mono text-[11px] font-bold text-[#0E3386] ring-1 ring-[#C5D6F5]">
            热重载版本 #{configs.hot_reload_revision}
          </span>
        )}
      </div>

      {!isSuperAdmin && (
        <div role="status" className="rounded-xl border border-[#F4D9A6] bg-[#FEF6E7] px-4 py-2.5 text-xs font-bold text-[#9A5B13]">
          当前账号为只读查看权限；如需修改收款通道商户密钥或财务策略，请使用超级管理员（SUPER_ADMIN）账号登录。
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        {/* ================= 卡片 1：微信支付 V3 官方直连 ================= */}
        <form
          aria-labelledby={`${uid}-wx-title`}
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave(
              'wechat-v3',
              'wechat_v3',
              {
                enabled: wx.enabled,
                mch_id: wx.mch_id,
                app_id: wx.app_id,
                mch_serial_no: wx.mch_serial_no,
                auth_mode: wx.auth_mode,
                public_key_id: wx.public_key_id,
                private_key_pem: wx.private_key_pem || undefined,
                api_v3_key: wx.api_v3_key || undefined,
                public_key_pem: wx.public_key_pem || undefined,
                notify_url: wx.notify_url,
                refund_notify_url: wx.refund_notify_url,
              },
              '微信支付 V3 配置',
            );
          }}
          className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#F1F5F9] pb-3.5">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-[#07C160]" />
                <h2 id={`${uid}-wx-title`} className="text-base font-black text-[#0F172A]">
                  微信支付 V3 官方直连（Native 扫码）
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                官方 `wechatpay-java` SDK · 资金直入企业微信商户号，无二清风险
              </p>
            </div>
            <label className="inline-flex items-center gap-2 rounded-xl bg-[#F8FAFC] px-3 py-1.5 text-xs font-bold text-[#0F172A] ring-1 ring-[#E2E8F0] cursor-pointer">
              <input
                type="checkbox"
                name="wx_enabled"
                checked={wx.enabled}
                disabled={!isSuperAdmin}
                onChange={(e) => setWx((s) => ({ ...s, enabled: e.target.checked }))}
                className="h-4 w-4 accent-[#07C160]"
              />
              启用微信支付
            </label>
          </div>

          <div className="mt-4 space-y-3.5 text-xs">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor={`${uid}-wx-mch`} className="block font-bold text-[#334155]">商户号（MchId）</label>
                <input
                  id={`${uid}-wx-mch`}
                  name="mch_id"
                  disabled={!isSuperAdmin}
                  spellCheck={false}
                  autoCapitalize="none"
                  inputMode="numeric"
                  value={wx.mch_id}
                  onChange={(e) => setWx((s) => ({ ...s, mch_id: e.target.value }))}
                  placeholder="10 位数字商户号"
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor={`${uid}-wx-app`} className="block font-bold text-[#334155]">绑定 AppID</label>
                <input
                  id={`${uid}-wx-app`}
                  name="app_id"
                  disabled={!isSuperAdmin}
                  spellCheck={false}
                  autoCapitalize="none"
                  value={wx.app_id}
                  onChange={(e) => setWx((s) => ({ ...s, app_id: e.target.value }))}
                  placeholder="wx..."
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor={`${uid}-wx-serial`} className="block font-bold text-[#334155]">商户证书序列号</label>
                <input
                  id={`${uid}-wx-serial`}
                  name="mch_serial_no"
                  disabled={!isSuperAdmin}
                  spellCheck={false}
                  autoCapitalize="none"
                  value={wx.mch_serial_no}
                  onChange={(e) => setWx((s) => ({ ...s, mch_serial_no: e.target.value }))}
                  placeholder="40 位十六进制序列号"
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor={`${uid}-wx-v3key`} className="font-bold text-[#334155]">APIv3 密钥（32 字节）</label>
                  {configs?.wechat_v3.api_v3_key_configured && (
                    <span className="rounded bg-[#E9F5EE] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#1D5C3B]">
                      已密文保存 {configs.wechat_v3.api_v3_key_masked}
                    </span>
                  )}
                </div>
                <input
                  id={`${uid}-wx-v3key`}
                  name="api_v3_key"
                  type="password"
                  autoComplete="new-password"
                  disabled={!isSuperAdmin}
                  value={wx.api_v3_key}
                  onChange={(e) => setWx((s) => ({ ...s, api_v3_key: e.target.value }))}
                  placeholder={configs?.wechat_v3.api_v3_key_configured ? '留空保持已加密密钥不变' : '请输入 32 位 APIv3 密钥'}
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
                />
              </div>

              <fieldset className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5">
                <legend className="px-1 text-[11px] font-bold text-[#334155]">回调验签模式</legend>
                <div className="flex items-center gap-4 pt-1 font-bold text-[#0F172A]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="wx_auth_mode"
                      value="public_key"
                      disabled={!isSuperAdmin}
                      checked={wx.auth_mode === 'public_key'}
                      onChange={() => setWx((s) => ({ ...s, auth_mode: 'public_key' }))}
                      className="accent-[#0E3386]"
                    />
                    微信支付公钥（推荐）
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="wx_auth_mode"
                      value="auto_cert"
                      disabled={!isSuperAdmin}
                      checked={wx.auth_mode === 'auto_cert'}
                      onChange={() => setWx((s) => ({ ...s, auth_mode: 'auto_cert' }))}
                      className="accent-[#0E3386]"
                    />
                    平台证书自动轮换
                  </label>
                </div>
              </fieldset>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor={`${uid}-wx-priv`} className="font-bold text-[#334155]">商户 API 私钥（apiclient_key.pem）</label>
                {configs?.wechat_v3.private_key_configured && (
                  <span className="rounded bg-[#E9F5EE] px-1.5 py-0.5 text-[10px] font-bold text-[#1D5C3B]">
                    已加密存储 · 留空保持不变
                  </span>
                )}
              </div>
              <textarea
                id={`${uid}-wx-priv`}
                name="private_key_pem"
                rows={3}
                disabled={!isSuperAdmin}
                spellCheck={false}
                value={wx.private_key_pem}
                onChange={(e) => setWx((s) => ({ ...s, private_key_pem: e.target.value }))}
                placeholder={
                  configs?.wechat_v3.private_key_configured
                    ? '已加密托管于数据库，仅在轮换私钥时粘贴新 PEM 内容'
                    : '-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----'
                }
                className="mt-1 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-2.5 font-mono text-[11px] focus:border-[#0E3386] focus:bg-white"
              />
            </div>

            {wx.auth_mode === 'public_key' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${uid}-wx-pubid`} className="block font-bold text-[#334155]">微信支付公钥 ID</label>
                  <input
                    id={`${uid}-wx-pubid`}
                    name="public_key_id"
                    disabled={!isSuperAdmin}
                    spellCheck={false}
                    autoCapitalize="none"
                    value={wx.public_key_id}
                    onChange={(e) => setWx((s) => ({ ...s, public_key_id: e.target.value }))}
                    placeholder="PUB_KEY_ID_..."
                    className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <label htmlFor={`${uid}-wx-pubpem`} className="font-bold text-[#334155]">微信支付公钥 PEM</label>
                    {configs?.wechat_v3.public_key_configured && (
                      <span className="rounded bg-[#E9F5EE] px-1.5 py-0.5 text-[10px] font-bold text-[#1D5C3B]">已保存</span>
                    )}
                  </div>
                  <textarea
                    id={`${uid}-wx-pubpem`}
                    name="public_key_pem"
                    rows={2}
                    disabled={!isSuperAdmin}
                    spellCheck={false}
                    value={wx.public_key_pem}
                    onChange={(e) => setWx((s) => ({ ...s, public_key_pem: e.target.value }))}
                    placeholder={configs?.wechat_v3.public_key_configured ? '留空保持已有公钥不变' : '-----BEGIN PUBLIC KEY-----'}
                    className="mt-1 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-2 font-mono text-[11px] focus:border-[#0E3386] focus:bg-white"
                  />
                </div>
              </div>
            )}

            <div className="rounded-xl bg-[#F8FAFC] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={`${uid}-wx-notify`} className="font-bold text-[#334155]">支付异步回调 URL（配置到微信商户平台）</label>
                <button
                  type="button"
                  onClick={() => onCopyText(wx.notify_url, '微信支付回调地址')}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0E3386] hover:underline cursor-pointer"
                >
                  <Copy className="h-3 w-3" />复制
                </button>
              </div>
              <input
                id={`${uid}-wx-notify`}
                name="notify_url"
                type="url"
                disabled={!isSuperAdmin}
                spellCheck={false}
                value={wx.notify_url}
                onChange={(e) => setWx((s) => ({ ...s, notify_url: e.target.value }))}
                className="h-8 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 font-mono text-[11px]"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-3.5">
            <div className="text-[11px] text-[#64748B]">
              {configs?.wechat_v3.updated_by
                ? `最近保存：${configs.wechat_v3.updated_by} · ${configs.wechat_v3.updated_at?.slice(0, 16).replace('T', ' ')}`
                : '当前读取环境变量默认值'}
            </div>
            <div className="flex flex-wrap gap-2">
              {canTest && (
                <button
                  type="button"
                  disabled={testingGroup === 'wechat_v3'}
                  onClick={() => void handleTest('wechat_v3')}
                  className="yq-btn-secondary"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {testingGroup === 'wechat_v3' ? '自检中…' : '密钥自检'}
                </button>
              )}
              {isSuperAdmin && (
                <button type="submit" disabled={savingGroup === 'wechat_v3'} className="yq-btn-primary">
                  <Save className="h-3.5 w-3.5" />
                  {savingGroup === 'wechat_v3' ? '保存中…' : '保存并热生效'}
                </button>
              )}
            </div>
          </div>
          {renderTestResult('wechat_v3')}
        </form>

        {/* ================= 卡片 2：支付宝官方直连 ================= */}
        <form
          aria-labelledby={`${uid}-ali-title`}
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave(
              'alipay',
              'alipay',
              {
                enabled: ali.enabled,
                app_id: ali.app_id,
                seller_id: ali.seller_id,
                gateway_url: ali.gateway_url,
                sign_type: ali.sign_type,
                private_key: ali.private_key || undefined,
                alipay_public_key: ali.alipay_public_key || undefined,
                notify_url: ali.notify_url,
                return_url: ali.return_url,
              },
              '支付宝官方直连配置',
            );
          }}
          className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#F1F5F9] pb-3.5">
            <div>
              <div className="flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-[#1677FF]" />
                <h2 id={`${uid}-ali-title`} className="text-base font-black text-[#0F172A]">
                  支付宝官方直连（电脑网站 + 当面付扫码）
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                官方 `alipay-sdk-java` · RSA2 非对称签名验签，自动支持生产/沙箱切换
              </p>
            </div>
            <label className="inline-flex items-center gap-2 rounded-xl bg-[#F8FAFC] px-3 py-1.5 text-xs font-bold text-[#0F172A] ring-1 ring-[#E2E8F0] cursor-pointer">
              <input
                type="checkbox"
                name="ali_enabled"
                checked={ali.enabled}
                disabled={!isSuperAdmin}
                onChange={(e) => setAli((s) => ({ ...s, enabled: e.target.checked }))}
                className="h-4 w-4 accent-[#1677FF]"
              />
              启用支付宝
            </label>
          </div>

          <div className="mt-4 space-y-3.5 text-xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`${uid}-ali-app`} className="block font-bold text-[#334155]">支付宝应用 AppID</label>
                <input
                  id={`${uid}-ali-app`}
                  name="ali_app_id"
                  disabled={!isSuperAdmin}
                  spellCheck={false}
                  autoCapitalize="none"
                  inputMode="numeric"
                  value={ali.app_id}
                  onChange={(e) => setAli((s) => ({ ...s, app_id: e.target.value }))}
                  placeholder="202100..."
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor={`${uid}-ali-seller`} className="block font-bold text-[#334155]">收款 PID（seller_id，可选防篡改）</label>
                <input
                  id={`${uid}-ali-seller`}
                  name="seller_id"
                  disabled={!isSuperAdmin}
                  spellCheck={false}
                  autoCapitalize="none"
                  inputMode="numeric"
                  value={ali.seller_id}
                  onChange={(e) => setAli((s) => ({ ...s, seller_id: e.target.value }))}
                  placeholder="2088..."
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
                />
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor={`${uid}-ali-gw`} className="font-bold text-[#334155]">开放平台网关地址</label>
                {isSuperAdmin && (
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAli((s) => ({ ...s, gateway_url: 'https://openapi.alipay.com/gateway.do' }))}
                      className="rounded bg-[#EAEFFA] px-2 py-0.5 text-[10px] font-bold text-[#0E3386] cursor-pointer"
                    >
                      正式网关
                    </button>
                    <button
                      type="button"
                      onClick={() => setAli((s) => ({ ...s, gateway_url: 'https://openapi-sandbox.dl.alipaydev.com/gateway.do' }))}
                      className="rounded bg-[#FEF6E7] px-2 py-0.5 text-[10px] font-bold text-[#9A5B13] cursor-pointer"
                    >
                      沙箱联调网关
                    </button>
                  </div>
                )}
              </div>
              <input
                id={`${uid}-ali-gw`}
                name="gateway_url"
                type="url"
                disabled={!isSuperAdmin}
                spellCheck={false}
                value={ali.gateway_url}
                onChange={(e) => setAli((s) => ({ ...s, gateway_url: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor={`${uid}-ali-priv`} className="font-bold text-[#334155]">应用 RSA2 私钥（PKCS8 Base64 或 PEM）</label>
                {configs?.alipay.private_key_configured && (
                  <span className="rounded bg-[#E9F5EE] px-1.5 py-0.5 text-[10px] font-bold text-[#1D5C3B]">
                    已加密存储 · 留空保持不变
                  </span>
                )}
              </div>
              <textarea
                id={`${uid}-ali-priv`}
                name="ali_private_key"
                rows={3}
                disabled={!isSuperAdmin}
                spellCheck={false}
                value={ali.private_key}
                onChange={(e) => setAli((s) => ({ ...s, private_key: e.target.value }))}
                placeholder={configs?.alipay.private_key_configured ? '已密文保存，仅在更新密钥时粘贴' : 'MIIEvgIBADANBgkqhk...'}
                className="mt-1 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-2.5 font-mono text-[11px] focus:border-[#0E3386] focus:bg-white"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor={`${uid}-ali-pub`} className="font-bold text-[#334155]">支付宝公钥（非应用公钥，用于验签回调）</label>
                {configs?.alipay.alipay_public_key_configured && (
                  <span className="rounded bg-[#E9F5EE] px-1.5 py-0.5 text-[10px] font-bold text-[#1D5C3B]">已保存</span>
                )}
              </div>
              <textarea
                id={`${uid}-ali-pub`}
                name="alipay_public_key"
                rows={2}
                disabled={!isSuperAdmin}
                spellCheck={false}
                value={ali.alipay_public_key}
                onChange={(e) => setAli((s) => ({ ...s, alipay_public_key: e.target.value }))}
                placeholder={configs?.alipay.alipay_public_key_configured ? '留空保持已有支付宝公钥不变' : 'MIIBIjANBgkqhk...'}
                className="mt-1 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-2 font-mono text-[11px] focus:border-[#0E3386] focus:bg-white"
              />
            </div>

            <div className="rounded-xl bg-[#F8FAFC] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={`${uid}-ali-notify`} className="font-bold text-[#334155]">支付宝异步通知 URL（notify_url）</label>
                <button
                  type="button"
                  onClick={() => onCopyText(ali.notify_url, '支付宝异步回调地址')}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0E3386] hover:underline cursor-pointer"
                >
                  <Copy className="h-3 w-3" />复制
                </button>
              </div>
              <input
                id={`${uid}-ali-notify`}
                name="ali_notify_url"
                type="url"
                disabled={!isSuperAdmin}
                spellCheck={false}
                value={ali.notify_url}
                onChange={(e) => setAli((s) => ({ ...s, notify_url: e.target.value }))}
                className="h-8 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 font-mono text-[11px]"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-3.5">
            <div className="text-[11px] text-[#64748B]">
              {configs?.alipay.updated_by
                ? `最近保存：${configs.alipay.updated_by} · ${configs.alipay.updated_at?.slice(0, 16).replace('T', ' ')}`
                : '当前读取环境变量默认值'}
            </div>
            <div className="flex flex-wrap gap-2">
              {canTest && (
                <button
                  type="button"
                  disabled={testingGroup === 'alipay'}
                  onClick={() => void handleTest('alipay')}
                  className="yq-btn-secondary"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {testingGroup === 'alipay' ? '自检中…' : 'RSA2 签名自检'}
                </button>
              )}
              {isSuperAdmin && (
                <button type="submit" disabled={savingGroup === 'alipay'} className="yq-btn-primary">
                  <Save className="h-3.5 w-3.5" />
                  {savingGroup === 'alipay' ? '保存中…' : '保存并热生效'}
                </button>
              )}
            </div>
          </div>
          {renderTestResult('alipay')}
        </form>

        {/* ================= 卡片 3：企业对公银行转账收款账户 ================= */}
        <form
          aria-labelledby={`${uid}-bank-title`}
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave('bank-transfer', 'bank_transfer', bank, '企业对公收款账户');
          }}
          className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#F1F5F9] pb-3.5">
            <div>
              <div className="flex items-center gap-2">
                <Landmark className="h-5 w-5 text-[#0E3386]" />
                <h2 id={`${uid}-bank-title`} className="text-base font-black text-[#0F172A]">
                  企业对公银行转账收款账户（B2B 政采 / 渠道大额主通道）
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                系统自动生成唯一 8 位汇款附言码（YQ-XXXXXXXX），收银指引与对公转账单立即热更新
              </p>
            </div>
            <label className="inline-flex items-center gap-2 rounded-xl bg-[#F8FAFC] px-3 py-1.5 text-xs font-bold text-[#0F172A] ring-1 ring-[#E2E8F0] cursor-pointer">
              <input
                type="checkbox"
                name="bank_enabled"
                checked={bank.enabled}
                disabled={!isSuperAdmin}
                onChange={(e) => setBank((s) => ({ ...s, enabled: e.target.checked }))}
                className="h-4 w-4 accent-[#0E3386]"
              />
              启用对公转账
            </label>
          </div>

          <div className="mt-4 space-y-3.5 text-xs">
            <div>
              <label htmlFor={`${uid}-bank-name`} className="block font-bold text-[#334155]">
                收款公司户名 <span aria-hidden="true">*</span>
              </label>
              <input
                id={`${uid}-bank-name`}
                name="account_name"
                required
                disabled={!isSuperAdmin}
                value={bank.account_name}
                onChange={(e) => setBank((s) => ({ ...s, account_name: e.target.value }))}
                placeholder="元企科技（珠海）有限公司"
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-sm font-bold focus:border-[#0E3386] focus:bg-white"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`${uid}-bank-branch`} className="block font-bold text-[#334155]">
                  开户银行支行名称 <span aria-hidden="true">*</span>
                </label>
                <input
                  id={`${uid}-bank-branch`}
                  name="bank_name"
                  required
                  disabled={!isSuperAdmin}
                  value={bank.bank_name}
                  onChange={(e) => setBank((s) => ({ ...s, bank_name: e.target.value }))}
                  placeholder="例如：中国建设银行珠海分行营业部"
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor={`${uid}-bank-acct`} className="block font-bold text-[#334155]">
                  对公银行账号 <span aria-hidden="true">*</span>
                </label>
                <input
                  id={`${uid}-bank-acct`}
                  name="account_number"
                  required
                  disabled={!isSuperAdmin}
                  spellCheck={false}
                  inputMode="numeric"
                  value={bank.account_number}
                  onChange={(e) => setBank((s) => ({ ...s, account_number: e.target.value }))}
                  placeholder="请输入 8–32 位真实对公银行账号"
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs font-bold focus:border-[#0E3386] focus:bg-white"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`${uid}-bank-code`} className="block font-bold text-[#334155]">联行号（12 位 CNAPS，可选）</label>
                <input
                  id={`${uid}-bank-code`}
                  name="bank_branch_code"
                  disabled={!isSuperAdmin}
                  spellCheck={false}
                  inputMode="numeric"
                  value={bank.bank_branch_code}
                  onChange={(e) => setBank((s) => ({ ...s, bank_branch_code: e.target.value }))}
                  placeholder="例如：105585000018"
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor={`${uid}-bank-expire`} className="block font-bold text-[#334155]">对公转账单有效期（小时）</label>
                <input
                  id={`${uid}-bank-expire`}
                  name="expire_hours"
                  type="number"
                  min={1}
                  max={720}
                  disabled={!isSuperAdmin}
                  value={bank.expire_hours}
                  onChange={(e) => setBank((s) => ({ ...s, expire_hours: Number(e.target.value || 168) }))}
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
                />
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-3.5">
            <div className="text-[11px] text-[#64748B]">
              {configs?.bank_transfer.updated_by
                ? `最近保存：${configs.bank_transfer.updated_by} · ${configs.bank_transfer.updated_at?.slice(0, 16).replace('T', ' ')}`
                : '当前读取环境变量默认值'}
            </div>
            <div className="flex flex-wrap gap-2">
              {canTest && (
                <button
                  type="button"
                  disabled={testingGroup === 'bank_transfer'}
                  onClick={() => void handleTest('bank_transfer')}
                  className="yq-btn-secondary"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {testingGroup === 'bank_transfer' ? '校验中…' : '校验账号格式'}
                </button>
              )}
              {isSuperAdmin && (
                <button type="submit" disabled={savingGroup === 'bank_transfer'} className="yq-btn-primary">
                  <Save className="h-3.5 w-3.5" />
                  {savingGroup === 'bank_transfer' ? '保存中…' : '保存并热生效'}
                </button>
              )}
            </div>
          </div>
          {renderTestResult('bank_transfer')}
        </form>

        {/* ================= 卡片 4：开票销方信息与 V2.1 财务策略 ================= */}
        <form
          aria-labelledby={`${uid}-pol-title`}
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave('finance-policy', 'finance_policy', pol, '财务开票与 V2.1 计费策略');
          }}
          className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#F1F5F9] pb-3.5">
            <div>
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-5 w-5 text-[#EA5B18]" />
                <h2 id={`${uid}-pol-title`} className="text-base font-black text-[#0F172A]">
                  财务开票销方资料与 V2.1 计费策略
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                控制默认增值税税率、扫码收款超时、回调公网域名，以及是否启用 V2.1 仅年费新签策略
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-3.5 text-xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`${uid}-pol-company`} className="block font-bold text-[#334155]">销方公司全称</label>
                <input
                  id={`${uid}-pol-company`}
                  name="seller_company_name"
                  disabled={!isSuperAdmin}
                  value={pol.seller_company_name}
                  onChange={(e) => setPol((s) => ({ ...s, seller_company_name: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs font-bold focus:border-[#0E3386] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor={`${uid}-pol-taxno`} className="block font-bold text-[#334155]">销方纳税人识别号</label>
                <input
                  id={`${uid}-pol-taxno`}
                  name="seller_tax_no"
                  disabled={!isSuperAdmin}
                  spellCheck={false}
                  autoCapitalize="none"
                  value={pol.seller_tax_no}
                  onChange={(e) => setPol((s) => ({ ...s, seller_tax_no: e.target.value }))}
                  placeholder="91440400..."
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label htmlFor={`${uid}-pol-addr`} className="block font-bold text-[#334155]">销方开票地址与电话</label>
              <input
                id={`${uid}-pol-addr`}
                name="seller_address_phone"
                disabled={!isSuperAdmin}
                value={pol.seller_address_phone}
                onChange={(e) => setPol((s) => ({ ...s, seller_address_phone: e.target.value }))}
                placeholder="广东省珠海市..."
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs focus:border-[#0E3386] focus:bg-white"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor={`${uid}-pol-invtype`} className="block font-bold text-[#334155]">默认发票类型</label>
                <select
                  id={`${uid}-pol-invtype`}
                  name="default_invoice_type"
                  disabled={!isSuperAdmin}
                  value={pol.default_invoice_type}
                  onChange={(e) => setPol((s) => ({ ...s, default_invoice_type: e.target.value as 'vat_normal' | 'vat_special' }))}
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 text-xs font-bold"
                >
                  <option value="vat_normal">增值税普通发票</option>
                  <option value="vat_special">增值税专用发票</option>
                </select>
              </div>
              <div>
                <label htmlFor={`${uid}-pol-rate`} className="block font-bold text-[#334155]">默认增值税率</label>
                <select
                  id={`${uid}-pol-rate`}
                  name="default_tax_rate_bps"
                  disabled={!isSuperAdmin}
                  value={pol.default_tax_rate_bps}
                  onChange={(e) => setPol((s) => ({ ...s, default_tax_rate_bps: Number(e.target.value) }))}
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 text-xs font-bold"
                >
                  <option value={600}>6%（信息技术服务）</option>
                  <option value={300}>3%（小规模）</option>
                  <option value={100}>1%（优惠征收）</option>
                  <option value={1300}>13%（软硬件销售）</option>
                  <option value={0}>0%（免税）</option>
                </select>
              </div>
              <div>
                <label htmlFor={`${uid}-pol-exp`} className="block font-bold text-[#334155]">在线扫码单超时（分钟）</label>
                <input
                  id={`${uid}-pol-exp`}
                  name="default_payment_expire_minutes"
                  type="number"
                  min={5}
                  max={10080}
                  disabled={!isSuperAdmin}
                  value={pol.default_payment_expire_minutes}
                  onChange={(e) => setPol((s) => ({ ...s, default_payment_expire_minutes: Number(e.target.value || 120) }))}
                  className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs"
                />
              </div>
            </div>

            <div>
              <label htmlFor={`${uid}-pol-base`} className="block font-bold text-[#334155]">公网 Webhook 根域名</label>
              <input
                id={`${uid}-pol-base`}
                name="public_webhook_base_url"
                type="url"
                disabled={!isSuperAdmin}
                spellCheck={false}
                value={pol.public_webhook_base_url}
                onChange={(e) => setPol((s) => ({ ...s, public_webhook_base_url: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 font-mono text-xs focus:border-[#0E3386] focus:bg-white"
              />
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-[#F4D9A6] bg-[#FFFBF2] p-3 cursor-pointer">
              <input
                type="checkbox"
                name="v21_annual_only_new_contracts"
                checked={pol.v21_annual_only_new_contracts}
                disabled={!isSuperAdmin}
                onChange={(e) => setPol((s) => ({ ...s, v21_annual_only_new_contracts: e.target.checked }))}
                className="mt-0.5 h-4 w-4 accent-[#EA5B18]"
              />
              <div>
                <div className="font-black text-[#9A5B13]">
                  启用 V2.1 严格模式：新签合同仅允许年度服务（EDU-S1）与演示版（DEMO-KIT）
                </div>
                <div className="mt-0.5 text-[11px] text-[#64748B]">
                  开启后，总后台新建授权将阻止签发旧版买断（EDU-H1）与计次（EDU-Y1），历史已签发学校及续期不受影响。
                </div>
              </div>
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-3.5">
            <div className="text-[11px] text-[#64748B]">
              {configs?.finance_policy.updated_by
                ? `最近保存：${configs.finance_policy.updated_by} · ${configs.finance_policy.updated_at?.slice(0, 16).replace('T', ' ')}`
                : '当前读取系统默认策略'}
            </div>
            {isSuperAdmin && (
              <button type="submit" disabled={savingGroup === 'finance_policy'} className="yq-btn-primary">
                <Save className="h-3.5 w-3.5" />
                {savingGroup === 'finance_policy' ? '保存中…' : '保存财务策略'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};

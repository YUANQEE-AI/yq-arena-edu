import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Home,
  LayoutDashboard,
  Presentation,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { tLicenseType } from '@yq-edu/shared';
import { StatusPill } from '../../components/AppChrome';
import { apiRequest } from '../../api/client';
import type { LicenseStatusResp } from './admin-types';

export interface SetupWizardCompleteStepProps {
  lanAddress: string;
  onGoTeacher?: () => void;
  onGoAdmin: () => void;
  onGoHome: () => void;
  flash: (text: string, tone?: 'ok' | 'err' | 'warn') => void;
}

export const SetupWizardCompleteStep: React.FC<SetupWizardCompleteStepProps> = ({
  lanAddress,
  onGoTeacher,
  onGoAdmin,
  onGoHome,
  flash,
}) => {
  const [licStatus, setLicStatus] = useState<LicenseStatusResp | null>(null);
  const [tUsername, setTUsername] = useState('teacher');
  const [tDisplayName, setTDisplayName] = useState('机房主讲教师');
  const [tPassword, setTPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [createdTeacher, setCreatedTeacher] = useState<{ username: string; display_name: string } | null>(null);

  useEffect(() => {
    void apiRequest<LicenseStatusResp>('/api/v1/license/status', { role: 'admin' })
      .then((res) => setLicStatus(res))
      .catch(() => {});
  }, []);

  const lic = licStatus?.license ?? null;

  const handleCreateTeacher = async () => {
    if (!tUsername.trim() || !tDisplayName.trim()) {
      flash('请填写教师登录账号与姓名', 'warn');
      return;
    }
    if (tPassword.length < 6) {
      flash('教师登录密码至少需要 6 位', 'warn');
      return;
    }
    setCreating(true);
    try {
      await apiRequest('/api/v1/admin/teachers', {
        method: 'POST',
        role: 'admin',
        body: {
          username: tUsername.trim(),
          display_name: tDisplayName.trim(),
          password: tPassword,
        },
      });
      setCreatedTeacher({ username: tUsername.trim(), display_name: tDisplayName.trim() });
      flash(`已创建首位教师账号：${tUsername.trim()}`, 'ok');
    } catch (err) {
      flash(err instanceof Error ? err.message : '创建教师账号失败', 'err');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#E9F5EE] text-[#1D5C3B] ring-1 ring-[#B6DFC7]">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-xl font-black text-[#0F172A]">第 4 步 · 授权已激活，准备开课</h2>
          <p className="mt-0.5 text-xs text-[#475569]">
            本机教师主机已完成出厂初始化与正版硬件绑定激活。建议顺手创建首位任课教师账号，即可直接登录开课。
          </p>
        </div>
      </div>

      {/* 激活证书摘要卡 */}
      <div className="rounded-2xl border border-[#B6DFC7] bg-[#F2FBF6] p-4 space-y-2.5" data-testid="wizard-license-certificate">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-black text-[#1D5C3B]">
            <CheckCircle2 className="h-4.5 w-4.5" />
            <span>正式授权证书已生效</span>
          </div>
          <StatusPill tone="green">
            {tLicenseType(licStatus?.license_eval?.license_type ?? 'perpetual')} · {licStatus?.license_eval?.sku ?? 'EDU-H1'}
          </StatusPill>
        </div>

        <div className="grid gap-x-4 gap-y-1.5 text-xs sm:grid-cols-2">
          <div>
            <span className="text-[#475569]">授权编号：</span>
            <span className="font-mono font-bold text-[#0F172A]">{lic?.license_id ?? '已激活'}</span>
          </div>
          <div>
            <span className="text-[#475569]">绑定序列号：</span>
            <span className="font-mono font-bold text-[#0F172A]">{licStatus?.server_serial ?? '—'}</span>
          </div>
          <div>
            <span className="text-[#475569]">学校与场地：</span>
            <span className="font-bold text-[#0F172A]">
              {lic?.school_name ?? licStatus?.school_name ?? '—'} · {lic?.venue_name ?? licStatus?.venue_name ?? '—'}
            </span>
          </div>
          <div>
            <span className="text-[#475569]">配额：</span>
            <span className="font-bold text-[#0F172A]">
              {lic?.student_seats ?? 45} 学生席 · {lic?.teacher_accounts ?? 5} 教师账号
            </span>
          </div>
        </div>

        {lic && lic.packs.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11px] font-semibold text-[#475569]">已解锁课程包：</span>
            {lic.packs.map((p) => (
              <span
                key={p.pack_id}
                className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1D5C3B] ring-1 ring-[#B6DFC7]"
              >
                {p.name ?? p.pack_id}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 快捷创建首位任课教师账号 */}
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-black text-[#0F172A]">
          <UserPlus className="h-4 w-4 text-[#0E3386]" />
          <span>快捷创建首位任课教师账号（推荐）</span>
        </div>

        {createdTeacher ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#B6DFC7] bg-[#E9F5EE] px-3.5 py-2.5 text-xs text-[#1D5C3B]">
            <div>
              <span className="font-black">✓ 教师账号已就绪：</span>
              <span>{createdTeacher.display_name}（账号 </span>
              <span className="font-mono font-bold">{createdTeacher.username}</span>
              <span>）</span>
            </div>
            <span className="text-[11px] font-semibold">密码已加密保存</span>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="grid gap-2.5 sm:grid-cols-3">
              <label className="space-y-1 text-xs font-bold text-[#334155]">
                <span>教师账号</span>
                <input
                  name="teacher_username"
                  value={tUsername}
                  onChange={(e) => setTUsername(e.target.value)}
                  autoComplete="username"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#0F172A]"
                />
              </label>
              <label className="space-y-1 text-xs font-bold text-[#334155]">
                <span>教师姓名</span>
                <input
                  name="teacher_display_name"
                  value={tDisplayName}
                  onChange={(e) => setTDisplayName(e.target.value)}
                  autoComplete="name"
                  className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-normal text-[#0F172A]"
                />
              </label>
              <label className="space-y-1 text-xs font-bold text-[#334155]">
                <span>登录密码（≥6位）</span>
                <input
                  name="teacher_password"
                  type="password"
                  value={tPassword}
                  onChange={(e) => setTPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder="例如 Teacher@2027"
                  className="w-full rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-normal text-[#0F172A]"
                />
              </label>
            </div>
            <button
              type="button"
              disabled={creating}
              onClick={() => void handleCreateTeacher()}
              className="yq-btn-secondary yq-btn-sm inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5" />
              {creating ? '正在创建…' : '创建教师账号'}
            </button>
          </div>
        )}
      </div>

      {/* 局域网学生端提示 */}
      <div className="rounded-xl border border-[#DCE6F8] bg-[#F5F8FF] px-3.5 py-2.5 text-xs text-[#334155]">
        <span className="font-bold text-[#0E3386]">学生端接入提示：</span>
        同局域网下的学生机打开浏览器访问{' '}
        <span className="font-mono font-bold text-[#0F172A] select-all">{lanAddress}</span>{' '}
        或安装学生端桌面版即可自动发现本机教师主机。
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        {onGoTeacher && (
          <button
            type="button"
            onClick={onGoTeacher}
            className="yq-btn-primary flex-1 min-w-[180px] inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-bold cursor-pointer"
          >
            <Presentation className="h-4 w-4" />
            立即进入教师控制台开课
          </button>
        )}
        <button
          type="button"
          onClick={onGoAdmin}
          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-bold cursor-pointer"
        >
          <LayoutDashboard className="h-4 w-4" />
          进入学校管理台
        </button>
        <button
          type="button"
          onClick={onGoHome}
          className="yq-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-sm font-semibold cursor-pointer"
        >
          <Home className="h-4 w-4" />
          返回主页
        </button>
      </div>
    </div>
  );
};

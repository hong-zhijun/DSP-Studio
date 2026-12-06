import { useState, type FormEvent } from 'react';
import {
  Eraser,
  Eye,
  EyeOff,
  LogIn,
  Moon,
  ShieldCheck,
  Sun,
  UserPlus,
} from 'lucide-react';
import {
  AppButton,
  AppInput,
  AppTabs,
  AppTabsContent,
  IconButton,
  KvRow,
  ModuleBox,
  StateTag,
  toast,
  useConfirm,
  type AppTabItem,
} from '@/components/ui';
import { forceClearLocalCacheAndReload } from '@/services/factoryActions';
import { useAuthStore, usePreferencesStore } from '@/stores';

type AuthMode = 'login' | 'register';

const AUTH_TAB_ITEMS: AppTabItem[] = [
  { value: 'login', label: 'LOGIN // 账号登录' },
  { value: 'register', label: 'REGISTER // 注册新账号' },
];

const USERNAME_PATTERN = /^[A-Za-z0-9_-]{3,24}$/;

export function AuthPage() {
  const confirm = useConfirm();
  const resolvedTheme = usePreferencesStore((s) => s.resolvedTheme);
  const toggleTheme = usePreferencesStore((s) => s.toggleTheme);

  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);
  const submitting = useAuthStore((s) => s.submitting);

  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const handleModeChange = (next: string) => {
    const nextMode: AuthMode = next === 'register' ? 'register' : 'login';
    setMode(nextMode);
    setConfirmPassword('');
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      toast.error('请输入登录账号');
      return;
    }

    if (mode === 'register') {
      if (!USERNAME_PATTERN.test(trimmedUsername)) {
        toast.error('登录账号格式不合法', {
          description: '需为 3~24 位字母、数字、下划线或短横线。',
        });
        return;
      }
      const trimmedDisplayName = displayName.trim();
      if (trimmedDisplayName && Array.from(trimmedDisplayName).length > 24) {
        toast.error('用户名长度超出限制', {
          description: '用户名需为 1~24 个字符。',
        });
        return;
      }
      if (password.length < 6) {
        toast.error('密码长度不足', {
          description: '密码至少需要 6 位字符。',
        });
        return;
      }
      if (password !== confirmPassword) {
        toast.error('两次输入的密码不一致', {
          description: '请核对确认密码后重新提交。',
        });
        return;
      }

      try {
        const user = await register(
          trimmedUsername,
          password,
          trimmedDisplayName || undefined,
        );
        toast.success('注册成功，已自动登录', {
          description: `欢迎接入工作台，操作员 [${user.displayName || user.username}]`,
        });
      } catch (err) {
        toast.error('注册失败', {
          description: err instanceof Error ? err.message : '请稍后重试。',
        });
      }
      return;
    }

    if (!password) {
      toast.error('请输入登录密码');
      return;
    }

    try {
      const user = await login(trimmedUsername, password);
      toast.success('身份验证通过', {
        description: `已接入工程工作台 [${user.displayName || user.username}]`,
      });
    } catch (err) {
      toast.error('登录失败', {
        description: err instanceof Error ? err.message : '请检查账号与密码。',
      });
    }
  };

  const handleForceClearCache = async () => {
    const ok = await confirm({
      title: 'PURGE LOCAL CACHE',
      subtitle: '强制清空本机全部缓存并刷新',
      tone: 'danger',
      confirmText: '立即清空并刷新',
      message:
        '将彻底清除本机 IndexedDB、localStorage、sessionStorage 与浏览器缓存并刷新页面，避免残留旧存档影响重新登录。',
    });
    if (!ok) return;
    await forceClearLocalCacheAndReload();
  };

  const passwordToggle = (
    <IconButton
      size="xs"
      variant="ghost"
      tooltip={showPassword ? '隐藏密码' : '显示密码'}
      onClick={() => setShowPassword((prev) => !prev)}
      aria-label={showPassword ? '隐藏密码' : '显示密码'}
      className="h-5 w-5"
    >
      {showPassword ? (
        <EyeOff className="h-3 w-3" />
      ) : (
        <Eye className="h-3 w-3" />
      )}
    </IconButton>
  );

  return (
    <div
      className="dsp-cad-grid relative flex h-screen w-screen flex-col overflow-hidden select-none bg-base text-fg-primary"
      style={{
        backgroundSize: '20px 20px, 20px 20px, 100px 100px, 100px 100px',
      }}
    >
      {/* Top engineering utility strip */}
      <header className="z-10 flex h-[44px] shrink-0 items-center justify-between border-b border-subtle bg-panel px-3 text-[12px]">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-[3px] border border-teal bg-teal-soft px-1.5 py-[2px]">
            <img
              src="/logo.png"
              alt="DSP-Studio Logo"
              width={18}
              height={18}
              draggable={false}
              className="h-[18px] w-[18px] shrink-0 aspect-square object-contain"
            />
            <span className="text-[12px] font-bold tracking-wider text-teal">
              DSP//STUDIO
            </span>
          </div>
          <StateTag tone="blue" bordered>
            TERMINAL GATE
          </StateTag>
          <span className="hidden text-[11px] text-fg-muted sm:inline">
            LOCAL SIMULATION ENGINE // SNAPSHOT SYNC
          </span>
        </div>

        <div className="flex items-center gap-2">
          <StateTag tone="teal">OPEN ACCESS</StateTag>
          <AppButton
            size="xs"
            variant="danger"
            onClick={() => void handleForceClearCache()}
            aria-label="强制清空本地缓存"
            className="gap-1.5"
          >
            <Eraser className="h-3 w-3" />
            <span>[清缓存]</span>
          </AppButton>
          <AppButton
            size="xs"
            onClick={toggleTheme}
            aria-label="切换深浅主题"
            className="gap-1.5"
          >
            {resolvedTheme === 'dark' ? (
              <>
                <Sun className="h-3 w-3 text-amber" />
                <span>[LIGHT]</span>
              </>
            ) : (
              <>
                <Moon className="h-3 w-3 text-sky" />
                <span>[DARK]</span>
              </>
            )}
          </AppButton>
        </div>
      </header>

      {/* Centered precision engineering authentication terminal */}
      <main className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-4">
        <div className="w-full max-w-[420px] space-y-3 rounded-[4px] border border-strong bg-panel p-4 shadow-panel">
          {/* Terminal header banner */}
          <div className="flex items-center justify-between gap-2 border-b border-subtle pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[4px] border border-subtle bg-header p-1">
                <img
                  src="/logo.png"
                  alt="DSP-Studio Emblem"
                  width={34}
                  height={34}
                  draggable={false}
                  className="h-full w-full shrink-0 aspect-square object-contain"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="rounded-[3px] border border-teal bg-teal-soft px-2 py-[2px] text-[13px] font-bold tracking-wider text-teal">
                    DSP//STUDIO
                  </span>
                  <StateTag tone="teal" bordered>
                    v0.1
                  </StateTag>
                </div>
                <p className="text-[11px] text-fg-secondary">
                  精密产线仿真工作台 · 操作员接入终端
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 rounded-[3px] border border-subtle bg-header px-2 py-1 text-[10px] text-fg-muted tabular-nums">
              <ShieldCheck className="h-3 w-3 text-teal" />
              <span>SCRYPT</span>
            </div>
          </div>

          {/* Auth form box */}
          <ModuleBox
            title="OPERATOR AUTH // 身份校验"
            status={
              <StateTag tone={mode === 'login' ? 'blue' : 'teal'}>
                {mode === 'login' ? 'SIGN IN' : 'NEW OP'}
              </StateTag>
            }
            bodyClassName="space-y-3"
          >
            <AppTabs
              value={mode}
              onValueChange={handleModeChange}
              items={AUTH_TAB_ITEMS}
              listClassName="w-full grid grid-cols-2"
            >
              <AppTabsContent value="login" className="pt-3 outline-none">
                <form
                  onSubmit={(e) => void handleSubmit(e)}
                  className="space-y-2.5"
                >
                  <div className="space-y-1">
                    <label
                      htmlFor="dsp-login-username"
                      className="block text-[10.5px] font-semibold tracking-wider text-fg-secondary uppercase"
                    >
                      01 // 操作员账号 (USERNAME)
                    </label>
                    <AppInput
                      id="dsp-login-username"
                      prefix="OP:"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="输入用户名"
                      autoComplete="username"
                      autoFocus
                      disabled={submitting}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="dsp-login-password"
                      className="block text-[10.5px] font-semibold tracking-wider text-fg-secondary uppercase"
                    >
                      02 // 访问密码 (PASSWORD)
                    </label>
                    <AppInput
                      id="dsp-login-password"
                      type={showPassword ? 'text' : 'password'}
                      prefix="KEY:"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="输入登录密码"
                      autoComplete="current-password"
                      disabled={submitting}
                      suffix={passwordToggle}
                    />
                  </div>

                  <AppButton
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={submitting}
                    className="mt-1 w-full"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    <span>
                      {submitting
                        ? '[VERIFYING...] 正在验证身份'
                        : '[ENTER] 登录工作台'}
                    </span>
                  </AppButton>
                </form>
              </AppTabsContent>

              <AppTabsContent value="register" className="pt-3 outline-none">
                <form
                  onSubmit={(e) => void handleSubmit(e)}
                  className="space-y-2.5"
                >
                  <div className="space-y-1">
                    <label
                      htmlFor="dsp-register-username"
                      className="block text-[10.5px] font-semibold tracking-wider text-fg-secondary uppercase"
                    >
                      01 // 登录账号 (3~24 位字母/数字/_/-)
                    </label>
                    <AppInput
                      id="dsp-register-username"
                      prefix="ID:"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="例如: icarus_01"
                      autoComplete="username"
                      autoFocus
                      disabled={submitting}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="dsp-register-display-name"
                      className="block text-[10.5px] font-semibold tracking-wider text-fg-secondary uppercase"
                    >
                      02 // 用户名 / 显示昵称 (选填，支持中文)
                    </label>
                    <AppInput
                      id="dsp-register-display-name"
                      prefix="NAME:"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="例如: 星际建筑师（留空则默认同账号）"
                      maxLength={32}
                      disabled={submitting}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="dsp-register-password"
                      className="block text-[10.5px] font-semibold tracking-wider text-fg-secondary uppercase"
                    >
                      03 // 设定密码 (至少 6 位字符)
                    </label>
                    <AppInput
                      id="dsp-register-password"
                      type={showPassword ? 'text' : 'password'}
                      prefix="KEY:"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="输入至少 6 位密码"
                      autoComplete="new-password"
                      disabled={submitting}
                      suffix={passwordToggle}
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="dsp-register-confirm"
                      className="block text-[10.5px] font-semibold tracking-wider text-fg-secondary uppercase"
                    >
                      04 // 确认密码 (CONFIRM)
                    </label>
                    <AppInput
                      id="dsp-register-confirm"
                      type={showPassword ? 'text' : 'password'}
                      prefix="CHK:"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="再次输入密码"
                      autoComplete="new-password"
                      disabled={submitting}
                    />
                  </div>

                  <AppButton
                    type="submit"
                    variant="primary"
                    size="md"
                    disabled={submitting}
                    className="mt-1 w-full"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>
                      {submitting
                        ? '[ENROLLING...] 正在注册并接入'
                        : '[CREATE] 注册并自动登录'}
                    </span>
                  </AppButton>
                </form>
              </AppTabsContent>
            </AppTabs>
          </ModuleBox>

          {/* Compact telemetry footer */}
          <ModuleBox
            title="SYSTEM SPEC // 接入规格"
            status={<StateTag tone="muted">SQLITE WAL</StateTag>}
          >
            <KvRow
              label="注册策略"
              value="开放注册 · 无需邀请码"
              tone="teal"
            />
            <KvRow
              label="会话隔离"
              value="HttpOnly Cookie · 30D"
              tone="blue"
            />
            <KvRow
              label="仿真计算"
              value="本地 Web Worker 零延迟"
              tone="default"
            />
          </ModuleBox>
        </div>
      </main>
    </div>
  );
}

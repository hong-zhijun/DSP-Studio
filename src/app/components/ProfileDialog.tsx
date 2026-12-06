import { Globe, RotateCcw, Save, UserPen } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  AppButton,
  AppDialog,
  AppInput,
  KvRow,
  ModuleBox,
  StateTag,
  toast,
} from '@/components/ui';
import {
  SOLAR_SYSTEM_PLANETS,
  STARTER_BOARD_ID,
} from '@/data/starterPlanet';
import { renameHomePlanetAndSync } from '@/services/factoryActions';
import { useAuthStore, useGraphStore } from '@/stores';

export interface ProfileDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const DEFAULT_HOME_PLANET_NAME = SOLAR_SYSTEM_PLANETS[0]?.name ?? '地中海母星';
const MAX_NAME_LENGTH = 24;

export function ProfileDialog({ open, onOpenChange }: ProfileDialogProps) {
  const user = useAuthStore((s) => s.user);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const isVisitor = useAuthStore((s) => s.visitorMode.active);
  const boards = useGraphStore((s) => s.boards);

  const homeBoard =
    boards.find((b) => b.id === STARTER_BOARD_ID || b.planetSlot === 1) ??
    boards[0];
  const currentHomePlanetName =
    homeBoard?.name?.trim() || DEFAULT_HOME_PLANET_NAME;

  const [displayName, setDisplayName] = useState('');
  const [homePlanetName, setHomePlanetName] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDisplayName(user?.displayName || user?.username || '');
    setHomePlanetName(currentHomePlanetName);
  }, [open, user?.displayName, user?.username, currentHomePlanetName]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving || !user) return;

    const trimmedDisplay = displayName.trim();
    if (!trimmedDisplay) {
      toast.error('请输入用户名');
      return;
    }
    if (Array.from(trimmedDisplay).length > MAX_NAME_LENGTH) {
      toast.error(`用户名长度不能超过 ${MAX_NAME_LENGTH} 个字符`);
      return;
    }

    const trimmedPlanet = homePlanetName.trim();
    if (!isVisitor) {
      if (!trimmedPlanet) {
        toast.error('请输入母星名称');
        return;
      }
      if (Array.from(trimmedPlanet).length > MAX_NAME_LENGTH) {
        toast.error(`母星名称长度不能超过 ${MAX_NAME_LENGTH} 个字符`);
        return;
      }
    }

    const displayChanged = trimmedDisplay !== (user.displayName || user.username);
    const planetChanged = !isVisitor && trimmedPlanet !== currentHomePlanetName;

    if (!displayChanged && !planetChanged) {
      onOpenChange(false);
      return;
    }

    setSaving(true);
    try {
      if (displayChanged) {
        await updateProfile({ displayName: trimmedDisplay });
      }
      if (planetChanged) {
        await renameHomePlanetAndSync(trimmedPlanet);
      }
      const changedLabels: string[] = [];
      if (displayChanged) changedLabels.push(`用户名：${trimmedDisplay}`);
      if (planetChanged) changedLabels.push(`母星：${trimmedPlanet}`);
      toast.success('资料与母星命名已更新', {
        description: `${changedLabels.join(' · ')}（已同步，邻居列表立即可见）`,
      });
      onOpenChange(false);
    } catch (err) {
      toast.error('保存失败', {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      title="OPERATOR PROFILE"
      subtitle="用户名与母星命名"
      description="用户名将展示于主界面右上角与星系邻居榜单；母星名称将在星图与邻居榜单中对其他操作员可见。"
      size="sm"
      footer={
        <>
          <AppButton
            size="sm"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            取消
          </AppButton>
          <AppButton
            size="sm"
            variant="primary"
            type="submit"
            form="dsp-operator-profile-form"
            disabled={saving}
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? '保存中...' : '保存并同步'}</span>
          </AppButton>
        </>
      }
    >
      <form
        id="dsp-operator-profile-form"
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-3"
      >
        <ModuleBox
          title="IDENTITY // 操作员档案"
          status={<StateTag tone="teal">PUBLIC</StateTag>}
          bodyClassName="space-y-2.5"
        >
          <KvRow
            label="登录账号 (不可更改)"
            value={user?.username ?? '-'}
            tone="muted"
          />

          <div className="space-y-1">
            <label
              htmlFor="dsp-profile-display-name"
              className="flex items-center justify-between text-[11px] font-semibold text-fg-secondary"
            >
              <span className="inline-flex items-center gap-1">
                <UserPen className="h-3 w-3 text-teal" />
                <span>用户名（对外显示）</span>
              </span>
              <span className="text-[10px] text-fg-muted tabular-nums">
                {Array.from(displayName.trim()).length}/{MAX_NAME_LENGTH}
              </span>
            </label>
            <AppInput
              id="dsp-profile-display-name"
              prefix="NAME:"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="输入用户名，支持中英文"
              maxLength={32}
              disabled={saving}
              autoFocus
            />
          </div>
        </ModuleBox>

        <ModuleBox
          title="HOMEWORLD // 母星自定义命名"
          status={
            <StateTag tone={isVisitor ? 'orange' : 'blue'}>
              {isVisitor ? 'LOCKED' : '[01] HOME'}
            </StateTag>
          }
          bodyClassName="space-y-2.5"
        >
          <div className="space-y-1">
            <label
              htmlFor="dsp-profile-home-planet"
              className="flex items-center justify-between text-[11px] font-semibold text-fg-secondary"
            >
              <span className="inline-flex items-center gap-1">
                <Globe className="h-3 w-3 text-sky" />
                <span>母星名称（所有人可见）</span>
              </span>
              <span className="text-[10px] text-fg-muted tabular-nums">
                {Array.from(homePlanetName.trim()).length}/{MAX_NAME_LENGTH}
              </span>
            </label>
            <AppInput
              id="dsp-profile-home-planet"
              prefix="[01]"
              value={homePlanetName}
              onChange={(e) => setHomePlanetName(e.target.value)}
              placeholder={`例如：${DEFAULT_HOME_PLANET_NAME}`}
              maxLength={32}
              disabled={saving || isVisitor}
            />
          </div>

          {isVisitor ? (
            <p className="text-[11px] text-amber">
              当前处于只读观摩模式，返回自己的母星后可修改母星名称。
            </p>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] text-fg-muted">
                保存后自动同步至云端与邻居星图
              </span>
              <AppButton
                size="xs"
                type="button"
                disabled={saving || homePlanetName.trim() === DEFAULT_HOME_PLANET_NAME}
                onClick={() => setHomePlanetName(DEFAULT_HOME_PLANET_NAME)}
              >
                <RotateCcw className="h-3 w-3" />
                <span>恢复默认</span>
              </AppButton>
            </div>
          )}
        </ModuleBox>
      </form>
    </AppDialog>
  );
}

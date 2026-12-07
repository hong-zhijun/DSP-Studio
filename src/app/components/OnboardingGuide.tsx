import {
  ArrowRight,
  Cable,
  Cpu,
  Factory,
  FlaskConical,
  Sparkles,
} from 'lucide-react';
import { useMemo } from 'react';
import {
  AppButton,
  AppDialog,
  AppSpotlightTour,
  StateTag,
  toast,
  type SpotlightTourStep,
} from '@/components/ui';
import { usePreferencesStore } from '@/stores';

export type OnboardingPhase = 'closed' | 'intro' | 'tour';

export interface OnboardingGuideProps {
  phase: OnboardingPhase;
  stepIndex: number;
  onPhaseChange: (phase: OnboardingPhase) => void;
  onStepIndexChange: (index: number) => void;
}

const CORE_LOOP_CARDS = [
  {
    code: '01',
    title: '拖建筑到画布',
    desc: '从左边栏按住采矿机、熔炉、制造台或风电，直接拖到中间图纸上就能建。',
    icon: Factory,
    borderClass: 'border-l-teal',
    iconClass: 'text-teal',
    tone: 'teal' as const,
  },
  {
    code: '02',
    title: '端口拉线连传送带',
    desc: '从机器右边输出口拖线到另一台左边输入口，物品就会顺着传送带自动跑起来。',
    icon: Cable,
    borderClass: 'border-l-sky',
    iconClass: 'text-sky',
    tone: 'blue' as const,
  },
  {
    code: '03',
    title: '点机器选配方',
    desc: '选中熔炉或制造台，在右边选要造什么（比如铁矿 → 铁块 → 齿轮 / 电路板）。',
    icon: Cpu,
    borderClass: 'border-l-amber',
    iconClass: 'text-amber',
    tone: 'orange' as const,
  },
  {
    code: '04',
    title: '充建材 + 研科技',
    desc: '零件连进着陆舱能自动充进背包当建材；研究站搓出科研矩阵，去科技树解锁新机器和新星球。',
    icon: FlaskConical,
    borderClass: 'border-l-quantum',
    iconClass: 'text-quantum',
    tone: 'purple' as const,
  },
];

export function OnboardingGuide({
  phase,
  stepIndex,
  onPhaseChange,
  onStepIndexChange,
}: OnboardingGuideProps) {
  const setHasCompletedOnboarding = usePreferencesStore(
    (s) => s.setHasCompletedOnboarding,
  );
  const setLeftSidebarOpen = usePreferencesStore((s) => s.setLeftSidebarOpen);
  const setRightSidebarOpen = usePreferencesStore((s) => s.setRightSidebarOpen);

  const handleDismiss = () => {
    setHasCompletedOnboarding(true);
    onPhaseChange('closed');
  };

  const handleFinishTour = () => {
    setHasCompletedOnboarding(true);
    onPhaseChange('closed');
    toast.success('新手引导已完成，开始搭你的第一条产线吧！', {
      description: '之后随时可以点击右上角「?」按钮重新查看玩法说明。',
    });
  };

  const handleStartTour = () => {
    setLeftSidebarOpen(true);
    setRightSidebarOpen(true);
    onStepIndexChange(0);
    onPhaseChange('tour');
  };

  const tourSteps = useMemo<SpotlightTourStep[]>(
    () => [
      {
        id: 'left-palette',
        targetSelector: '[data-tour="left-palette"]',
        badge: '01/06',
        tone: 'teal',
        title: '这里拿建筑、看背包',
        placement: 'right',
        padding: 4,
        onEnter: () => setLeftSidebarOpen(true),
        content: (
          <div className="space-y-1.5">
            <p>
              按住任意建筑<strong className="text-fg-primary">直接拖到中间画布</strong>
              就能建造；单击建筑可以查看说明和造价。
            </p>
            <p>
              最底下的<strong className="text-teal">【背包】</strong>能看手里有多少建材，缺零星基础件时也可以在里面手搓救急。
            </p>
          </div>
        ),
      },
      {
        id: 'canvas-stage',
        targetSelector: '[data-tour="canvas-stage"]',
        badge: '02/06',
        tone: 'blue',
        title: '在这里搭产线、连传送带',
        placement: 'center',
        padding: 0,
        content: (
          <div className="space-y-1.5">
            <p>
              滚轮缩放画面，按住空白处拖动平移。
            </p>
            <p>
              <strong className="text-fg-primary">连线方式：</strong>从机器
              <span className="font-semibold text-teal">右边输出口</span>
              拖线到另一台机器
              <span className="font-semibold text-sky">左边输入口</span>
              就会自动铺传送带（矿脉直连采矿机不扣带材）。
            </p>
            <p>
              开局自带的<strong className="text-fg-primary">【着陆舱】</strong>
              会提供起步电力，把做好的铁块/齿轮连进去，就能自动收进背包当建材。
            </p>
          </div>
        ),
      },
      {
        id: 'canvas-toolbar',
        targetSelector: '[data-tour="canvas-toolbar"]',
        badge: '03/06',
        tone: 'teal',
        title: '找不到矿？点这里一键定位',
        placement: 'top',
        padding: 6,
        content: (
          <div className="space-y-1.5">
            <p>
              画布很大，找不到铁矿、铜矿在哪？点这里的
              <strong className="text-teal">【资源定位】</strong>
              就能按矿种一键飞过去。
            </p>
            <p>
              平时也常用这里的<strong className="text-fg-primary">撤回 / 重做</strong>（
              <code className="rounded-[2px] border border-subtle bg-cell px-1 text-[11px]">
                Ctrl+Z
              </code>
              ）、切换传送带等级，或按{' '}
              <code className="rounded-[2px] border border-subtle bg-cell px-1 text-[11px]">
                F
              </code>{' '}
              一键看全图。
            </p>
          </div>
        ),
      },
      {
        id: 'right-inspector',
        targetSelector: '[data-tour="right-inspector"]',
        badge: '04/06',
        tone: 'orange',
        title: '点机器就在这儿改配方',
        placement: 'left',
        padding: 4,
        onEnter: () => setRightSidebarOpen(true),
        content: (
          <div className="space-y-1.5">
            <p>
              点击画布上任意机器或传送带，这里就会出现配置项：
              <strong className="text-fg-primary">选合成配方</strong>、调
              <strong className="text-fg-primary">并联台数</strong>
              （一台顶多台，省地方）、旋转方向或拆除退料。
            </p>
            <p>
              没选机器时，这里会显示当前背包建材和
              <span className="font-semibold text-amber">缺料 / 堵线告警</span>
              ，点一下就能跳过去处理。
            </p>
          </div>
        ),
      },
      {
        id: 'topbar-energy',
        targetSelector:
          '[data-tour="topbar-energy"], [data-tour="topbar-energy-btn"]',
        badge: '05/06',
        tone: 'orange',
        title: '留意电量，不够就补风电',
        placement: 'bottom',
        padding: 6,
        content: (
          <div className="space-y-1.5">
            <p>
              机器运转要耗电。这里会实时显示<strong className="text-fg-primary">用电 / 发电</strong>
              ，一旦变黄或变红，全厂效率都会变慢。
            </p>
            <p>
              电量紧张时，直接从左边拖几个
              <strong className="text-amber">风力涡轮机</strong>
              放到画布空地上就行；点这里还能看太阳戴森球和电网曲线。
            </p>
          </div>
        ),
      },
      {
        id: 'topbar-tech',
        targetSelector: '[data-tour="topbar-tech"]',
        badge: '06/06',
        tone: 'purple',
        title: '点科技树，解锁新机器和外星',
        placement: 'bottom',
        padding: 6,
        content: (
          <div className="space-y-1.5">
            <p>
              用<strong className="text-fg-primary">矩阵研究站</strong>
              做出蓝色「电磁矩阵」后，点这里（或按{' '}
              <code className="rounded-[2px] border border-subtle bg-cell px-1 text-[11px]">
                T
              </code>
              ）进科技树，解锁更快的传送带、物流塔和高级配方。
            </p>
            <p>
              科技解锁外星球后，点顶栏正中间的
              <strong className="text-teal">星球名称按钮</strong>
              就能飞去荒漠星、气态巨星等星球开分厂！
            </p>
          </div>
        ),
      },
    ],
    [setLeftSidebarOpen, setRightSidebarOpen],
  );

  return (
    <>
      {/* Stage 1: Plain-language overview dialog */}
      <AppDialog
        open={phase === 'intro'}
        onOpenChange={(open) => {
          if (!open) handleDismiss();
        }}
        title="QUICK START"
        subtitle="一分钟搞懂怎么玩"
        size="md"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <AppButton size="sm" variant="ghost" onClick={handleDismiss}>
              跳过，我自己摸索
            </AppButton>
            <AppButton size="sm" variant="primary" onClick={handleStartTour}>
              <span>开始界面引导 (6 步)</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </AppButton>
          </div>
        }
      >
        <div className="space-y-3.5">
          {/* Plain-language pitch */}
          <div className="rounded-[3px] border border-subtle border-l-2 border-l-teal bg-header p-3">
            <div className="mb-1 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-teal" />
              <span className="text-[12.5px] font-bold text-fg-primary">
                这是做什么的？
              </span>
              <StateTag tone="teal" bordered>
                自动化造厂
              </StateTag>
            </div>
            <p className="text-[12.5px] leading-relaxed text-fg-secondary">
              这是一个<strong className="text-fg-primary">网页版自动化工厂建造游戏</strong>
              （玩法灵感来自《戴森球计划》）。你要在图纸上把矿挖出来、炼成零件、拉上传送带让工厂自己不停运转，再用做出来的科研方块点亮科技树、开拓外星球，一路建起环绕恒星的
              <strong className="text-teal">戴森球</strong>。
            </p>
          </div>

          {/* 4-step core loop */}
          <div className="space-y-2">
            <div className="text-[11px] font-bold tracking-wider text-fg-muted">
              CORE LOOP // 玩法就 4 步
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CORE_LOOP_CARDS.map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.code}
                    className={`rounded-[3px] border border-subtle border-l-2 ${card.borderClass} bg-header p-2.5`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5 text-[12.5px] font-bold text-fg-primary">
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${card.iconClass}`} />
                        <span>{card.title}</span>
                      </span>
                      <StateTag tone={card.tone}>{card.code}</StateTag>
                    </div>
                    <p className="text-[11.5px] leading-relaxed text-fg-secondary">
                      {card.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Reassuring tip */}
          <div className="rounded-[3px] border border-teal/40 bg-teal-soft px-3 py-2 text-[11.5px] leading-relaxed text-fg-primary">
            <strong className="text-teal">放心随便试：</strong>
            拆除建筑和传送带都会 <strong className="text-teal">100% 全额退还材料</strong>
            ，放歪了随时按{' '}
            <code className="rounded-[2px] border border-subtle bg-panel px-1 text-[11px]">
              Ctrl+Z
            </code>{' '}
            撤回。点下面按钮，用 6 个小提示带你认一遍界面位置。
          </div>
        </div>
      </AppDialog>

      {/* Stage 2: Step-by-step spotlight tips */}
      <AppSpotlightTour
        open={phase === 'tour'}
        steps={tourSteps}
        stepIndex={stepIndex}
        onStepChange={onStepIndexChange}
        onClose={handleDismiss}
        onFinish={handleFinishTour}
        onBackToIntro={() => onPhaseChange('intro')}
        skipLabel="跳过引导"
        prevLabel="上一步"
        nextLabel="下一步"
        finishLabel="知道了，开始玩"
      />
    </>
  );
}

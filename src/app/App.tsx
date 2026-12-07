import { useEffect, useRef, useState } from 'react';
import {
  AppToaster,
  AppTooltipProvider,
  ConfirmProvider,
  KvRow,
  ModuleBox,
  StateTag,
} from '@/components/ui';
import { useAuthStore, usePreferencesStore } from '@/stores';
import { ThemeProvider } from './ThemeProvider';
import { AuthPage } from './components/AuthPage';
import { CanvasStage } from './components/CanvasStage';
import { EnergyStatusDrawer } from './components/EnergyStatusDrawer';
import { LeftPaletteSidebar } from './components/LeftPaletteSidebar';
import { NeighborsDrawer } from './components/NeighborsDrawer';
import {
  OnboardingGuide,
  type OnboardingPhase,
} from './components/OnboardingGuide';
import { PlanetSelectorDialog } from './components/PlanetSelectorDialog';
import { ProfileDialog } from './components/ProfileDialog';
import { RightTelemetrySidebar } from './components/RightTelemetrySidebar';
import { StorageDialog } from './components/StorageDialog';
import { TechTreeDialog } from './components/TechTreeDialog';
import { TelemetryDrawer } from './components/TelemetryDrawer';
import { Topbar } from './components/Topbar';
import { useEngineSync } from './useEngineSync';

function WorkbenchShell() {
  useEngineSync();

  const leftSidebarOpen = usePreferencesStore((s) => s.leftSidebarOpen);
  const rightSidebarOpen = usePreferencesStore((s) => s.rightSidebarOpen);
  const hasCompletedOnboarding = usePreferencesStore(
    (s) => s.hasCompletedOnboarding,
  );
  const isVisitor = useAuthStore((s) => s.visitorMode.active);

  const [planetSelectorOpen, setPlanetSelectorOpen] = useState(false);
  const [storageOpen, setStorageOpen] = useState(false);
  const [telemetryOpen, setTelemetryOpen] = useState(false);
  const [energyPanelOpen, setEnergyPanelOpen] = useState(false);
  const [techTreeOpen, setTechTreeOpen] = useState(false);
  const [neighborsOpen, setNeighborsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [onboardingPhase, setOnboardingPhase] = useState<OnboardingPhase>(() =>
    !hasCompletedOnboarding && !isVisitor ? 'intro' : 'closed',
  );
  const [onboardingStepIndex, setOnboardingStepIndex] = useState(0);
  const prevVisitorRef = useRef(isVisitor);

  // Close active onboarding only when transitioning into visitor mode
  useEffect(() => {
    if (isVisitor && !prevVisitorRef.current && onboardingPhase !== 'closed') {
      setOnboardingPhase('closed');
    }
    prevVisitorRef.current = isVisitor;
  }, [isVisitor, onboardingPhase]);

  const handleOpenOnboarding = () => {
    setOnboardingStepIndex(0);
    setOnboardingPhase('intro');
  };

  // Global workbench shortcuts: T (toggle tech tree) & Ctrl/Cmd+S (open storage dialog)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const isMod = event.ctrlKey || event.metaKey;
      if (isMod && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        setStorageOpen(true);
        return;
      }

      if (
        !isMod &&
        !event.altKey &&
        !event.shiftKey &&
        (event.key === 't' || event.key === 'T')
      ) {
        if (
          !techTreeOpen &&
          document.querySelector(
            '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
          )
        ) {
          return;
        }
        event.preventDefault();
        setTechTreeOpen((prev) => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [techTreeOpen]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden select-none bg-base text-fg-primary">
      <Topbar
        telemetryOpen={telemetryOpen}
        energyPanelOpen={energyPanelOpen}
        onOpenPlanetSelector={() => setPlanetSelectorOpen(true)}
        onOpenStorage={() => setStorageOpen(true)}
        onOpenTelemetry={() => setTelemetryOpen((prev) => !prev)}
        onToggleEnergyPanel={() => setEnergyPanelOpen((prev) => !prev)}
        onOpenTechTree={() => setTechTreeOpen(true)}
        onOpenNeighbors={() => setNeighborsOpen(true)}
        onOpenProfile={() => setProfileOpen(true)}
        onOpenOnboarding={handleOpenOnboarding}
      />

      <main className="flex min-h-0 flex-1 overflow-hidden">
        {leftSidebarOpen ? (
          <LeftPaletteSidebar onOpenTechTree={() => setTechTreeOpen(true)} />
        ) : null}
        <CanvasStage />
        {rightSidebarOpen ? <RightTelemetrySidebar /> : null}
      </main>

      <PlanetSelectorDialog
        open={planetSelectorOpen}
        onOpenChange={setPlanetSelectorOpen}
        onOpenTechTree={() => setTechTreeOpen(true)}
      />
      <StorageDialog open={storageOpen} onOpenChange={setStorageOpen} />
      <EnergyStatusDrawer
        open={energyPanelOpen}
        onOpenChange={setEnergyPanelOpen}
      />
      <TelemetryDrawer open={telemetryOpen} onOpenChange={setTelemetryOpen} />
      <TechTreeDialog open={techTreeOpen} onOpenChange={setTechTreeOpen} />
      <NeighborsDrawer open={neighborsOpen} onOpenChange={setNeighborsOpen} />
      <ProfileDialog open={profileOpen} onOpenChange={setProfileOpen} />
      <OnboardingGuide
        phase={onboardingPhase}
        stepIndex={onboardingStepIndex}
        onPhaseChange={setOnboardingPhase}
        onStepIndexChange={setOnboardingStepIndex}
      />
    </div>
  );
}

function SessionBootGate() {
  return (
    <div
      className="dsp-cad-grid flex h-screen w-screen items-center justify-center overflow-hidden select-none bg-base p-4 text-fg-primary"
      style={{
        backgroundSize: '20px 20px, 20px 20px, 100px 100px, 100px 100px',
      }}
    >
      <div className="w-full max-w-[340px] rounded-[4px] border border-strong bg-panel p-3 shadow-panel">
        <ModuleBox
          title="SESSION PROBE // 会话状态检测"
          status={<StateTag tone="blue">SYNC</StateTag>}
        >
          <KvRow label="终端模块" value="DSP//STUDIO" tone="teal" />
          <KvRow label="认证状态" value="正在校验登录凭证..." tone="blue" />
        </ModuleBox>
      </div>
    </div>
  );
}

function AuthGate() {
  const status = useAuthStore((s) => s.status);
  const checkSession = useAuthStore((s) => s.checkSession);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  if (status === 'loading') {
    return <SessionBootGate />;
  }

  if (status === 'unauthenticated') {
    return <AuthPage />;
  }

  return <WorkbenchShell />;
}

export function App() {
  return (
    <ThemeProvider>
      <AppTooltipProvider>
        <ConfirmProvider>
          <AuthGate />
          <AppToaster />
        </ConfirmProvider>
      </AppTooltipProvider>
    </ThemeProvider>
  );
}

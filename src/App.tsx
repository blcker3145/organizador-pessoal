import { lazy, Suspense, useEffect, useLayoutEffect, useRef, type ComponentType } from "react";
import { revealPage } from "./lib/anim";
import { AssistantDrawer } from "./components/Assistant";
import { AuthScreen, ErrorScreen, LoadingScreen, NewPasswordScreen, OnboardingScreen, SetupMissingScreen } from "./components/Auth";
import { supabaseConfigured } from "./lib/supabase";
import { startAuth, useSessionSelect } from "./lib/sync";
import { CommandPalette, ConfirmDialog, Toasts, WeeklyReview } from "./components/Overlays";
import { QuickCaptureModal } from "./components/QuickCapture";
import { MobileNav, Sidebar } from "./components/Sidebar";
import { TaskDrawer } from "./components/TaskDrawer";
import { useAppSelect } from "./lib/store";
import { ui, uiStore, useRoute } from "./lib/ui";
import { AlertsPanel } from "./components/Alerts";
import { FeedbackButton } from "./components/Feedback";
import { checkDesktopAlerts } from "./lib/alerts";
import { resumeTimer } from "./lib/pomodoro";
import { PomodoroMini } from "./components/PomodoroMini";
import { PomodoroPlayer } from "./components/PomodoroPlayer";
import { TodayPage } from "./pages/Today";

/*
 * Cada página vem num arquivo próprio: o app abre baixando só o essencial.
 * Logo depois de abrir, as outras páginas são baixadas em segundo plano,
 * então trocar de página continua instantâneo.
 */
const pageLoaders = {
  CalendarPage: () => import("./pages/Calendar").then((m) => ({ default: m.CalendarPage })),
  PomodoroPage: () => import("./pages/Pomodoro").then((m) => ({ default: m.PomodoroPage })),
  CreativePage: () => import("./pages/CreativePage").then((m) => ({ default: m.CreativePage })),
  CreativesPage: () => import("./pages/Creatives").then((m) => ({ default: m.CreativesPage })),
  SharedBoardPage: () => import("./pages/SharedBoard").then((m) => ({ default: m.SharedBoardPage })),
  FinancePage: () => import("./pages/Finance").then((m) => ({ default: m.FinancePage })),
  HabitsPage: () => import("./pages/Habits").then((m) => ({ default: m.HabitsPage })),
  MorePage: () => import("./pages/More").then((m) => ({ default: m.MorePage })),
  NotesPage: () => import("./pages/Notes").then((m) => ({ default: m.NotesPage })),
  RoutinePage: () => import("./pages/Routine").then((m) => ({ default: m.RoutinePage })),
  SettingsPage: () => import("./pages/Settings").then((m) => ({ default: m.SettingsPage })),
  TasksPage: () => import("./pages/Tasks").then((m) => ({ default: m.TasksPage })),
  VideoPage: () => import("./pages/VideoPage").then((m) => ({ default: m.VideoPage })),
  VideosPage: () => import("./pages/Videos").then((m) => ({ default: m.VideosPage })),
};

// depois de publicar uma versão nova, os arquivos antigos somem: recarrega uma vez para pegar os novos
const RELOAD_FLAG = "organizador.chunk-reload";
function lazyPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  return lazy(() =>
    load().catch((e) => {
      if (!sessionStorage.getItem(RELOAD_FLAG)) {
        sessionStorage.setItem(RELOAD_FLAG, "1");
        window.location.reload();
      }
      throw e;
    }),
  );
}

export function preloadPages() {
  Object.values(pageLoaders).forEach((load) => load().catch(() => undefined));
}

const CalendarPage = lazyPage(pageLoaders.CalendarPage);
const PomodoroPage = lazyPage(pageLoaders.PomodoroPage);
const CreativePage = lazyPage(pageLoaders.CreativePage);
const CreativesPage = lazyPage(pageLoaders.CreativesPage);
const SharedBoardPage = lazyPage(pageLoaders.SharedBoardPage);
const FinancePage = lazyPage(pageLoaders.FinancePage);
const HabitsPage = lazyPage(pageLoaders.HabitsPage);
const MorePage = lazyPage(pageLoaders.MorePage);
const NotesPage = lazyPage(pageLoaders.NotesPage);
const RoutinePage = lazyPage(pageLoaders.RoutinePage);
const SettingsPage = lazyPage(pageLoaders.SettingsPage);
const TasksPage = lazyPage(pageLoaders.TasksPage);
const VideoPage = lazyPage(pageLoaders.VideoPage);
const VideosPage = lazyPage(pageLoaders.VideosPage);

function useTheme() {
  const theme = useAppSelect((s) => s.settings.theme);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && mq.matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const s = uiStore.get();
        if (s.paletteOpen) ui.closePalette();
        else ui.openPalette();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        if (uiStore.get().assistantOpen) ui.closeAssistant();
        else ui.openAssistant();
        return;
      }
      const target = e.target as HTMLElement;
      const typing = target.closest("input, textarea, select, [contenteditable='true']");
      const s = uiStore.get();
      const overlayOpen = s.paletteOpen || s.captureOpen || s.confirm || s.reviewOpen || s.assistantOpen;
      if (!typing && !overlayOpen && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        ui.openCapture();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function Router() {
  const { parts } = useRoute();
  const [section, id] = parts;
  switch (section) {
    case "agenda":
      return <CalendarPage />;
    case "pomodoro":
      return <PomodoroPage />;
    case "tarefas":
      return <TasksPage />;
    case "ideias":
      return <NotesPage openId={id || null} />;
    case "videos":
      return id ? <VideoPage id={id} /> : <VideosPage />;
    case "criativos":
      return id ? <CreativePage id={id} /> : <CreativesPage />;
    case "habitos":
      return <HabitsPage />;
    case "rotina":
      return <RoutinePage />;
    case "financas":
      return <FinancePage tab={id || "mes"} />;
    case "config":
      return <SettingsPage />;
    case "mais":
      return <MorePage />;
    default:
      return <TodayPage />;
  }
}

startAuth();

export function App() {
  const phase = useSessionSelect((s) => s.phase);
  const { parts } = useRoute();
  useTheme();
  let screen: React.ReactNode;
  // o quadro compartilhado abre sem login: quem visita não entra na conta de ninguém
  if (parts[0] === "compartilhado" && parts[1]) {
    return (
      <>
        <Suspense fallback={<LoadingScreen />}>
          <SharedBoardPage token={parts[1]} />
        </Suspense>
        <Toasts />
      </>
    );
  }
  if (!supabaseConfigured) screen = <SetupMissingScreen />;
  else if (phase === "loading") screen = <LoadingScreen />;
  else if (phase === "signedOut") screen = <AuthScreen />;
  else if (phase === "recovery") screen = <NewPasswordScreen />;
  else if (phase === "onboarding") screen = <OnboardingScreen />;
  else if (phase === "error") screen = <ErrorScreen />;
  else screen = <Workspace />;
  return (
    <>
      {screen}
      <Toasts />
      {phase === "error" && <ConfirmDialog />}
    </>
  );
}

function Workspace() {
  useShortcuts();
  const { path } = useRoute();
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    document.querySelector(".main")?.scrollTo(0, 0);
    ui.closeTask();
  }, [path]);
  // ao trocar de página, os blocos entram em sequência
  useLayoutEffect(() => revealPage(mainRef.current), [path]);
  // o cronômetro volta de onde parou, agora que as preferências já chegaram
  useEffect(() => resumeTimer(), []);
  // as outras páginas chegam em segundo plano, quando o navegador estiver livre
  useEffect(() => {
    sessionStorage.removeItem(RELOAD_FLAG);
    const idle = (window as unknown as { requestIdleCallback?: (fn: () => void) => number }).requestIdleCallback;
    if (idle) idle(preloadPages);
    else window.setTimeout(preloadPages, 1500);
  }, []);
  // avisos de prazo no computador, de minuto em minuto
  useEffect(() => {
    checkDesktopAlerts();
    const id = window.setInterval(checkDesktopAlerts, 60_000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="app">
      <Sidebar />
      <main className="main" ref={mainRef}>
        <Suspense fallback={<div className="page" />}>
          <Router />
        </Suspense>
      </main>
      <MobileNav />
      <FeedbackButton />
      <PomodoroMini />
      <AlertsPanel />
      <PomodoroPlayer />
      <TaskDrawer />
      <AssistantDrawer />
      <QuickCaptureModal />
      <CommandPalette />
      <WeeklyReview />
      <ConfirmDialog />
    </div>
  );
}

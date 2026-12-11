import { AlertsBell } from "./Alerts";
import { useAlerts } from "../lib/alerts";
import { NeuronLogo } from "./Logo";
import {
  CalendarCheck,
  CalendarDays,
  CheckSquare,
  Clapperboard,
  FileText,
  Home,
  Lightbulb,
  Palette,
  MoreHorizontal,
  Plus,
  Repeat2,
  Search,
  Settings,
  Sparkles,
  Sun,
  Wallet,
} from "lucide-react";
import { useMemo, useRef, type ReactNode } from "react";
import { useGlide } from "../lib/anim";
import { useAppSelect } from "../lib/store";
import { useSessionSelect } from "../lib/sync";
import { AccountBox } from "./Auth";
import { navigate, ui, useRoute } from "../lib/ui";
import { cx } from "../lib/util";

export const MODULES: { path: string; label: string; icon: ReactNode }[] = [
  { path: "/hoje", label: "Hoje", icon: <Sun size={16} /> },
  { path: "/agenda", label: "Agenda", icon: <CalendarDays size={16} /> },
  { path: "/pomodoro", label: "Pomodoro", icon: <NeuronLogo bare size={16} className="side-orb" /> },
  { path: "/tarefas", label: "Tarefas", icon: <CheckSquare size={16} /> },
  { path: "/ideias", label: "Ideias & Notas", icon: <Lightbulb size={16} /> },
  { path: "/videos", label: "Vídeos", icon: <Clapperboard size={16} /> },
  { path: "/criativos", label: "Criativos", icon: <Palette size={16} /> },
  { path: "/habitos", label: "Hábitos", icon: <CalendarCheck size={16} /> },
  { path: "/rotina", label: "Rotina", icon: <Repeat2 size={16} /> },
  { path: "/financas", label: "Finanças", icon: <Wallet size={16} /> },
];

function isActive(current: string, path: string) {
  return current === path || current.startsWith(path + "/");
}

export function Sidebar() {
  const { path } = useRoute();
  const user = useSessionSelect((s) => s.user);
  const profileName = useAppSelect((s) => s.profile.name);
  // só o que a barra mostra: digitar numa nota não redesenha a barra inteira
  const favKey = useAppSelect((s) =>
    JSON.stringify(
      s.favorites.map((f) => {
        const list = f.kind === "note" ? s.notes : f.kind === "creative" ? s.creatives : s.videos;
        const item = (list as { id: string; title: string }[]).find((x) => x.id === f.id);
        return item ? [f.kind, item.id, item.title] : null;
      }),
    ),
  );
  // nome do perfil, depois o nome do cadastro, depois o começo do e-mail
  const metaName = (user?.user_metadata?.name as string | undefined)?.trim();
  const emailName = user?.email?.split("@")[0] || "";
  const displayName = profileName.trim() || metaName || emailName || "Meu espaço";
  const favorites = useMemo(
    () =>
      (JSON.parse(favKey) as ([string, string, string] | null)[])
        .filter((f): f is [string, string, string] => !!f)
        .map(([kind, id, title]) => {
          const label = title || "Sem título";
          if (kind === "note") return { key: `n${id}`, label, path: `/ideias/${id}`, icon: <FileText size={15} /> };
          if (kind === "creative") return { key: `c${id}`, label, path: `/criativos/${id}`, icon: <Palette size={15} /> };
          return { key: `v${id}`, label, path: `/videos/${id}`, icon: <Clapperboard size={15} /> };
        }),
    [favKey],
  );

  const navRef = useRef<HTMLElement>(null);
  // o destaque do item ativo desliza de um módulo para o outro
  useGlide(navRef, ".side-item.active", path, "y");

  return (
    <nav className="sidebar" aria-label="Navegação principal" ref={navRef}>
      <span data-glide className="side-glide" aria-hidden />
      <div className="side-ws">
        <NeuronLogo size={24} className="brand-logo" />
        <span className="ellipsis grow" title={user?.email || undefined}>
          {displayName}
        </span>
        <AlertsBell />
      </div>
      <button className="side-item" onClick={ui.openPalette}>
        <Search size={16} /> Buscar <kbd>Ctrl K</kbd>
      </button>
      <button className="side-item" onClick={() => ui.openCapture()}>
        <Plus size={16} /> Captura rápida <kbd>N</kbd>
      </button>
      <button className="side-item ai-glow" onClick={ui.openAssistant}>
        <Sparkles size={16} className="ai-sparkle" /> <span className="ai-text">Assistente IA</span> <kbd>Ctrl J</kbd>
      </button>
      <div className="side-group">Módulos</div>
      {MODULES.map((m) => (
        <a key={m.path} href={`#${m.path}`} className={cx("side-item", isActive(path, m.path) && "active")}>
          {m.icon}
          {m.label}
        </a>
      ))}
      {favorites.length > 0 && (
        <>
          <div className="side-group">Favoritos</div>
          {favorites.map((f) => (
            <a key={f.key} href={`#${f.path}`} className={cx("side-item", path === f.path && "active")}>
              {f.icon}
              <span className="ellipsis">{f.label}</span>
            </a>
          ))}
        </>
      )}
      <div className="side-spacer" />
      <a href="#/config" className={cx("side-item", isActive(path, "/config") && "active")}>
        <Settings size={16} /> Configurações
      </a>
      <AccountBox />
    </nav>
  );
}

export function MobileNav() {
  const { path } = useRoute();
  const { unread } = useAlerts();
  const items = [
    { path: "/hoje", label: "Hoje", icon: <Home size={20} /> },
    { path: "/tarefas", label: "Tarefas", icon: <CheckSquare size={20} /> },
  ];
  const inMore = ["/agenda", "/pomodoro", "/videos", "/criativos", "/habitos", "/rotina", "/financas", "/config", "/mais"].some((p) => isActive(path, p));
  return (
    <nav className="mobile-nav" aria-label="Navegação">
      {items.map((it) => (
        <a key={it.path} href={`#${it.path}`} className={cx(isActive(path, it.path) && "on")}>
          {it.icon}
          {it.label}
        </a>
      ))}
      <button className="plus" onClick={() => ui.openCapture()} aria-label="Captura rápida">
        <span>
          <Plus size={20} />
        </span>
      </button>
      <a href="#/ideias" className={cx(isActive(path, "/ideias") && "on")}>
        <Lightbulb size={20} />
        Ideias
      </a>
      <button className={cx(inMore && "on", unread > 0 && "has-alert")} onClick={() => navigate("/mais")}>
        <MoreHorizontal size={20} />
        Mais
      </button>
    </nav>
  );
}

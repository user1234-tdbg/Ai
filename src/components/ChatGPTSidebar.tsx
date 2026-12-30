import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Code2,
  Folder,
  FolderPlus,
  GitMerge,
  Image as ImageIcon,
  Layers,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  PenSquare,
  Pin,
  PinOff,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { ASSETS } from '../lib/constants.ts';
import { resolveLang, UI_TEXT } from '../lib/i18n.ts';
import type { GoogleAccountInfo } from '../lib/auth.ts';
import type { Conversation, ModelEngineId, ProjectFolder, UserProfile } from '../types/tdbg.ts';

export type ActiveChatMode = ModelEngineId | 'fusion' | 'reasoning' | 'about';

interface ChatGPTSidebarProps {
  mobileOpen: boolean;
  collapsed: boolean;
  onCloseMobile: () => void;
  onToggleCollapse: () => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  activeMode: ActiveChatMode;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => void;
  onTogglePinConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onNewChat: (mode?: ActiveChatMode) => void;
  onOpenSearch: () => void;
  onOpenLibrary: () => void;
  onOpenSettings: () => void;
  onOpenPricing: () => void;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onSignOut: () => void;
  googleUser: GoogleAccountInfo | null;
  profile: UserProfile;
  onToggleTheme: () => void;
  onSetThemeMode?: (mode: 'system' | 'light' | 'dark') => void;
  projects?: ProjectFolder[];
  activeProjectId?: string | null;
  onSelectProject?: (projectId: string | null) => void;
  onCreateProject?: () => void;
  onEditProject?: (project: ProjectFolder) => void;
  onMoveConversationToProject?: (convId: string, projectId: string | undefined) => void;
}

type GroupKey = 'today' | 'yesterday' | 'week' | 'month' | 'older';

const GROUP_LABELS: Record<GroupKey, string> = {
  today: "Aujourd'hui",
  yesterday: 'Hier',
  week: '7 derniers jours',
  month: '30 derniers jours',
  older: 'Plus ancien',
};

function groupByDate(items: Conversation[]) {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  const startWeek = startToday - 7 * 86_400_000;
  const startMonth = startToday - 30 * 86_400_000;

  const buckets: Record<GroupKey, Conversation[]> = {
    today: [],
    yesterday: [],
    week: [],
    month: [],
    older: [],
  };

  for (const c of items) {
    const t = c.updatedAt || c.createdAt;
    if (t >= startToday) buckets.today.push(c);
    else if (t >= startYesterday) buckets.yesterday.push(c);
    else if (t >= startWeek) buckets.week.push(c);
    else if (t >= startMonth) buckets.month.push(c);
    else buckets.older.push(c);
  }

  return (['today', 'yesterday', 'week', 'month', 'older'] as GroupKey[])
    .filter((k) => buckets[k].length > 0)
    .map((k) => ({ key: k, label: GROUP_LABELS[k], list: buckets[k] }));
}

const GPT_SHORTCUTS: Array<{
  id: ActiveChatMode;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'fusion', label: 'TDBG ASTRA.2.0', icon: GitMerge },
  { id: 'gauth', label: 'TDBG OMNI', icon: Layers },
  { id: 'developer', label: 'TDBG Code', icon: Code2 },
  { id: 'about', label: 'À PROPOS DE TDBG GROUP', icon: Building2 },
];

export const ChatGPTSidebar = React.memo(function ChatGPTSidebar({
  mobileOpen,
  collapsed,
  onCloseMobile,
  onToggleCollapse,
  conversations,
  activeConversationId,
  activeMode,
  onSelectConversation,
  onRenameConversation,
  onTogglePinConversation,
  onDeleteConversation,
  onNewChat,
  onOpenSearch,
  onOpenLibrary,
  onOpenSettings,
  onOpenPricing,
  onOpenAuth,
  onSignOut,
  googleUser,
  profile,
  onToggleTheme,
  onSetThemeMode,
  projects = [],
  activeProjectId = null,
  onSelectProject,
  onCreateProject,
  onEditProject,
  onMoveConversationToProject,
}: ChatGPTSidebarProps) {
  const [menuConvId, setMenuConvId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const t = UI_TEXT[resolveLang(profile.language)];

  const { pinnedList, grouped } = useMemo(() => {
    const visible = activeProjectId
      ? conversations.filter((c) => c.projectId === activeProjectId)
      : conversations;
    const pinned = visible
      .filter((c) => c.pinned)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const unpinned = visible
      .filter((c) => !c.pinned)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return { pinnedList: pinned, grouped: groupByDate(unpinned) };
  }, [conversations, activeProjectId]);

  useEffect(() => {
    if (!renamingId) return;
    const t = window.setTimeout(() => renameInputRef.current?.focus(), 10);
    return () => window.clearTimeout(t);
  }, [renamingId]);

  const commitRename = (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) onRenameConversation(id, trimmed);
    setRenamingId(null);
    setRenameDraft('');
  };

  const renderConversationRow = (conv: Conversation) => {
    const isActive = conv.id === activeConversationId;
    const isRenaming = renamingId === conv.id;
    const isMenuOpen = menuConvId === conv.id;
    const isConfirmingDelete = confirmDeleteId === conv.id;

    return (
      <li
        key={conv.id}
        className={`group relative flex items-center rounded-lg transition-colors ${
          isActive
            ? 'bg-black/6 dark:bg-[#262626]'
            : 'hover:bg-black/4 dark:hover:bg-[#242424]'
        }`}
      >
        {isRenaming ? (
          <input
            ref={renameInputRef}
            type="text"
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onBlur={() => commitRename(conv.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename(conv.id);
              if (e.key === 'Escape') {
                setRenamingId(null);
                setRenameDraft('');
              }
            }}
            className="w-full rounded-lg bg-white px-2.5 py-1.5 text-[14px] leading-5 text-[#0D0D0D] ring-1 ring-black/25 focus:outline-none dark:bg-[#2F2F2F] dark:text-[#ECECEC] dark:ring-white/30"
          />
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                onSelectConversation(conv.id);
                onCloseMobile();
              }}
              className={`flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2.5 py-2 pr-9 text-left text-[14px] leading-5 ${
                isActive
                  ? 'text-[#0D0D0D] dark:text-white'
                  : 'text-[#0D0D0D]/90 dark:text-[#ECECEC]'
              }`}
            >
              {conv.pinned && (
                <Pin className="h-3.5 w-3.5 shrink-0 text-[#8E8E8E]" aria-hidden="true" />
              )}
              <span className="truncate">{conv.title || 'Nouveau chat'}</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setConfirmDeleteId(null);
                setMenuConvId(isMenuOpen ? null : conv.id);
              }}
              aria-label="Options du chat"
              title="Options du chat"
              className={`absolute right-1 touch-manipulation rounded-md p-1.5 text-[#8E8E8E] transition-opacity hover:bg-black/6 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white ${
                isMenuOpen || isActive
                  ? 'opacity-100'
                  : 'opacity-75 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100'
              }`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            {isMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => {
                    setMenuConvId(null);
                    setConfirmDeleteId(null);
                  }}
                />
                <div className="absolute right-0 top-full z-50 mt-1 w-44 rounded-xl border border-black/10 bg-white p-1 shadow-xl dark:border-white/10 dark:bg-[#2F2F2F]">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuConvId(null);
                      setConfirmDeleteId(null);
                      onTogglePinConversation(conv.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[#0D0D0D] hover:bg-black/5 dark:text-[#ECECEC] dark:hover:bg-white/10"
                  >
                    {conv.pinned ? (
                      <>
                        <PinOff className="h-3.5 w-3.5" />
                        Désépingler
                      </>
                    ) : (
                      <>
                        <Pin className="h-3.5 w-3.5" />
                        Épingler
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuConvId(null);
                      setConfirmDeleteId(null);
                      setRenamingId(conv.id);
                      setRenameDraft(conv.title);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[#0D0D0D] hover:bg-black/5 dark:text-[#ECECEC] dark:hover:bg-white/10"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Renommer
                  </button>
                  {onMoveConversationToProject && projects.length > 0 && (
                    <div className="mt-0.5 border-t border-black/8 pt-1 dark:border-white/8">
                      <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[#8E8E8E]">
                        Dossier
                      </p>
                      {conv.projectId && (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuConvId(null);
                            onMoveConversationToProject(conv.id, undefined);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11.5px] text-[#8E8E8E] hover:bg-black/5 dark:hover:bg-white/10"
                        >
                          Retirer du dossier
                        </button>
                      )}
                      {projects.map((proj) => (
                        <button
                          key={proj.id}
                          type="button"
                          onClick={() => {
                            setMenuConvId(null);
                            onMoveConversationToProject(conv.id, proj.id);
                          }}
                          className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11.5px] hover:bg-black/5 dark:hover:bg-white/10 ${
                            conv.projectId === proj.id ? 'font-semibold text-[var(--tdbg-accent-link)]' : ''
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: proj.color }}
                          />
                          <span className="truncate">{proj.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="my-0.5 border-t border-black/8 dark:border-white/8" />
                  {isConfirmingDelete ? (
                    <div className="flex items-center gap-1 p-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuConvId(null);
                          setConfirmDeleteId(null);
                          onDeleteConversation(conv.id);
                        }}
                        className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-red-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                      >
                        <Trash2 className="h-3 w-3" />
                        Confirmer
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg px-2 py-1.5 text-xs text-[#5D5D5D] hover:bg-black/5 dark:text-[#B4B4B4] dark:hover:bg-white/10"
                      >
                        Non
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(conv.id)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-red-600 hover:bg-red-500/10 dark:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t.delete}
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </li>
    );
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex h-full w-[260px] shrink-0 flex-col bg-[#F9F9F9] transition-transform duration-150 ease-out dark:bg-[#181818] lg:static lg:transition-[width,opacity] lg:duration-150 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        } ${collapsed ? 'lg:w-0 lg:overflow-hidden lg:opacity-0 lg:pointer-events-none' : 'lg:translate-x-0 lg:w-[260px] lg:opacity-100'}`}
      >
        {/* Top Row: Collapse + Search/New icons (exact ChatGPT desktop header) */}
        <div className="flex h-14 shrink-0 items-center justify-between px-2.5">
          <button
            type="button"
            onClick={() => {
              onNewChat('auto');
              onCloseMobile();
            }}
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-black/6 dark:hover:bg-[#2F2F2F]"
          >
            <div className="h-6 w-6 shrink-0 overflow-hidden rounded-full bg-black">
              <img
                src={ASSETS.emblem}
                alt="TDBG AI"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </div>
            <span className="text-[14px] font-semibold tracking-tight text-[#0D0D0D] dark:text-[#ECECEC] whitespace-nowrap">
              TDBG AI
            </span>
          </button>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onToggleCollapse}
              title={t.closeSidebar}
              aria-label={t.closeSidebar}
              className="hidden rounded-lg p-2 text-[#5D5D5D] transition-colors hover:bg-black/6 hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:bg-[#2F2F2F] dark:hover:text-white lg:inline-flex"
            >
              <PanelLeftClose className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label={t.closeMenu}
              className="rounded-lg p-2 text-[#5D5D5D] hover:bg-black/6 dark:text-[#B4B4B4] dark:hover:bg-[#2F2F2F] lg:hidden"
            >
              <X className="h-[18px] w-[18px]" />
            </button>
          </div>
        </div>

        {/* Scrollable Nav + Date-Grouped Chats */}
        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {/* Core ChatGPT Actions */}
          <div className="space-y-0.5 pb-4">
            <button
              type="button"
              onClick={() => {
                onNewChat('auto');
                onCloseMobile();
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-[#212121] whitespace-nowrap"
            >
              <PenSquare className="h-[17px] w-[17px] shrink-0" />
              <span>{t.newChat}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenSearch();
                onCloseMobile();
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-[#212121] whitespace-nowrap"
            >
              <Search className="h-[17px] w-[17px] shrink-0" />
              <span>{t.searchChats}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenLibrary();
                onCloseMobile();
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[14px] text-[#0D0D0D] transition-colors hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-[#212121] whitespace-nowrap"
            >
              <ImageIcon className="h-[17px] w-[17px] shrink-0" />
              <span>{t.library}</span>
            </button>
          </div>

          {/* GPTs-style TDBG Shortcuts */}
          <div className="space-y-0.5 pb-4">
            <p className="px-2.5 pb-1 text-[12px] font-semibold text-[#8E8E8E]">{t.explore}</p>
            <button
              type="button"
              onClick={() => {
                onNewChat('auto');
                onCloseMobile();
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[14px] transition-colors whitespace-nowrap ${
                activeMode === 'auto' && !activeConversationId
                  ? 'bg-black/6 font-medium text-[#0D0D0D] dark:bg-[#212121] dark:text-white'
                  : 'text-[#0D0D0D] hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-[#212121]'
              }`}
            >
              <div className="h-[18px] w-[18px] shrink-0 overflow-hidden rounded-full bg-black">
                <img
                  src={ASSETS.emblem}
                  alt=""
                  aria-hidden="true"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </div>
              <span>TDBG AI</span>
            </button>

            {GPT_SHORTCUTS.map((item) => {
              const Icon = item.icon;
              const isSelected = activeMode === item.id && !activeConversationId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onNewChat(item.id);
                    onCloseMobile();
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[14px] transition-colors whitespace-nowrap ${
                    isSelected
                      ? 'bg-black/6 font-medium text-[#0D0D0D] dark:bg-[#212121] dark:text-white'
                      : 'text-[#0D0D0D] hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-[#212121]'
                  }`}
                >
                  <Icon className="h-[17px] w-[17px] shrink-0 text-[#5D5D5D] dark:text-[#B4B4B4]" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Projects / Thematic Folders */}
          {onCreateProject && (
            <div className="space-y-0.5 pb-3">
              <div className="flex items-center justify-between px-2.5 pb-1">
                <p className="text-[12px] font-semibold text-[#8E8E8E]">Projets / Dossiers</p>
                <button
                  type="button"
                  onClick={() => {
                    onCreateProject();
                    onCloseMobile();
                  }}
                  title="Créer un projet"
                  aria-label="Créer un projet"
                  className="rounded-md p-1 text-[#8E8E8E] hover:bg-black/6 hover:text-[#0D0D0D] dark:hover:bg-white/10 dark:hover:text-white"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </button>
              </div>
              {projects.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    onCreateProject();
                    onCloseMobile();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] text-[#8E8E8E] hover:bg-black/6 hover:text-[#0D0D0D] dark:hover:bg-[#212121] dark:hover:text-white"
                >
                  <Folder className="h-3.5 w-3.5 shrink-0" />
                  <span>Nouveau dossier…</span>
                </button>
              ) : (
                <>
                  {activeProjectId && onSelectProject && (
                    <button
                      type="button"
                      onClick={() => onSelectProject(null)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1 text-[11.5px] text-[var(--tdbg-accent-link)] hover:bg-black/4 dark:hover:bg-white/6"
                    >
                      <span>← Tous les chats</span>
                    </button>
                  )}
                  {projects.map((proj) => {
                    const isSelected = activeProjectId === proj.id;
                    const count = conversations.filter((c) => c.projectId === proj.id).length;
                    return (
                      <div key={proj.id} className="group/proj flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectProject?.(isSelected ? null : proj.id);
                            onCloseMobile();
                          }}
                          className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
                            isSelected
                              ? 'bg-black/6 font-medium text-[#0D0D0D] dark:bg-[#212121] dark:text-white'
                              : 'text-[#0D0D0D] hover:bg-black/6 dark:text-[#ECECEC] dark:hover:bg-[#212121]'
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: proj.color }}
                          />
                          <span className="truncate">{proj.name}</span>
                          {count > 0 && (
                            <span className="ml-auto text-[10.5px] tabular-nums text-[#8E8E8E]">
                              {count}
                            </span>
                          )}
                        </button>
                        {onEditProject && (
                          <button
                            type="button"
                            onClick={() => {
                              onEditProject(proj);
                              onCloseMobile();
                            }}
                            title="Modifier le dossier"
                            aria-label={`Modifier ${proj.name}`}
                            className="rounded-md p-1 text-[#8E8E8E] opacity-70 hover:bg-black/6 hover:opacity-100 dark:hover:bg-white/10 lg:opacity-0 lg:group-hover/proj:opacity-100"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          )}

          {/* Pinned & Date-Grouped Chats */}
          <div>
            {pinnedList.length === 0 && grouped.length === 0 ? (
              <p className="px-2.5 py-2 text-xs text-[#8E8E8E]">
                {activeProjectId ? 'Aucun chat dans ce dossier.' : t.noChats}
              </p>
            ) : (
              <>
                {pinnedList.length > 0 && (
                  <div className="mb-3">
                    <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[12px] font-semibold text-[#8E8E8E]">
                      <Pin className="h-3 w-3 text-[#8E8E8E]" />
                      {t.pinned}
                    </p>
                    <ul className="space-y-0.5">
                      {pinnedList.map(renderConversationRow)}
                    </ul>
                  </div>
                )}
                {grouped.map((group) => (
                  <div key={group.key} className="mb-3">
                    <p className="px-2.5 pb-1 pt-2 text-[12px] font-semibold text-[#8E8E8E]">
                      {group.label}
                    </p>
                    <ul className="space-y-0.5">
                      {group.list.map(renderConversationRow)}
                    </ul>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>

        {/* Bottom User Section (exact ChatGPT logged-out CTA or signed-in Google account) */}
        <div className="relative shrink-0 p-2.5">
          {!googleUser || googleUser.isAnonymous ? (
            <div className="rounded-2xl border border-black/10 bg-white p-3.5 dark:border-white/10 dark:bg-[#212121]">
              <p className="text-[13px] font-medium text-[#0D0D0D] dark:text-[#ECECEC]">
                {t.saveProfileTitle}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[#8E8E8E]">
                {t.saveProfileDesc}
              </p>
              <div className="mt-3 flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onOpenAuth('signup');
                    onCloseMobile();
                  }}
                  className="w-full rounded-full bg-[var(--tdbg-accent)] py-2 text-xs font-medium text-[var(--tdbg-accent-fg)] transition-opacity hover:opacity-90"
                >
                  {t.signUp}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenAuth('login');
                    onCloseMobile();
                  }}
                  className="w-full rounded-full border border-black/15 py-2 text-xs font-medium text-[#0D0D0D] transition-colors hover:bg-black/5 dark:border-white/20 dark:text-[#ECECEC] dark:hover:bg-white/10"
                >
                  {t.signIn}
                </button>
              </div>
              <div className="mt-2.5 flex items-center justify-between border-t border-black/8 pt-2 dark:border-white/8">
                <button
                  type="button"
                  onClick={() => {
                    onOpenSettings();
                    onCloseMobile();
                  }}
                  className="inline-flex items-center gap-1.5 text-[11.5px] text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#9B9B9B] dark:hover:text-white"
                >
                  <Settings className="h-3.5 w-3.5" />
                  {t.settings}
                </button>
                <button
                  type="button"
                  onClick={onToggleTheme}
                  title={`Thème : ${(profile.themeMode || 'system') === 'system' ? 'Système' : profile.themeMode === 'light' ? 'Clair' : 'Sombre'}`}
                  aria-label={`${t.changeTheme} (${(profile.themeMode || 'system') === 'system' ? 'Système' : profile.themeMode === 'light' ? 'Clair' : 'Sombre'})`}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-[#5D5D5D] hover:bg-black/5 dark:text-[#9B9B9B] dark:hover:bg-white/10"
                >
                  {(profile.themeMode || 'system') === 'system' ? (
                    <Monitor className="h-3.5 w-3.5" />
                  ) : profile.themeMode === 'light' ? (
                    <Sun className="h-3.5 w-3.5" />
                  ) : (
                    <Moon className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {(profile.themeMode || 'system') === 'system'
                      ? 'Système'
                      : profile.themeMode === 'light'
                      ? 'Clair'
                      : 'Sombre'}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {profileMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setProfileMenuOpen(false)}
                  />
                  <div className="absolute bottom-full left-2 right-2 z-50 mb-1.5 rounded-2xl border border-black/10 bg-white p-1.5 shadow-2xl dark:border-white/10 dark:bg-[#2F2F2F]">
                    <div className="mb-1 truncate border-b border-black/8 px-3 py-2 text-xs text-[#8E8E8E] dark:border-white/8">
                      {googleUser.email}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onOpenPricing();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] text-[#0D0D0D] hover:bg-black/5 dark:text-[#ECECEC] dark:hover:bg-white/10"
                    >
                      <Sparkles className="h-4 w-4 text-[#8E8E8E]" />
                      {t.upgradePlus}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onOpenSettings();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] text-[#0D0D0D] hover:bg-black/5 dark:text-[#ECECEC] dark:hover:bg-white/10"
                    >
                      <Settings className="h-4 w-4 text-[#8E8E8E]" />
                      {t.settings}
                    </button>

                    <div className="my-1 px-2 py-1">
                      <div
                        className="grid grid-cols-3 gap-1 rounded-xl bg-black/5 p-1 dark:bg-white/8"
                        role="group"
                        aria-label={t.changeTheme}
                      >
                        {(
                          [
                            { id: 'system', label: t.s.themeSystem, Icon: Monitor },
                            { id: 'light', label: t.s.themeLight, Icon: Sun },
                            { id: 'dark', label: t.s.themeDark, Icon: Moon },
                          ] as const
                        ).map(({ id, label, Icon }) => {
                          const active = (profile.themeMode || 'system') === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => {
                                if (onSetThemeMode) onSetThemeMode(id);
                                else onToggleTheme();
                                setProfileMenuOpen(false);
                              }}
                              aria-pressed={active}
                              className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11.5px] font-medium transition-colors ${
                                active
                                  ? 'bg-white text-[#0D0D0D] shadow-sm dark:bg-[#212121] dark:text-[#ECECEC]'
                                  : 'text-[#5D5D5D] hover:text-[#0D0D0D] dark:text-[#B4B4B4] dark:hover:text-white'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="my-1 border-t border-black/8 dark:border-white/8" />

                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        onSignOut();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] text-red-600 hover:bg-red-500/10 dark:text-red-400"
                    >
                      <LogOut className="h-4 w-4" />
                      Se déconnecter
                    </button>
                  </div>
                </>
              )}

              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                className="flex w-full items-center gap-2.5 rounded-xl p-2 text-left transition-colors hover:bg-black/6 dark:hover:bg-[#212121]"
              >
                {googleUser.photoURL ? (
                  <img
                    src={googleUser.photoURL}
                    alt={googleUser.displayName}
                    referrerPolicy="no-referrer"
                    className="h-8 w-8 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#303030] text-xs font-semibold text-[#ECECEC] dark:bg-[#3A3A3A]">
                    {googleUser.displayName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-medium text-[#0D0D0D] dark:text-[#ECECEC]">
                    {googleUser.displayName}
                  </p>
                  <p className="truncate text-[11px] text-[#8E8E8E]">
                    {profile.plan === 'free'
                      ? 'Gratuit'
                      : profile.plan.charAt(0).toUpperCase() + profile.plan.slice(1)}
                  </p>
                </div>
              </button>
            </>
          )}
        </div>
      </aside>
    </>
  );
});

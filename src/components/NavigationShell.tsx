import React from 'react';
import {BarChart3, CandlestickChart, SlidersHorizontal, Wallet} from 'lucide-react';

export type NavTab = 'chart' | 'demo' | 'audit' | 'settings';

export const NAV_ITEMS: Array<{
  id: NavTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{className?: string}>;
}> = [
  {id: 'chart', label: 'Chart', shortLabel: 'Chart', icon: CandlestickChart},
  {id: 'demo', label: 'Demo ₹', shortLabel: 'Demo ₹', icon: Wallet},
  {id: 'audit', label: 'Audit', shortLabel: 'Audit', icon: BarChart3},
  {id: 'settings', label: 'Settings', shortLabel: 'Settings', icon: SlidersHorizontal},
];

interface NavigationShellProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  collapsed: boolean;
  children: React.ReactNode;
}

export const NavigationShell: React.FC<NavigationShellProps> = ({
  activeTab,
  onSelectTab,
  collapsed,
  children,
}) => {
  return (
    <div className="flex flex-1 min-h-[calc(100vh-3.5rem)] obsidian-canvas">
      {/* Desktop Collapsible Obsidian Glass Sidebar */}
      <aside
        aria-label="Primary desktop navigation"
        className={`hidden md:flex flex-col shrink-0 sticky top-14 h-[calc(100vh-3.5rem)] border-r border-indigo-300/12 bg-[#070815]/92 backdrop-blur-xl transition-[width] duration-200 ${
          collapsed ? 'w-[68px]' : 'w-56'
        }`}
      >
        <nav className="flex-1 p-3 space-y-1.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={active ? 'page' : undefined}
                title={collapsed ? item.label : undefined}
                className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-150 whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-gradient-to-r from-amber-500/20 via-amber-400/10 to-indigo-500/10 text-amber-300 border border-amber-400/35 shadow-[0_0_20px_rgba(245,158,11,0.12)]'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] border border-transparent'
                } ${collapsed ? 'justify-center px-0' : ''}`}
              >
                <Icon className={`w-[18px] h-[18px] shrink-0 ${active ? 'text-amber-300' : ''}`} />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="p-4 border-t border-indigo-300/10 text-xs text-slate-500 space-y-1">
            <div className="font-display font-semibold text-slate-300">Trade Smarter</div>
            <div className="text-[11px] text-slate-500">Closed-Bar XAU/USD Desk</div>
          </div>
        )}
      </aside>

      {/* Main Content Area (extra bottom padding on mobile for curved dock) */}
      <main className="flex-1 min-w-0 pb-24 md:pb-8">{children}</main>

      {/* Mobile Sculpted Obsidian Glass Bottom Dock (4 tabs, height 62px) */}
      <nav
        aria-label="Mobile bottom navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 rounded-t-[24px] bg-[#0B0D1E]/94 backdrop-blur-xl border-t border-indigo-300/20 shadow-[0_-12px_36px_rgba(0,0,0,0.72)] grid grid-cols-4 h-[62px] pb-safe px-2"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-1 min-h-[44px] rounded-xl transition-colors cursor-pointer ${
                active ? 'text-amber-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 w-8 h-0.5 rounded-full bg-gradient-to-r from-transparent via-amber-400 to-transparent"
                />
              )}
              <Icon className={`w-5 h-5 ${active ? 'drop-shadow-[0_0_8px_rgba(251,191,36,0.55)]' : ''}`} />
              <span className="text-[10px] font-semibold tracking-tight leading-none whitespace-nowrap">
                {item.shortLabel}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};

"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import {
  CalendarCheck2,
  Code2,
  GraduationCap,
  Mic,
  TrendingUp,
  FolderGit2,
  Briefcase,
  FileText,
  Wand2,
  ChevronDown,
  ChevronRight,
} from "lucide-react";

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  isActivePath: (pathname: string) => boolean;
}

const primaryNavItems: NavItem[] = [
  {
    title: "Today",
    href: "/dashboard",
    icon: CalendarCheck2,
    isActivePath: (p) => p === "/dashboard" || p.startsWith("/dashboard/"),
  },
  {
    title: "Learn",
    href: "/learning",
    icon: GraduationCap,
    isActivePath: (p) =>
      p === "/learning" ||
      p.startsWith("/learning/") ||
      p === "/interview-questions" ||
      p.startsWith("/interview-questions/"),
  },
  {
    title: "Code",
    href: "/dsa",
    icon: Code2,
    isActivePath: (p) => p === "/dsa" || p.startsWith("/dsa/"),
  },
  {
    title: "Speak",
    href: "/interview",
    icon: Mic,
    isActivePath: (p) => p === "/interview" || p.startsWith("/interview/"),
  },
  {
    title: "Progress",
    href: "/planner",
    icon: TrendingUp,
    isActivePath: (p) => p === "/planner" || p.startsWith("/planner/"),
  },
];

const careerToolItems: NavItem[] = [
  {
    title: "Applications",
    href: "/applications",
    icon: Briefcase,
    isActivePath: (p) => p === "/applications" || p.startsWith("/applications/"),
  },
  {
    title: "Projects",
    href: "/projects",
    icon: FolderGit2,
    isActivePath: (p) => p === "/projects" || p.startsWith("/projects/"),
  },
  {
    title: "Resume Manager",
    href: "/resume",
    icon: FileText,
    isActivePath: (p) =>
      p === "/resume" || (p.startsWith("/resume/") && !p.startsWith("/resume/optimizer")),
  },
  {
    title: "ATS Optimizer",
    href: "/resume/optimizer",
    icon: Wand2,
    isActivePath: (p) =>
      p === "/resume/optimizer" || p.startsWith("/resume/optimizer/"),
  },
];

function isCareerToolsRoute(pathname: string): boolean {
  return careerToolItems.some((item) => item.isActivePath(pathname));
}

export function Sidebar({
  className,
  onNavigate,
}: {
  className?: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname() || "";
  const inCareerTools = isCareerToolsRoute(pathname);
  const [toolsExpanded, setToolsExpanded] = React.useState<boolean>(inCareerTools);

  React.useEffect(() => {
    if (inCareerTools) {
      setToolsExpanded(true);
    }
  }, [inCareerTools]);

  return (
    <aside
      className={cn(
        "flex flex-col w-60 border-r border-neutral-800 bg-neutral-950 text-neutral-200 select-none",
        className
      )}
    >
      <div className="flex h-16 items-center px-5 border-b border-neutral-800/80 gap-2.5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-neutral-900 text-neutral-100 border border-neutral-700 font-bold text-sm">
          C
        </div>
        <div className="min-w-0">
          <span className="font-bold text-base tracking-tight text-neutral-100 block leading-none">
            CareerOS
          </span>
          <span className="text-[11px] text-neutral-500 font-medium block mt-1">
            Java Backend Prep
          </span>
        </div>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 p-3 space-y-5 overflow-y-auto">
        <div className="space-y-1">
          {primaryNavItems.map((item) => {
            const isActive = item.isActivePath(pathname);
            const Icon = item.icon;

            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                onClick={onNavigate}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  isActive
                    ? "bg-neutral-800 text-neutral-100"
                    : "text-neutral-400 hover:bg-neutral-900 hover:text-neutral-200"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    isActive ? "text-neutral-100" : "text-neutral-500"
                  )}
                />
                <span>{item.title}</span>
              </Link>
            );
          })}
        </div>

        <div className="pt-3 border-t border-neutral-800/80">
          <button
            type="button"
            onClick={() => setToolsExpanded((prev) => !prev)}
            aria-expanded={toolsExpanded}
            className="w-full flex items-center justify-between rounded-lg px-3 py-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-300 hover:bg-neutral-900/60 transition-colors cursor-pointer"
          >
            <span>Career Tools</span>
            {toolsExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>

          {toolsExpanded && (
            <div className="mt-1 space-y-0.5 pl-1">
              {careerToolItems.map((item) => {
                const isActive = item.isActivePath(pathname);
                const Icon = item.icon;

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    onClick={onNavigate}
                    aria-current={isActive ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                      isActive
                        ? "bg-neutral-900 text-neutral-100 border border-neutral-800"
                        : "text-neutral-400 hover:bg-neutral-900/60 hover:text-neutral-200"
                    )}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 text-neutral-500" />
                    <span>{item.title}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </nav>

      <div className="p-3.5 border-t border-neutral-800/80">
        <div className="rounded-lg bg-neutral-900/50 border border-neutral-800/80 px-3 py-2.5 text-[11px] text-neutral-500">
          <span className="font-medium text-neutral-300 block">Workspace Ready</span>
          <span className="leading-relaxed block mt-0.5">
            Learn, Code, Speak &amp; track weak topics daily.
          </span>
        </div>
      </div>
    </aside>
  );
}

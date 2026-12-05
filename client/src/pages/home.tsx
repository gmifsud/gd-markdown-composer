import { useState } from "react";
import { Menu } from "lucide-react";
import { Sidebar } from "@/components/layout/sidebar";
import { ActiveEditor, EmptyState, PaneLayout } from "@/components/layout/pane-layout";
import { AppToolbar } from "@/components/layout/app-toolbar";
import { AboutDialog } from "@/components/layout/about-dialog";
import { ActivityBar, WorkbenchSidebar } from "@/components/layout/workbench-sidebar";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { APP_VERSION } from "@/lib/version";
import { parseUri, useWorkspace } from "@/lib/workspace";

export default function Home() {
  const { activeUri } = useWorkspace();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [mobileAboutOpen, setMobileAboutOpen] = useState(false);
  const isMobile = useIsMobile();
  const activeRef = activeUri ? parseUri(activeUri) : null;

  // Only one layout is mounted. The desktop shows every pane; mobile shows
  // only the focused pane's document, without a tab strip.
  if (!isMobile) {
    return (
      <div className="flex flex-col h-screen w-full overflow-hidden bg-[#eef0f2]">
        <AppToolbar />
        <div className="flex flex-1 min-h-0">
          <ActivityBar />
          <WorkbenchSidebar />
          <main className="flex-1 flex flex-col min-w-0 h-full">
            <PaneLayout />
          </main>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-screen w-full overflow-hidden bg-[#eef0f2]">
      <div className="flex items-center h-14 border-b border-gray-200 px-4 bg-[#f8f9fa] shrink-0 gap-3">
        <Sheet open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="-ml-2 text-gray-600">
              <Menu className="w-5 h-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="p-0 w-72 border-r-0">
            <Sidebar
              activeId={activeRef?.kind === "db" ? activeRef.id : null}
              onNavigate={() => setIsMobileMenuOpen(false)}
            />
          </SheetContent>
        </Sheet>
        {activeUri ? (
          <span className="font-semibold text-sm tracking-tight text-gray-800">
            Editor
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setMobileAboutOpen(true)}
            className="flex flex-col items-start text-left rounded px-1.5 py-0.5 hover:bg-gray-200/70 transition-colors"
            title="About GD Markdown Composer"
            data-testid="mobile-button-about"
          >
            <span className="font-semibold text-sm tracking-tight text-gray-800 leading-tight">
              GD Markdown Composer
            </span>
            <span className="text-[10px] font-mono text-gray-400 leading-tight" data-testid="mobile-text-app-version">
              v{APP_VERSION}
            </span>
          </button>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
        {activeUri ? <ActiveEditor key={activeUri} uri={activeUri} /> : <EmptyState />}
      </div>
      <AboutDialog open={mobileAboutOpen} onOpenChange={setMobileAboutOpen} />
    </div>
  );
}

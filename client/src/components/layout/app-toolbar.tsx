import { useState } from "react";
import { ChevronDown, Code2, FileJson, FilePlus, FileText, FolderOpen, Info, PanelLeft, Save } from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AboutDialog, AppLogo } from "@/components/layout/about-dialog";
import { useFolderDialogs } from "@/components/layout/folder-dialogs";
import { useCreateDocument } from "@/hooks/use-documents";
import { useFsStatus, baseName } from "@/lib/fs-api";
import { flushAllPendingSaves } from "@/lib/pending-saves";
import { useRegisterCommands } from "@/lib/commands";
import { APP_VERSION } from "@/lib/version";
import { dbUri, folderColour, useWorkspace, useWorkspaceActions } from "@/lib/workspace";

const NEW_TYPES = [
  { type: "md", label: "Markdown", ext: ".md", commandId: "file.newMarkdown", icon: <FileText className="w-3.5 h-3.5 text-gray-500" /> },
  { type: "json", label: "JSON", ext: ".json", commandId: "file.newJson", icon: <FileJson className="w-3.5 h-3.5 text-blue-500" /> },
  { type: "yaml", label: "YAML", ext: ".yaml", commandId: "file.newYaml", icon: <Code2 className="w-3.5 h-3.5 text-purple-500" /> },
] as const;

const toolbarButton =
  "flex items-center gap-1.5 h-7 px-2 rounded text-[12px] text-gray-700 hover:bg-gray-200/70 disabled:opacity-40 disabled:pointer-events-none";

/** App toolbar across the top of the desktop layout. */
export function AppToolbar() {
  const [aboutOpen, setAboutOpen] = useState(false);
  const { state } = useWorkspace();
  const { open, setSidebar } = useWorkspaceActions();
  const { openFolder, newFileIn } = useFolderDialogs();
  const { data: fsStatus } = useFsStatus();
  const createMutation = useCreateDocument();

  const createDocument = (fileType: "md" | "json" | "yaml") =>
    createMutation.mutate({ fileType }, { onSuccess: (d) => open(dbUri(d.id)) });

  const fsEnabled = !!fsStatus?.enabled;
  const sidebarVisible = state.sidebar.visible;
  useRegisterCommands([
    ...NEW_TYPES.map(t => ({
      id: t.commandId, title: `New ${t.label} Document`, category: "File",
      run: () => createDocument(t.type),
    })),
    { id: "file.openFolder", title: "Open Folder…", category: "File", when: () => fsEnabled, run: openFolder },
    { id: "file.saveAll", title: "Save All", category: "File", run: () => void flushAllPendingSaves({ skipPaused: true }) },
    { id: "view.toggleSidebar", title: "Toggle Sidebar", category: "View", run: () => setSidebar({ visible: !sidebarVisible }) },
    { id: "help.about", title: "About GD Markdown Composer", category: "Help", run: () => setAboutOpen(true) },
    // createDocument and openFolder only use stable mutation/dialog functions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [sidebarVisible, fsEnabled]);

  return (
    <div className="h-9 shrink-0 flex items-center gap-1 px-2 bg-[#f3f3f3] border-b border-gray-200" role="toolbar" aria-label="Main toolbar">
      <button
        type="button"
        onClick={() => setAboutOpen(true)}
        className="flex items-center gap-1.5 px-1.5 py-0.5 mr-1 rounded text-[#1d4ed8] hover:bg-gray-200/70 transition-colors"
        title="About GD Markdown Composer"
        data-testid="button-about"
      >
        <AppLogo />
        <div className="flex flex-col items-start text-left">
          <span className="text-[11px] font-semibold text-gray-700 leading-tight hidden lg:inline">GD Markdown Composer</span>
          <span className="text-[9px] font-mono text-gray-400 leading-tight" data-testid="text-app-version">v{APP_VERSION}</span>
        </div>
      </button>
      <button
        className={toolbarButton}
        onClick={() => setSidebar({ visible: !state.sidebar.visible })}
        title={state.sidebar.visible ? "Hide sidebar" : "Show sidebar"}
        data-testid="button-toggle-sidebar"
      >
        <PanelLeft className="w-4 h-4" />
      </button>

      <div className="w-px h-4 bg-gray-300 mx-1" />

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className={toolbarButton} disabled={createMutation.isPending} data-testid="button-new-file">
            <FilePlus className="w-4 h-4" /> New <ChevronDown className="w-3 h-3 opacity-60" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel className="text-[11px] text-gray-500 font-medium">New document</DropdownMenuLabel>
          {NEW_TYPES.map(t => (
            <DropdownMenuItem key={t.type} onSelect={() => createDocument(t.type)} data-testid={`menu-new-${t.type}`}>
              {t.icon}
              <span className="ml-2 flex-1">{t.label}</span>
              <span className="text-[11px] text-gray-400 font-mono">{t.ext}</span>
            </DropdownMenuItem>
          ))}
          {fsStatus?.enabled && state.folders.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <FolderOpen className="w-3.5 h-3.5 mr-2 text-yellow-500" /> New file in folder
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-56">
                  {state.folders.map((folder, index) => (
                    <DropdownMenuItem key={folder} onSelect={() => newFileIn(folder)} title={folder}>
                      <span className="w-2 h-2 rounded-full shrink-0 mr-2" style={{ background: folderColour(index) }} />
                      <span className="truncate">{baseName(folder)}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {fsStatus?.enabled && (
        <button className={toolbarButton} onClick={openFolder} data-testid="toolbar-open-folder">
          <FolderOpen className="w-4 h-4" /> Open Folder
        </button>
      )}

      <button className={toolbarButton} onClick={() => void flushAllPendingSaves({ skipPaused: true })} title="Save all open documents" data-testid="toolbar-save">
        <Save className="w-4 h-4" /> Save All
      </button>

      <button
        type="button"
        className={`${toolbarButton} ml-auto`}
        onClick={() => setAboutOpen(true)}
        title="About GD Markdown Composer"
        aria-label="About GD Markdown Composer"
        data-testid="toolbar-about"
      >
        <Info className="w-4 h-4" />
      </button>

      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </div>
  );
}

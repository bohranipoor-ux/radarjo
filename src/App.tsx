import { useEffect, useState } from "react";
import { HeroSection } from "./components/HeroSection";
import { CapabilitiesSection } from "./components/CapabilitiesSection";
import { BotDrawer } from "./components/BotDrawer";
import { AgentTab } from "./types";

export default function App() {
  const [isBotOpen, setIsBotOpen] = useState(false);
  const [botCommand, setBotCommand] = useState<string | undefined>(undefined);
  const [botTab, setBotTab] = useState<AgentTab>("ads");
  const [autoRunToken, setAutoRunToken] = useState(0);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isBotOpen) {
        setIsBotOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isBotOpen]);

  function handleOpenBot(initialCommand?: string) {
    if (initialCommand) {
      setBotCommand(initialCommand);
      setBotTab("ads");
      setAutoRunToken((n) => n + 1);
    } else {
      setBotCommand(undefined);
    }
    setIsBotOpen(true);
  }

  function handleRunQuickDemo() {
    setBotCommand(
      "برو آگهی‌های مربوط به روغن زیتون رو تو دیوار سرچ کن و شماره‌هاشونو بهم بده"
    );
    setBotTab("phones");
    setAutoRunToken((n) => n + 1);
    setIsBotOpen(true);
  }

  function handleSelectCapability(command: string, tab: AgentTab) {
    setBotCommand(command);
    setBotTab(tab);
    setAutoRunToken((n) => n + 1);
    setIsBotOpen(true);
  }

  return (
    <div className="min-h-screen bg-[#0B130C] text-[#F5F8F2]" dir="rtl">
      <main>
        <HeroSection
          onOpenBot={handleOpenBot}
          onRunQuickDemo={handleRunQuickDemo}
        />

        <CapabilitiesSection
          onSelectCapability={handleSelectCapability}
          onOpenBot={() => handleOpenBot()}
        />
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-white/10 bg-[#080E09] py-6 pb-20 sm:pb-6">
        <div className="mx-auto flex max-w-[1440px] flex-col items-center justify-between gap-4 px-6 sm:flex-row sm:pl-44 lg:px-12 lg:pl-48">
          <div className="flex items-center gap-2.5 text-sm font-medium text-[#F5F8F2]">
            <span className="text-[#9AE056]">رادارجو</span>
            <span aria-hidden="true" className="text-white/20">·</span>
            <span className="text-xs font-light text-[#8FA18B]">
              دستیار هوشمند جستجو، استخراج شماره و چت دیوار
            </span>
          </div>

          <div className="flex items-center gap-6 text-xs text-[#8FA18B]">
            <a href="#top" className="hover:text-[#9AE056] transition-colors">
              بالای صفحه
            </a>
            <a href="#capabilities" className="hover:text-[#9AE056] transition-colors">
              قابلیت‌ها
            </a>
            <button
              type="button"
              onClick={() => handleOpenBot()}
              className="hover:text-[#9AE056] transition-colors cursor-pointer"
            >
              احضار ربات
            </button>
          </div>
        </div>
      </footer>

      {/* Sleek Interactive Bot Overlay */}
      <BotDrawer
        isOpen={isBotOpen}
        onClose={() => setIsBotOpen(false)}
        initialCommand={botCommand}
        initialTab={botTab}
        autoRunToken={autoRunToken}
      />
    </div>
  );
}

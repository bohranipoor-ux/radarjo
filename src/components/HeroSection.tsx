import { useState } from "react";
import { ArrowLeft, Play, Search } from "lucide-react";
import { HERO_IMAGE, HERO_SUGGESTIONS } from "../data/presets";
import { Navbar } from "./Navbar";

interface HeroSectionProps {
  onOpenBot: (initialCommand?: string) => void;
  onRunQuickDemo: () => void;
}

export function HeroSection({ onOpenBot, onRunQuickDemo }: HeroSectionProps) {
  const [heroQuery, setHeroQuery] = useState("");
  const [imgError, setImgError] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = heroQuery.trim();
    if (cleaned) {
      onOpenBot(cleaned);
    } else {
      onOpenBot("۱۰ تا آگهی روغن زیتون پیدا کن");
    }
  };

  return (
    <section
      id="top"
      className="relative w-full overflow-hidden border-b border-white/10 bg-[#0B130C]"
    >
      {/* Subtle Atmospheric Backdrop Cropped to Compact Linear Height */}
      <div className="pointer-events-none absolute inset-0 z-0">
        {!imgError ? (
          <img
            src={HERO_IMAGE}
            alt="رادارجو — جستجوی هوشمند دیوار"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover object-center opacity-20"
          />
        ) : null}
        <div className="absolute inset-0 bg-gradient-to-b from-[#0B130C]/85 via-[#0B130C]/75 to-[#0B130C]" />
      </div>

      {/* Top Navigation */}
      <Navbar />

      {/* Centered Compact Low-Height Linear Banner */}
      <div className="relative z-20 mx-auto max-w-3xl px-4 pt-3 pb-7 sm:px-6 sm:pt-4 sm:pb-8 text-center">
        <div className="flex flex-col items-center gap-4">
          <h1
            data-text="رادار دیوار"
            className="glitch-title text-2xl sm:text-4xl font-black tracking-tight text-[#F5F8F2]"
          >
            رادار دیوار
          </h1>

          {/* Centered Search Command Bar */}
          <form
            onSubmit={handleSubmit}
            className="ai-studio-border w-full max-w-2xl mx-auto rounded-2xl sm:rounded-full p-[1px]"
          >
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 rounded-[15px] sm:rounded-full bg-[#0E1810] p-1">
              <div className="flex flex-1 items-center gap-2 px-3 py-1.5">
                <Search className="h-4 w-4 text-[#9AE056] shrink-0" />
                <input
                  type="text"
                  value={heroQuery}
                  onChange={(e) => setHeroQuery(e.target.value)}
                  placeholder="دستور دهید... (مثلاً: ۱۰ تا آگهی ارده سنتی پیدا کن)"
                  aria-label="دستور جستجو در دیوار"
                  className="w-full bg-transparent text-xs sm:text-[13px] font-light text-[#F5F8F2] placeholder-[#8FA18B] focus:outline-none text-right"
                />
              </div>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 rounded-xl sm:rounded-full bg-[#9AE056] px-5 py-2 text-xs font-medium text-[#0A140B] transition-colors hover:bg-[#ADEB6F] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>ارسال به ربات</span>
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>
          </form>

          {/* Centered Quick Suggestions */}
          <div className="flex flex-wrap items-center justify-center gap-2 text-[11px]">
            {HERO_SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => onOpenBot(suggestion)}
                className="rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1 font-light text-[#8FA18B] transition-colors hover:border-[#9AE056]/45 hover:text-[#9AE056] cursor-pointer"
              >
                {suggestion}
              </button>
            ))}

            <button
              type="button"
              onClick={onRunQuickDemo}
              className="inline-flex items-center gap-1.5 px-2 py-1 font-normal text-[#9AE056] hover:underline whitespace-nowrap cursor-pointer"
            >
              <Play className="h-3 w-3 fill-current" />
              <span>اجرای زنده روغن زیتون</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

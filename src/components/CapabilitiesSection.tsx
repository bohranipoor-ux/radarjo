import { useState } from "react";
import { ArrowLeft, Bot, Globe, ShieldCheck } from "lucide-react";
import {
  CAPABILITY_CARDS,
  CENTER_HUB_IMAGE,
  CapabilityCardItem,
} from "../data/presets";
import { AgentTab } from "../types";

interface CapabilitiesSectionProps {
  onSelectCapability: (command: string, tab: AgentTab) => void;
  onOpenBot: () => void;
}

function CapabilityCard({
  item,
  onClick,
}: {
  item: CapabilityCardItem;
  onClick: () => void;
}) {
  const [imgError, setImgError] = useState(false);

  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative flex h-[240px] sm:h-[285px] lg:h-[310px] w-full flex-col justify-between overflow-hidden rounded-2xl border border-white/10 bg-[#131F15] text-right transition-all duration-200 hover:-translate-y-1 hover:border-[#9AE056]/60 hover:shadow-[0_18px_42px_rgba(0,0,0,0.45)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9AE056]"
    >
      {/* Card Image */}
      <div className="absolute inset-0 z-0">
        {!imgError ? (
          <img
            src={item.image}
            alt={item.title}
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : (
          <div className="h-full w-full bg-[radial-gradient(circle_at_center,#223A23_0%,#0E170F_100%)]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B130C] via-[#0B130C]/55 to-[#0B130C]/45" />
      </div>

      {/* Top Unboxed Kicker */}
      <div className="relative z-10 p-4">
        <span className="text-xs font-normal text-[#C8D6C3] tracking-wide">
          {item.kicker}
        </span>
      </div>

      {/* Bottom Title + Circular Arrow Action */}
      <div className="relative z-10 flex items-end justify-between gap-3 p-4">
        <div className="space-y-1">
          <h3 className="text-sm sm:text-base font-medium leading-snug text-[#F5F8F2]">
            {item.title}
          </h3>
          <p className="text-xs font-light text-[#8FA18B] leading-relaxed">
            {item.subtitle}
          </p>
        </div>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 bg-[#0B130C]/70 text-[#F5F8F2] transition-all duration-200 group-hover:border-[#9AE056] group-hover:bg-[#9AE056] group-hover:text-[#0A140B]">
          <ArrowLeft className="h-4 w-4" />
        </span>
      </div>
    </button>
  );
}

export function CapabilitiesSection({
  onSelectCapability,
  onOpenBot,
}: CapabilitiesSectionProps) {
  const [hubError, setHubError] = useState(false);
  const rightCards = CAPABILITY_CARDS.slice(0, 2);
  const leftCards = CAPABILITY_CARDS.slice(2, 4);

  return (
    <section
      id="capabilities"
      className="relative overflow-hidden bg-[#0B130C] pt-8 pb-14 sm:pt-12 sm:pb-20"
    >
      {/* Ambient Emerald Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-40 left-1/2 -translate-x-1/2 h-[420px] w-[560px] rounded-full bg-[#9AE056]/10 blur-[120px]"
      />

      <div className="relative z-10 mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-12">
        {/* Centered Headline */}
        <div className="mx-auto max-w-2xl text-center space-y-3 sm:space-y-4">
          <h2
            data-text="جستجوی هوشمند دیوار"
            className="glitch-title text-2xl sm:text-4xl lg:text-[2.65rem] font-black leading-tight text-[#F5F8F2] [text-wrap:balance]"
          >
            جستجوی هوشمند دیوار
          </h2>
          <p className="mx-auto max-w-xl text-xs sm:text-sm font-light leading-relaxed text-[#8FA18B]">
            ربات هوشمند رادارجو آگهی‌های دیوار را پالایش می‌کند، شماره تماس فروشندگان را استخراج و پیام شما را در چت ارسال می‌کند.
          </p>
        </div>

        {/* Responsive 5-Column Showcase */}
        <div className="mt-10 sm:mt-12 grid grid-cols-1 items-center gap-4 sm:gap-5 sm:grid-cols-2 lg:grid-cols-5">
          <div id="search-studio">
            <CapabilityCard
              item={rightCards[0]}
              onClick={() =>
                onSelectCapability(
                  rightCards[0].presetCommand,
                  rightCards[0].targetTab
                )
              }
            />
          </div>
          <div id="phone-extraction">
            <CapabilityCard
              item={rightCards[1]}
              onClick={() =>
                onSelectCapability(
                  rightCards[1].presetCommand,
                  rightCards[1].targetTab
                )
              }
            />
          </div>

          {/* Center Glowing Bot Ring Trigger */}
          <div className="order-first lg:order-none sm:col-span-2 lg:col-span-1 flex flex-col items-center justify-center py-4 lg:py-0">
            <div className="relative flex items-center justify-center">
              <div className="absolute h-40 w-40 sm:h-44 sm:w-44 rounded-full border border-[#9AE056]/15" />
              <div className="absolute h-28 w-28 sm:h-32 sm:w-32 rounded-full border border-[#9AE056]/25" />

              <button
                type="button"
                onClick={onOpenBot}
                aria-label="باز کردن دستیار ربات هوشمند رادارجو"
                className="group relative flex h-24 w-24 flex-col items-center justify-center gap-1 rounded-full border-2 border-[#9AE056]/75 bg-[#131F15]/90 text-[#9AE056] shadow-[0_0_45px_rgba(154,224,86,0.25)] transition-all duration-200 hover:scale-105 hover:bg-[#9AE056] hover:text-[#0A140B] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Bot className="h-7 w-7 transition-transform duration-200 group-hover:-translate-y-0.5" />
                <span className="text-[11px] font-medium whitespace-nowrap">
                  احضار ربات
                </span>
              </button>
            </div>
            <p className="mt-4 text-xs font-normal text-[#8FA18B] text-center">
              کلیک کنید و دستور بدهید
            </p>
          </div>

          <div>
            <CapabilityCard
              item={leftCards[0]}
              onClick={() =>
                onSelectCapability(
                  leftCards[0].presetCommand,
                  leftCards[0].targetTab
                )
              }
            />
          </div>
          <div id="auto-chat">
            <CapabilityCard
              item={leftCards[1]}
              onClick={() =>
                onSelectCapability(
                  leftCards[1].presetCommand,
                  leftCards[1].targetTab
                )
              }
            />
          </div>
        </div>

        {/* Compact Linear Platform Capabilities Strip */}
        <div className="mt-8 sm:mt-10 flex flex-wrap lg:flex-nowrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#0E1810]/80 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-[#131F15]">
              {!hubError ? (
                <img
                  src={CENTER_HUB_IMAGE}
                  alt="هسته رادارجو"
                  referrerPolicy="no-referrer"
                  onError={() => setHubError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[#9AE056]">
                  <Globe className="h-4 w-4" />
                </div>
              )}
            </div>
            <div className="text-xs">
              <p className="font-medium text-[#F5F8F2]">پایش سراسری دیوار</p>
              <p className="font-light text-[#8FA18B]">همه شهرهای ایران</p>
            </div>
          </div>

          <span className="hidden lg:block h-7 w-px bg-white/10" aria-hidden="true" />

          <button
            type="button"
            onClick={() =>
              onSelectCapability("۱۰ تا آگهی گوشی آیفون تا ۳۰ میلیون پیدا کن", "ads")
            }
            className="flex items-center gap-2.5 text-right text-xs hover:text-[#9AE056] transition-colors cursor-pointer"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#131F15] text-[#9AE056]">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div>
              <p className="font-medium text-[#F5F8F2]">فیلتر هوشمند بودجه</p>
              <p className="font-light text-[#8FA18B]">جستجو بر اساس سقف قیمت</p>
            </div>
          </button>

          <span className="hidden lg:block h-7 w-px bg-white/10" aria-hidden="true" />

          <button
            type="button"
            onClick={onOpenBot}
            className="flex items-center gap-2.5 text-right text-xs hover:text-[#9AE056] transition-colors cursor-pointer"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#131F15] text-[#9AE056]">
              <Bot className="h-4 w-4" />
            </span>
            <div>
              <p className="font-medium text-[#F5F8F2]">رادار لحظه‌ای آگهی جدید</p>
              <p className="font-light text-[#8FA18B]">رصد خودکار آگهی‌های تازه</p>
            </div>
          </button>

          <span className="hidden lg:block h-7 w-px bg-white/10" aria-hidden="true" />

          <button
            type="button"
            onClick={onOpenBot}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#9AE056]/30 bg-[#9AE056]/10 px-3.5 py-2 text-xs font-medium text-[#9AE056] hover:bg-[#9AE056] hover:text-[#0A140B] transition-colors cursor-pointer"
          >
            <span>لیست آگهی‌های منتخب</span>
            <ArrowLeft className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
}

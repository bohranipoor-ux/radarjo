import { useState } from "react";
import { Menu, X } from "lucide-react";

export function Navbar() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <header className="relative z-30 mx-auto w-full max-w-[1440px] px-4 py-4 sm:px-6 lg:px-12 lg:py-5">
      <div className="flex items-center justify-between gap-4 lg:gap-8">
        {/* Zone 1: Single-line Brand Title + Mobile Menu Trigger */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? "بستن منو" : "باز کردن منو"}
            aria-expanded={mobileMenuOpen}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-[#131F15]/80 text-[#F5F8F2] md:hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9AE056]"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>

          <a
            href="#top"
            className="flex items-center gap-2.5 text-lg sm:text-xl font-semibold tracking-tight text-[#F5F8F2] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9AE056] rounded-md"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="text-[#9AE056] shrink-0"
            >
              <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.75" strokeOpacity="0.45" />
              <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="1.75" />
              <path d="M12 12L17.5 6.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <span>رادارجو</span>
          </a>
        </div>

        {/* Zone 2: 4 Single-line Navigation Links */}
        <nav
          aria-label="منوی اصلی"
          className="hidden md:flex items-center gap-7 text-sm font-normal text-[#C8D6C3]"
        >
          <a
            href="#capabilities"
            className="hover:text-[#9AE056] transition-colors whitespace-nowrap shrink-0"
          >
            قابلیت‌ها
          </a>
          <a
            href="#search-studio"
            className="hover:text-[#9AE056] transition-colors whitespace-nowrap shrink-0"
          >
            جستجوی دیوار
          </a>
          <a
            href="#phone-extraction"
            className="hover:text-[#9AE056] transition-colors whitespace-nowrap shrink-0"
          >
            استخراج شماره
          </a>
          <a
            href="#auto-chat"
            className="hover:text-[#9AE056] transition-colors whitespace-nowrap shrink-0"
          >
            چت خودکار
          </a>
        </nav>
      </div>

      {/* Responsive Mobile Navigation Panel */}
      {mobileMenuOpen && (
        <nav
          aria-label="منوی موبایل"
          className="mt-3 flex flex-col gap-1 rounded-2xl border border-white/10 bg-[#131F15]/95 p-3 backdrop-blur-xl md:hidden"
        >
          <a
            href="#capabilities"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#C8D6C3] hover:bg-white/10 hover:text-[#9AE056]"
          >
            قابلیت‌ها
          </a>
          <a
            href="#search-studio"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#C8D6C3] hover:bg-white/10 hover:text-[#9AE056]"
          >
            جستجوی دیوار
          </a>
          <a
            href="#phone-extraction"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#C8D6C3] hover:bg-white/10 hover:text-[#9AE056]"
          >
            استخراج شماره
          </a>
          <a
            href="#auto-chat"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#C8D6C3] hover:bg-white/10 hover:text-[#9AE056]"
          >
            چت خودکار
          </a>
        </nav>
      )}
    </header>
  );
}

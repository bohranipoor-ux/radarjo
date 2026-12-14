import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Search, Radar } from "lucide-react";
import { SEARCH_PHASES } from "../../lib/cinematic";

interface SearchLoaderProps {
  query: string;
  targetCount: number;
}

const PHASE_DURATION_MS = 1000;
const SKELETON_COUNT = 3;

function toFaDigits(value: number): string {
  return value.toLocaleString("fa-IR");
}

export function SearchLoader({ query, targetCount }: SearchLoaderProps) {
  const [elapsed, setElapsed] = useState(0);
  const startRef = useRef<number>(Date.now());

  useEffect(() => {
    startRef.current = Date.now();
    const id = window.setInterval(() => {
      setElapsed(Date.now() - startRef.current);
    }, 50);
    return () => window.clearInterval(id);
  }, []);

  const progress = Math.min(100, (elapsed / 5000) * 100);
  const phaseIndex = Math.min(
    SEARCH_PHASES.length - 1,
    Math.floor(elapsed / PHASE_DURATION_MS)
  );
  const scannedCount = Math.min(
    targetCount,
    Math.max(1, Math.ceil((progress / 100) * targetCount))
  );
  const secondsLabel = (Math.min(elapsed, 5000) / 1000).toFixed(1);

  return (
    <motion.div
      initial={{ opacity: 0, y: 14, filter: "blur(6px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      exit={{ opacity: 0, y: -10, filter: "blur(6px)", height: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="relative overflow-hidden rounded-2xl border border-[#9AE056]/30 bg-[#131F15] p-4 sm:p-5"
    >
      {/* traveling light sweep across the panel */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 search-sweep"
      />

      <div className="relative flex items-start gap-3.5">
        {/* Mini radar with rotating sweep */}
        <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
          <svg viewBox="0 0 48 48" className="absolute inset-0 h-full w-full">
            <circle cx="24" cy="24" r="21" fill="none" stroke="rgba(154,224,86,0.25)" strokeWidth="1" />
            <circle cx="24" cy="24" r="13" fill="none" stroke="rgba(154,224,86,0.18)" strokeWidth="1" />
            <circle cx="24" cy="24" r="5" fill="none" stroke="rgba(154,224,86,0.3)" strokeWidth="1" />
            <g className="radar-sweep-spin" style={{ transformOrigin: "24px 24px" }}>
              <path d="M24 24 L24 3 A21 21 0 0 1 41.5 14 Z" fill="url(#radarSweepGrad)" />
            </g>
            <defs>
              <linearGradient id="radarSweepGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#9AE056" stopOpacity="0.85" />
                <stop offset="100%" stopColor="#9AE056" stopOpacity="0" />
              </linearGradient>
            </defs>
          </svg>
          <Radar className="relative h-4 w-4 text-[#9AE056] radar-pulse" />
        </div>

        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#D9F2BA]">
              <Search className="h-3.5 w-3.5 text-[#9AE056]" />
              <span className="truncate">جستجوی «{query}» در دیوار</span>
            </div>
            <span className="shrink-0 text-[11px] font-light text-[#8FA18B] tabular-nums" dir="ltr">
              {secondsLabel}s / 5.0s
            </span>
          </div>

          {/* Progress bar with traveling glow head */}
          <div className="relative h-1.5 overflow-hidden rounded-full bg-white/10">
            <div
              className="absolute inset-y-0 right-0 rounded-full search-progress-fill"
              style={{ width: `${progress}%` }}
            />
            <span
              className="absolute top-1/2 h-2.5 w-2.5 -translate-y-1/2 translate-x-1/2 rounded-full bg-[#ADEB6F] search-progress-head"
              style={{ right: `${progress}%` }}
            />
          </div>

          {/* Cycling phase text */}
          <div className="flex h-5 items-center overflow-hidden">
            <AnimatePresence mode="wait">
              <motion.span
                key={phaseIndex}
                initial={{ y: 12, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: -12, opacity: 0 }}
                transition={{ duration: 0.22, ease: "easeOut" }}
                className="text-xs font-light text-[#9AE056]"
              >
                {phaseIndex === 2
                  ? `بررسی آگهی ${toFaDigits(scannedCount)} از ${toFaDigits(targetCount)}...`
                  : SEARCH_PHASES[phaseIndex]}
              </motion.span>
            </AnimatePresence>
          </div>

          {/* Skeleton ad cards appearing one by one */}
          <div className="space-y-1.5 pt-0.5">
            {Array.from({ length: SKELETON_COUNT }).map((_, i) => {
              const revealAt = (i + 1) * (5000 / (SKELETON_COUNT + 1));
              const revealed = elapsed >= revealAt;
              return (
                <motion.div
                  key={i}
                  initial={false}
                  animate={{
                    opacity: revealed ? 1 : 0.15,
                    x: revealed ? 0 : 14,
                    scale: revealed ? 1 : 0.97,
                  }}
                  transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                  className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2"
                >
                  <span className="h-3.5 w-3.5 shrink-0 rounded bg-white/10 skeleton-shimmer" />
                  <div className="flex-1 space-y-1.5">
                    <span
                      className="block h-2.5 rounded skeleton-shimmer"
                      style={{ width: `${58 + i * 12}%` }}
                    />
                    <span className="block h-2 w-1/3 rounded skeleton-shimmer" />
                  </div>
                  <span className="h-4 w-14 shrink-0 rounded skeleton-shimmer" />
                </motion.div>
              );
            })}
          </div>
        </div>
      </div>
    </motion.div>
  );
}

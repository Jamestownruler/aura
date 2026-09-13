import { useState } from "react";
import { ArrowRight, Check, Fingerprint, Moon, Sun } from "lucide-react";

type ClassId = "am" | "pm";

const classes = [
  {
    id: "am" as const,
    period: "AM CLASS",
    name: "10-Betelgeuse",
    time: "7:00 AM — 11:30 AM",
    icon: Sun,
    accent: "#2563EB",
    soft: "#E8F0FF",
    copy: "#1D4ED8",
  },
  {
    id: "pm" as const,
    period: "PM CLASS",
    name: "10-Gumamela",
    time: "12:40 PM — 5:10 PM",
    icon: Moon,
    accent: "#7C3AED",
    soft: "#F2EAFE",
    copy: "#6D28D9",
  },
];

export default function App() {
  const [selected, setSelected] = useState<ClassId | null>(null);
  const activeClass = classes.find((item) => item.id === selected);

  return (
    <main className="min-h-[100svh] bg-[#F8FAFC] text-[#0F172A]">
      <div className="mx-auto flex min-h-[100svh] w-full max-w-[430px] flex-col px-5 pb-[max(24px,env(safe-area-inset-bottom))] pt-[max(22px,env(safe-area-inset-top))]">
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="grid size-10 place-items-center rounded-[13px] bg-[#0F172A] text-white"><Fingerprint size={21} strokeWidth={1.85} /></div>
            <span className="text-[18px] font-bold tracking-[-0.045em]">AuRA</span>
          </div>
        </header>

        <section className="pt-16">
          <p className="text-[13px] font-semibold tracking-[0.08em] text-[#2563EB]">ATTENDANCE</p>
          <h1 className="mt-3 text-[38px] font-bold leading-[1.02] tracking-[-0.055em]">Choose your<br />class.</h1>
          <p className="mt-4 max-w-[270px] text-[16px] leading-6 text-[#64748B]">Select the session you’re checking in for.</p>
        </section>

        <section className="mt-11 space-y-3" aria-label="Class selection">
          {classes.map((item) => {
            const Icon = item.icon;
            const isSelected = selected === item.id;
            return (
              <button
                type="button"
                key={item.id}
                onClick={() => setSelected(item.id)}
                aria-pressed={isSelected}
                className={`w-full rounded-[22px] border p-5 text-left transition duration-200 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#2563EB]/20 active:scale-[0.985] ${isSelected ? "border-transparent shadow-[0_14px_28px_rgba(15,23,42,0.10)]" : "border-[#E2E8F0] bg-white shadow-[0_5px_12px_rgba(15,23,42,0.025)]"}`}
                style={isSelected ? { backgroundColor: item.soft, boxShadow: `inset 4px 0 0 ${item.accent}, 0 14px 28px rgba(15,23,42,0.08)` } : undefined}
              >
                <div className="flex items-start justify-between">
                  <span className="flex items-center gap-2 text-[11px] font-bold tracking-[0.12em]" style={{ color: item.copy }}>
                    <span className="grid size-8 place-items-center rounded-[10px]" style={{ backgroundColor: isSelected ? "rgba(255,255,255,0.72)" : item.soft }}><Icon size={17} strokeWidth={2} /></span>
                    {item.period}
                  </span>
                  {isSelected && <span className="grid size-6 place-items-center rounded-full text-white" style={{ backgroundColor: item.accent }}><Check size={15} strokeWidth={3} /></span>}
                </div>
                <div className="mt-7 flex items-end justify-between gap-4">
                  <div>
                    <h2 className="text-[25px] font-bold tracking-[-0.045em]">{item.name}</h2>
                    <p className="mt-1 text-[14px] text-[#64748B]">{item.time}</p>
                  </div>
                  <ArrowRight className="mb-1 shrink-0" size={21} style={{ color: item.accent }} />
                </div>
              </button>
            );
          })}
        </section>

        <div className="mt-auto pt-8">
          <div className="mb-4 min-h-5 text-center text-[13px] text-[#64748B]" aria-live="polite">
            {activeClass ? <><span className="font-semibold text-[#0F172A]">{activeClass.name}</span> selected</> : "Select a class to continue"}
          </div>
          <button
            type="button"
            disabled={!activeClass}
            className="flex h-14 w-full items-center justify-center gap-2 rounded-[18px] bg-[#0F172A] text-[16px] font-bold text-white transition enabled:hover:bg-[#1E293B] enabled:active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-25"
          >
            Continue <ArrowRight size={18} />
          </button>
        </div>
      </div>
    </main>
  );
}

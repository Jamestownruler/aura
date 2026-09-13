import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  Bell,
  Check,
  ChevronRight,
  CircleCheck,
  Fingerprint,
  HelpCircle,
  Home,
  MoreHorizontal,
  Plus,
  ScanFace,
  Settings,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
  X,
} from "lucide-react";

type Screen = "home" | "enroll" | "verify" | "settings";

const avatar = "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=200&h=200&fit=crop&auto=format";

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground shadow-[0_6px_14px_rgba(36,79,73,0.18)]">
        <Fingerprint size={21} strokeWidth={1.9} />
      </div>
      <span className="text-[15px] font-extrabold tracking-[-0.03em] text-foreground">kikodector</span>
    </div>
  );
}

function HomeScreen({ go }: { go: (screen: Screen) => void }) {
  return (
    <>
      <header className="flex items-center justify-between px-5 pb-5 pt-5">
        <Brand />
        <button aria-label="Notifications" className="relative grid size-11 place-items-center rounded-full border border-white/75 bg-white/55 text-foreground shadow-[0_7px_18px_rgba(72,89,154,0.10)] backdrop-blur-xl">
          <Bell size={18} strokeWidth={1.8} />
          <span className="absolute right-2 top-2 size-1.5 rounded-full bg-[#d87468] ring-2 ring-white" />
        </button>
      </header>

      <main className="px-5 pb-28">
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">Tuesday · 24 September</p>
        <h1 className="mt-2 text-[28px] font-bold leading-[1.18] tracking-[-0.045em] text-foreground">Good morning, Maya.</h1>
        <p className="mt-2 text-[13px] leading-5 text-muted-foreground">Here’s your attendance overview for today.</p>

        <section className="mt-6 overflow-hidden rounded-[26px] bg-gradient-to-br from-[#2563eb] via-[#4f70ee] to-[#7c5ce7] px-5 py-5 text-primary-foreground shadow-[0_18px_38px_rgba(72,89,185,0.30)] ring-1 ring-white/35">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-[12px] font-medium text-[#cbe0da]">Today’s attendance</p>
              <div className="mt-1 flex items-end gap-2">
                <span className="text-[41px] font-bold leading-none tracking-[-0.06em]">92%</span>
                <span className="mb-1 text-[12px] text-[#cbe0da]">present</span>
              </div>
            </div>
            <div className="grid size-11 place-items-center rounded-2xl bg-white/10"><Users size={19} /></div>
          </div>
          <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full w-[92%] rounded-full bg-[#b9dbcf]" /></div>
          <div className="mt-3 flex justify-between text-[11px] text-[#cbe0da]"><span>184 checked in</span><span>16 remaining</span></div>
        </section>

        <section className="mt-7">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-bold tracking-[-0.025em]">Quick actions</h2>
            <button className="text-[12px] font-semibold text-primary">View all</button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <button onClick={() => go("verify")} className="group liquid-glass rounded-[22px] p-4 text-left transition-transform active:scale-[0.98]">
              <div className="grid size-11 place-items-center rounded-[14px] bg-[#d9ecff] text-primary"><ScanFace size={20} /></div>
              <p className="mt-4 text-[13px] font-bold">Verify student</p>
              <p className="mt-1 text-[11px] leading-4 text-muted-foreground">Face or palm scan</p>
            </button>
            <button onClick={() => go("enroll")} className="group liquid-glass rounded-[22px] p-4 text-left transition-transform active:scale-[0.98]">
              <div className="grid size-11 place-items-center rounded-[14px] bg-[#fff2df] text-[#ff9500]"><UserPlus size={19} /></div>
              <p className="mt-4 text-[13px] font-bold">Enroll student</p>
              <p className="mt-1 text-[11px] leading-4 text-muted-foreground">Add biometrics</p>
            </button>
          </div>
        </section>

        <section className="mt-7">
          <div className="mb-3 flex items-center justify-between"><h2 className="text-[15px] font-bold tracking-[-0.025em]">Recent activity</h2><button className="text-[12px] font-semibold text-primary">See all</button></div>
          <div className="overflow-hidden liquid-glass overflow-hidden rounded-[22px]">
            <Activity name="Alicia Martin" detail="Checked in · Grade 9A" time="08:42" color="bg-[#f4ddd4]" initials="AM" />
            <Activity name="Noah Williams" detail="Checked in · Grade 10B" time="08:37" color="bg-[#dceae5]" initials="NW" />
            <Activity name="Ethan Brown" detail="Enrollment completed" time="08:31" color="bg-[#e6e4f4]" initials="EB" last />
          </div>
        </section>
      </main>
    </>
  );
}

function Activity({ name, detail, time, color, initials, last }: { name: string; detail: string; time: string; color: string; initials: string; last?: boolean }) {
  return <div className={`flex items-center gap-3 px-4 py-3.5 ${last ? "" : "border-b border-[#edf0ee]"}`}><div className={`grid size-9 place-items-center rounded-full ${color} text-[11px] font-bold text-[#54615d]`}>{initials}</div><div className="min-w-0 flex-1"><p className="text-[12px] font-bold">{name}</p><p className="mt-0.5 text-[11px] text-muted-foreground">{detail}</p></div><span className="text-[11px] text-muted-foreground">{time}</span></div>;
}

function EnrollScreen({ go }: { go: (screen: Screen) => void }) {
  const [step, setStep] = useState(1);
  const done = step === 3;
  return <main className="px-5 pb-28 pt-5">
    <header className="flex items-center justify-between"><button onClick={() => go("home")} className="grid size-11 place-items-center rounded-full border border-white/75 bg-white/55 shadow-[0_7px_18px_rgba(72,89,154,0.10)] backdrop-blur-xl"><X size={18}/></button><span className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">New enrollment</span><button className="grid size-11 place-items-center rounded-full border border-white/75 bg-white/55 shadow-[0_7px_18px_rgba(72,89,154,0.10)] backdrop-blur-xl"><HelpCircle size={18}/></button></header>
    <div className="mt-7"><p className="text-[11px] font-medium uppercase tracking-[0.15em] text-primary">Step {step} of 3</p><h1 className="mt-2 text-[28px] font-bold leading-[1.2] tracking-[-0.045em]">{done ? "Ready to save." : step === 1 ? "Add student details." : "Capture biometrics."}</h1><p className="mt-2 text-[13px] leading-5 text-muted-foreground">{done ? "Review the enrollment before adding the student." : step === 1 ? "Enter the student’s school information to begin." : "Capture both face and palm for reliable verification."}</p></div>
    <div className="mt-6 flex gap-1.5">{[1,2,3].map(n=><div key={n} className={`h-1.5 flex-1 rounded-full ${n <= step ? "bg-primary" : "bg-[#dce4e0]"}`}/>)}</div>
    {step === 1 && <div className="mt-7 space-y-3"><Field label="Student name" value="Jordan Lee"/><Field label="Student ID" value="KD-029184"/><Field label="Class" value="Grade 9 · Section B" chevron/></div>}
    {step === 2 && <div className="mt-7 space-y-3"><Capture icon={<ScanFace size={25}/>} title="Face scan" text="Capture the student’s face in good lighting." done/><Capture icon={<Fingerprint size={25}/>} title="Palm scan" text="Ask the student to place palm over the guide."/></div>}
    {done && <div className="mt-7 liquid-glass-strong rounded-[26px] p-5"><div className="flex items-center gap-4"><img src={avatar} alt="Jordan Lee" className="size-14 rounded-2xl object-cover"/><div><h2 className="text-[15px] font-bold">Jordan Lee</h2><p className="mt-1 text-[11px] text-muted-foreground">KD-029184 · Grade 9B</p></div><CircleCheck className="ml-auto text-primary" size={23}/></div><div className="my-5 border-t border-[#edf0ee]"/><div className="grid grid-cols-2 gap-3"><Status label="Face ID"/><Status label="Palm ID"/></div></div>}
    <button onClick={() => done ? go("home") : setStep(step + 1)} className="mt-7 flex h-14 w-full items-center justify-center gap-2 rounded-[18px] bg-gradient-to-r from-[#2563eb] to-[#6d5ce7] text-[13px] font-bold text-primary-foreground shadow-[0_12px_24px_rgba(72,89,185,0.28)]">{done ? "Save enrollment" : "Continue"}<ArrowRight size={18}/></button>
  </main>;
}
function Field({ label, value, chevron }: { label: string; value: string; chevron?: boolean }) { return <div className="liquid-glass rounded-[18px] px-4 py-3.5"><p className="text-[11px] font-semibold text-muted-foreground">{label}</p><div className="mt-1 flex items-center justify-between"><p className="text-[13px] font-semibold">{value}</p>{chevron && <ChevronRight size={16} className="text-muted-foreground"/>}</div></div> }
function Capture({ icon, title, text, done }: { icon: ReactNode; title: string; text: string; done?: boolean }) { return <div className="flex items-center gap-4 liquid-glass rounded-[22px] p-4"><div className={`grid size-14 place-items-center rounded-[18px] ${done ? "bg-[#d9ecff] text-primary" : "bg-[#e5e5ea] text-[#6c6c70]"}`}>{done ? <Check size={25}/> : icon}</div><div className="flex-1"><p className="text-[13px] font-bold">{title}</p><p className="mt-1 text-[11px] leading-4 text-muted-foreground">{done ? "Successfully captured" : text}</p></div>{done ? <CircleCheck size={19} className="text-primary"/> : <ChevronRight size={18} className="text-muted-foreground"/>}</div> }
function Status({ label }: { label: string }) { return <div className="rounded-xl bg-[#eaf2ff] px-3 py-3"><CircleCheck size={15} className="text-primary"/><p className="mt-2 text-[11px] font-bold text-primary">{label} captured</p></div> }

function VerifyScreen({ go }: { go: (screen: Screen) => void }) {
  const [verified, setVerified] = useState(false);
  return <main className="px-5 pb-28 pt-5"><header className="flex items-center justify-between"><button onClick={() => go("home")} className="grid size-11 place-items-center rounded-full border border-white/75 bg-white/55 shadow-[0_7px_18px_rgba(72,89,154,0.10)] backdrop-blur-xl"><X size={18}/></button><Brand/><button className="grid size-11 place-items-center rounded-full border border-white/75 bg-white/55 shadow-[0_7px_18px_rgba(72,89,154,0.10)] backdrop-blur-xl"><MoreHorizontal size={18}/></button></header>{!verified ? <><div className="mt-7 text-center"><p className="text-[11px] uppercase tracking-[0.15em] text-primary">Attendance verification</p><h1 className="mt-2 text-[28px] font-bold tracking-[-0.045em]">Ready to scan</h1><p className="mt-2 text-[13px] text-muted-foreground">Use face or palm to record attendance.</p></div><div className="relative mx-auto mt-8 grid aspect-square w-[275px] place-items-center overflow-hidden rounded-[42px] bg-[linear-gradient(145deg,#bfdbfe_0%,#dbeafe_48%,#ddd6fe_100%)] shadow-[0_18px_36px_rgba(0,122,255,0.18)]"><div className="absolute inset-4 rounded-[32px] border border-white/80"/><div className="absolute inset-10 rounded-[25px] border border-white/70"/><div className="grid size-24 place-items-center rounded-full bg-white/75 text-primary shadow-[0_8px_25px_rgba(36,79,73,0.15)]"><ScanFace size={44} strokeWidth={1.3}/></div><span className="absolute bottom-7 rounded-full bg-primary px-3 py-1.5 text-[9px] uppercase tracking-[0.12em] text-white">Camera ready</span></div><div className="mt-7 grid grid-cols-2 gap-3"><button onClick={() => setVerified(true)} className="rounded-[20px] bg-gradient-to-br from-[#2563eb] to-[#6d5ce7] py-4 text-[12px] font-bold text-white shadow-[0_10px_20px_rgba(72,89,185,0.28)]"><ScanFace size={19} className="mx-auto mb-2"/>Scan face</button><button onClick={() => setVerified(true)} className="liquid-glass rounded-[20px] py-4 text-[12px] font-bold text-foreground"><Fingerprint size={19} className="mx-auto mb-2 text-primary"/>Scan palm</button></div></> : <div className="mt-10 text-center"><div className="relative mx-auto grid size-24 place-items-center rounded-full bg-[#d9ecff] text-primary"><CircleCheck size={45}/><span className="absolute -right-1 -top-1 grid size-8 place-items-center rounded-full bg-white shadow-md"><Sparkles size={14} className="text-[#ff9500]"/></span></div><p className="mt-7 text-[11px] uppercase tracking-[0.15em] text-primary">Identity confirmed</p><h1 className="mt-2 text-[28px] font-bold tracking-[-0.045em]">Welcome, Jordan.</h1><p className="mt-2 text-[13px] text-muted-foreground">Attendance recorded at 08:47 AM</p><div className="mt-7 liquid-glass-strong rounded-[24px] p-4 text-left"><div className="flex items-center gap-3"><img src={avatar} alt="Jordan Lee" className="size-12 rounded-2xl object-cover"/><div><p className="text-[13px] font-bold">Jordan Lee</p><p className="mt-1 text-[11px] text-muted-foreground">Grade 9 · Section B</p></div><Check className="ml-auto text-primary" size={20}/></div></div><button onClick={() => {setVerified(false); go("home")}} className="mt-7 h-14 w-full rounded-[18px] bg-gradient-to-r from-[#2563eb] to-[#6d5ce7] text-[13px] font-bold text-white shadow-[0_12px_24px_rgba(72,89,185,0.28)]">Done</button></div>}</main>;
}

export default function App() {
  const [screen, setScreen] = useState<Screen>("home");
  const nav = [{key:"home" as Screen, icon:Home, label:"Home"},{key:"enroll" as Screen, icon:Plus, label:"Enroll"},{key:"verify" as Screen, icon:ScanFace, label:"Verify"},{key:"settings" as Screen, icon:Settings, label:"Settings"}];
  return <div className="min-h-screen bg-[radial-gradient(circle_at_12%_10%,#dbeafe_0,transparent_31%),radial-gradient(circle_at_88%_86%,#e9d5ff_0,transparent_30%),linear-gradient(135deg,#f2f2f7_0%,#edf4ff_48%,#f7f2ff_100%)] text-foreground dark:bg-[#000000] md:grid md:place-items-center md:p-8"><div className="relative min-h-screen w-full max-w-[430px] overflow-hidden pt-[env(safe-area-inset-top)] bg-[linear-gradient(155deg,#fbfbfd_0%,#edf3ff_48%,#f9f6ff_100%)] dark:bg-[linear-gradient(155deg,#101015_0%,#081322_48%,#161022_100%)] md:min-h-[800px] md:rounded-[34px] md:shadow-[0_28px_70px_rgba(72,89,154,0.25)] md:ring-1 md:ring-white/80"><div className="pointer-events-none absolute -left-24 top-16 size-64 rounded-full bg-[#b9d6ff]/45 blur-3xl"/><div className="pointer-events-none absolute -right-20 top-[38%] size-60 rounded-full bg-[#dac5ff]/42 blur-3xl"/><div className="pointer-events-none absolute bottom-12 left-10 size-48 rounded-full bg-[#bdebe7]/35 blur-3xl"/><div className="relative z-10">{screen === "home" && <HomeScreen go={setScreen}/>} {screen === "enroll" && <EnrollScreen go={setScreen}/>} {screen === "verify" && <VerifyScreen go={setScreen}/>} {screen === "settings" && <main className="px-5 pt-5"><header className="flex items-center justify-between"><Brand/><button className="grid size-11 place-items-center rounded-full bg-white"><Settings size={18}/></button></header><h1 className="mt-8 text-[28px] font-bold tracking-[-0.045em]">Settings</h1><div className="mt-6 liquid-glass-strong rounded-[22px] p-5"><ShieldCheck className="text-primary"/><p className="mt-3 text-[14px] font-bold">Privacy & security</p><p className="mt-1 text-[12px] leading-5 text-muted-foreground">All biometric templates are encrypted and protected.</p></div></main>}<nav className="absolute bottom-0 left-0 right-0 flex h-[calc(76px+env(safe-area-inset-bottom))] items-center justify-around pb-[env(safe-area-inset-bottom)] border-t border-white/70 bg-white/55 px-3 shadow-[0_-12px_30px_rgba(72,89,154,0.08)] backdrop-blur-2xl">{nav.map(({key,icon:Icon,label})=><button key={key} onClick={() => setScreen(key)} aria-current={screen === key ? "page" : undefined} className={`grid h-11 w-16 place-items-center gap-1 text-[11px] font-semibold ${screen === key ? "text-primary" : "text-[#9aa5a0]"}`}><span className={`grid size-8 place-items-center rounded-xl ${screen === key ? "bg-[#d9ecff]" : ""}`}><Icon size={18}/></span>{label}</button>)}</nav></div></div></div>;
}

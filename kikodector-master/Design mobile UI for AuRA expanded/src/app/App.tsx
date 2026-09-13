import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { BlurView } from "expo-blur";
import {
  Bell,
  Check,
  ChevronLeft,
  CircleCheck,
  Clock3,
  Fingerprint,
  Hand,
  ScanFace,
  ShieldCheck,
  Sparkles,
  UsersRound,
} from "lucide-react-native";
import rosterCsv from "../imports/roster.csv?raw";

type Mode = "regular" | "testing";
type Biometric = "face" | "palm";
type Screen = "home" | "biometric" | "capture" | "success";
type Student = { name: string; id: string; initials: string; avatar: string; avatarText: string };
type CheckIn = Student & { time: string; biometric: Biometric };

const avatarPalette = [
  ["#DCEEFF", "#155BC1"], ["#DCFCE7", "#167A3F"], ["#F3E8FF", "#7928CA"], ["#FFE8D3", "#B64A10"],
  ["#FFE3E8", "#B4234B"], ["#D7F7F9", "#087A91"], ["#FEF3C7", "#9A6700"], ["#E4E8FF", "#4545B5"],
];

function initials(name: string) {
  const pieces = name.replace(/[^a-zA-Z ]/g, " ").trim().split(/\s+/).filter(Boolean);
  return `${pieces[0]?.[0] ?? "A"}${pieces.at(-1)?.[0] ?? "U"}`.toUpperCase();
}

const roster: Student[] = rosterCsv.trim().split("\n").slice(1).map((line, index) => {
  const parts = line.match(/^"(.+)",([^,]+),([^,]+)$/);
  const name = parts?.[1] ?? "Unknown student";
  const [avatar, avatarText] = avatarPalette[index % avatarPalette.length];
  return { name, id: parts?.[2] ?? "", initials: initials(name), avatar, avatarText };
});

function getDeadline(mode: Mode, now: Date) {
  const deadline = new Date(now);
  mode === "regular" ? deadline.setHours(9, 0, 0, 0) : deadline.setHours(12, 40, 0, 0);
  return deadline;
}

function useCurrentTime() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function Avatar({ student, small = false }: { student: Student; small?: boolean }) {
  return <View style={[styles.avatar, small && styles.avatarSmall, { backgroundColor: student.avatar }]}><Text style={[styles.avatarText, { color: student.avatarText }]}>{student.initials}</Text></View>;
}

function Glass({ children, style }: { children: React.ReactNode; style?: object }) {
  return <BlurView intensity={34} tint="light" style={[styles.glass, style]}>{children}</BlurView>;
}

function ProgressClock({ mode, late }: { mode: Mode; late: boolean }) {
  const now = useCurrentTime();
  const deadline = getDeadline(mode, now);
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const progress = Math.min(1, Math.max(0, (now.getTime() - start.getTime()) / (deadline.getTime() - start.getTime())));
  const time = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });
  const cutoff = mode === "regular" ? "Late after: 9:00 AM" : "Late after: 12:40 PM";
  const color = late ? "#FF453A" : "#34C759";
  return <View style={styles.clockFrame} accessibilityLabel={`Current time ${time}. ${late ? "Absent" : cutoff}`}>
    <View style={[styles.clockProgress, { borderColor: color, opacity: 0.28 + progress * 0.72 }]} />
    <View style={styles.clockContent}><Clock3 size={14} color="#FFFFFF" strokeWidth={2}/><Text style={styles.clockWord}>CLOCK</Text><Text style={styles.clockTime}>{time}</Text><Text style={[styles.clockCutoff, late && { color: "#FFB4AE" }]}>{late ? "Absent" : cutoff}</Text></View>
  </View>;
}

function Hero({ mode, late }: { mode: Mode; late: boolean }) {
  const deadline = mode === "regular" ? "9:00 AM" : "12:40 PM";
  const colors = late ? ["#B42318", "#E0362F", "#FF6961"] : ["#168B49", "#28B463", "#62C987"];
  return <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
    <View style={styles.heroOrbA}/><View style={styles.heroOrbB}/>
    <View style={styles.topBar}><View style={styles.brand}><View style={styles.brandMark}><Fingerprint size={20} color="#FFFFFF"/></View><Text style={styles.brandName}>AuRA</Text></View><Pressable accessibilityLabel="Notifications" style={styles.roundButton}><Bell size={19} color="#FFFFFF"/></Pressable></View>
    <View style={styles.heroBottom}><View style={styles.heroCopy}><Text style={styles.heroDate}>TUESDAY, AUGUST 11</Text><Text style={styles.heroTitle}>{late ? "You are late." : "Take attendance."}</Text><Text style={styles.heroSubtitle}>{late ? "Attendance is now marked absent." : `Attendance closes at ${deadline}.`}</Text></View><ProgressClock mode={mode} late={late}/></View>
  </LinearGradient>;
}

function Roster({ selected, checkedIn, onSelect }: { selected: Student | null; checkedIn: CheckIn[]; onSelect: (student: Student) => void }) {
  const logged = new Set(checkedIn.map((item) => item.id));
  return <View style={styles.section}><View style={styles.sectionHeader}><View><Text style={styles.sectionTitle}>Select student</Text><Text style={styles.sectionHint}>Scroll to find your name</Text></View><Text style={styles.counter}>{roster.length} students</Text></View><Glass style={styles.rosterGlass}><ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.rosterContent}>{roster.map((student) => {
    const isSelected = selected?.id === student.id;
    return <Pressable key={student.id} onPress={() => onSelect(student)} style={[styles.studentRow, isSelected && styles.studentSelected]}><Avatar student={student} small/><View style={styles.studentCopy}><Text numberOfLines={1} style={styles.studentName}>{student.name}</Text><Text style={styles.studentId}>LRN {student.id}</Text></View>{logged.has(student.id) ? <View style={styles.loggedPill}><Text style={styles.loggedText}>Logged</Text></View> : isSelected ? <Check size={19} color="#1F9D55"/> : null}</Pressable>;
  })}</ScrollView></Glass></View>;
}

function BiometricButton({ late, selected, onPress }: { late: boolean; selected: Student | null; onPress: () => void }) {
  const colors = late ? ["#D70015", "#E83F37", "#FF6961"] : ["#168B49", "#27AE60", "#62C987"];
  return <Pressable disabled={!selected} onPress={onPress} style={[styles.biometricPress, !selected && styles.disabled]}><LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.biometricButton}><View style={styles.biometricIcon}><Fingerprint size={23} color="#FFFFFF"/></View><View style={styles.biometricCopy}><Text style={styles.biometricTitle}>Select biometric</Text><Text style={styles.biometricSubtitle}>Log in with either face or palm attendance</Text></View><Sparkles size={19} color="#FFFFFF"/></LinearGradient></Pressable>;
}

function RecentActivity({ records }: { records: CheckIn[] }) {
  return <View style={[styles.section, styles.activitySection]}><Text style={styles.sectionTitle}>Recent activity</Text><Glass style={styles.activityGlass}>{records.length === 0 ? <View style={styles.empty}><View style={styles.emptyIcon}><UsersRound size={18} color="#6C6C70"/></View><Text style={styles.emptyTitle}>No attendance yet</Text><Text style={styles.emptyText}>Select a student and a biometric.</Text></View> : records.map((record, index) => <View key={`${record.id}-${record.time}`} style={[styles.activityRow, index < records.length - 1 && styles.rowDivider]}><Avatar student={record} small/><View style={styles.studentCopy}><Text style={styles.studentName}>{record.name}</Text><Text style={styles.studentId}>{record.biometric === "face" ? "Face" : "Palm"} attendance</Text></View><Text style={styles.time}>{record.time}</Text></View>)}</Glass></View>;
}

function ModePicker({ mode, late, onChange }: { mode: Mode; late: boolean; onChange: (mode: Mode) => void }) {
  const active = late ? "#D70015" : "#1F9D55";
  return <Glass style={styles.modePicker}><Pressable onPress={() => onChange("regular")} style={[styles.modeButton, mode === "regular" && { backgroundColor: active }]}><Text style={[styles.modeText, mode === "regular" && styles.modeTextActive]}>Regular · 9 AM</Text></Pressable><Pressable onPress={() => onChange("testing")} style={[styles.modeButton, mode === "testing" && { backgroundColor: active }]}><Text style={[styles.modeText, mode === "testing" && styles.modeTextActive]}>Testing · 12:40</Text></Pressable></Glass>;
}

function Home({ mode, late, selected, records, onMode, onSelect, onBiometric }: { mode: Mode; late: boolean; selected: Student | null; records: CheckIn[]; onMode: (mode: Mode) => void; onSelect: (student: Student) => void; onBiometric: () => void }) {
  return <View style={styles.screen}><Hero mode={mode} late={late}/><ScrollView contentContainerStyle={styles.homeScroll} showsVerticalScrollIndicator={false}><Roster selected={selected} checkedIn={records} onSelect={onSelect}/><BiometricButton late={late} selected={selected} onPress={onBiometric}/>{!selected && <Text style={styles.selectionPrompt}>Choose yourself from the roster to continue.</Text>}<RecentActivity records={records}/></ScrollView><ModePicker mode={mode} late={late} onChange={onMode}/></View>;
}

function BackButton({ onPress }: { onPress: () => void }) { return <Pressable onPress={onPress} style={styles.backButton}><ChevronLeft size={23} color="#111111"/></Pressable>; }

function BiometricChoice({ student, onBack, onChoose }: { student: Student; onBack: () => void; onChoose: (choice: Biometric) => void }) {
  return <SafeAreaView style={styles.plainScreen}><View style={styles.captureHeader}><BackButton onPress={onBack}/><Text style={styles.captureHeaderTitle}>Select biometric</Text><View style={styles.headerSpacer}/></View><View style={styles.centeredIntro}><Avatar student={student}/><Text style={styles.choiceTitle}>{student.name}</Text><Text style={styles.choiceSubtitle}>Choose how you want to log attendance.</Text></View><View style={styles.choiceStack}><Pressable onPress={() => onChoose("face")}><Glass style={styles.choiceCard}><View style={[styles.choiceIcon, { backgroundColor: "#DBEAFE" }]}><ScanFace size={27} color="#007AFF"/></View><View><Text style={styles.choiceLabel}>Face attendance</Text><Text style={styles.choiceDetail}>Look at the camera to verify.</Text></View></Glass></Pressable><Pressable onPress={() => onChoose("palm")}><Glass style={styles.choiceCard}><View style={[styles.choiceIcon, { backgroundColor: "#EDE9FE" }]}><Hand size={27} color="#6D28D9"/></View><View><Text style={styles.choiceLabel}>Palm attendance</Text><Text style={styles.choiceDetail}>Hold your palm over the guide.</Text></View></Glass></Pressable></View></SafeAreaView>;
}

function Capture({ student, biometric, late, onBack, onLog }: { student: Student; biometric: Biometric; late: boolean; onBack: () => void; onLog: () => void }) {
  const colors = late ? ["#FA8D87", "#E8433D", "#B42318"] : ["#92E5AE", "#34C759", "#168B49"];
  const button = late ? "#D70015" : "#1F9D55";
  const title = biometric === "face" ? "Face attendance" : "Palm attendance";
  return <SafeAreaView style={styles.plainScreen}><View style={styles.captureHeader}><BackButton onPress={onBack}/><Text style={styles.captureHeaderTitle}>{title}</Text><View style={styles.headerSpacer}/></View><View style={styles.captureIntro}><Avatar student={student} small/><Text style={styles.captureTitle}>Ready when you are.</Text><Text style={styles.captureText}>{biometric === "face" ? "Position your face inside the camera area." : "Hold your palm inside the camera area."}</Text></View><LinearGradient colors={colors} style={styles.cameraFeed}><View style={styles.cameraGuide}/><View style={styles.cameraIcon}>{biometric === "face" ? <ScanFace size={31} color="#FFFFFF"/> : <Hand size={31} color="#FFFFFF"/>}</View><Text style={styles.cameraLabel}>Camera preview</Text></LinearGradient><Pressable onPress={onLog} style={[styles.logButton, { backgroundColor: button }]}><Text style={styles.logButtonText}>{late ? "Log late attendance" : "Log attendance"}</Text></Pressable></SafeAreaView>;
}

function Success({ student, biometric, late, onDone }: { student: Student; biometric: Biometric; late: boolean; onDone: () => void }) {
  const color = late ? "#D70015" : "#16864B";
  const circle = late ? ["#FFF9F8", "#FFD8D5", "#FFAAA4"] : ["#F7FEFF", "#D9F7E8", "#B9EFD2"];
  return <SafeAreaView style={styles.plainScreen}><View style={styles.successTop}><View style={styles.successBrand}><View style={[styles.successMark, { backgroundColor: color }]}><Fingerprint size={20} color="#FFFFFF"/></View><Text style={styles.successBrandName}>AuRA</Text></View><ShieldCheck size={21} color={color}/></View><View style={styles.successBody}><LinearGradient colors={circle} style={styles.successCircle}><CircleCheck size={52} color={color}/><View style={styles.sparkle}><Sparkles size={17} color="#FF9500"/></View></LinearGradient><Text style={[styles.successEyebrow, { color }]}>{late ? "LATE ATTENDANCE RECORDED" : "ATTENDANCE RECORDED"}</Text><Text style={styles.successTitle}>{late ? "You’re late." : "You’re checked in."}</Text><Text style={styles.successSubtitle}>{biometric === "face" ? "Face" : "Palm"} attendance confirmed</Text><Glass style={styles.successCard}><Avatar student={student}/><View style={styles.studentCopy}><Text style={styles.studentName}>{student.name}</Text><Text style={styles.studentId}>LRN {student.id}</Text></View><Check size={20} color={color}/></Glass></View><Pressable onPress={onDone} style={[styles.doneButton, { backgroundColor: color }]}><Text style={styles.doneButtonText}>Done</Text></Pressable></SafeAreaView>;
}

export default function App() {
  const now = useCurrentTime();
  const [mode, setMode] = useState<Mode>("regular");
  const [selected, setSelected] = useState<Student | null>(null);
  const [records, setRecords] = useState<CheckIn[]>([]);
  const [screen, setScreen] = useState<Screen>("home");
  const [biometric, setBiometric] = useState<Biometric>("face");
  const late = now >= getDeadline(mode, now);
  const logAttendance = () => {
    if (!selected) return;
    setRecords((current) => [{ ...selected, time: "Just now", biometric }, ...current.filter((record) => record.id !== selected.id)]);
    setScreen("success");
  };
  return <SafeAreaView style={styles.app}><StatusBar barStyle="dark-content"/>{screen === "home" && <Home mode={mode} late={late} selected={selected} records={records} onMode={setMode} onSelect={setSelected} onBiometric={() => selected && setScreen("biometric")}/>} {screen === "biometric" && selected && <BiometricChoice student={selected} onBack={() => setScreen("home")} onChoose={(choice) => { setBiometric(choice); setScreen("capture"); }}/>} {screen === "capture" && selected && <Capture student={selected} biometric={biometric} late={late} onBack={() => setScreen("biometric")} onLog={logAttendance}/>} {screen === "success" && selected && <Success student={selected} biometric={biometric} late={late} onDone={() => { setSelected(null); setScreen("home"); }}/>}</SafeAreaView>;
}

const styles = StyleSheet.create({
  app: { flex: 1, minHeight: "100%", backgroundColor: "#F2F2F7" }, screen: { flex: 1, backgroundColor: "#F2F2F7", position: "relative" }, hero: { borderBottomLeftRadius: 34, borderBottomRightRadius: 34, overflow: "hidden", paddingHorizontal: 20, paddingTop: 16, paddingBottom: 34 }, heroOrbA: { position: "absolute", right: -40, top: -50, width: 180, height: 180, borderRadius: 100, backgroundColor: "rgba(255,255,255,0.14)" }, heroOrbB: { position: "absolute", left: 70, top: 80, width: 100, height: 100, borderRadius: 50, backgroundColor: "rgba(218,255,237,0.15)" }, topBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, brand: { flexDirection: "row", alignItems: "center", gap: 10 }, brandMark: { width: 40, height: 40, borderRadius: 14, justifyContent: "center", alignItems: "center", backgroundColor: "rgba(255,255,255,0.17)", borderWidth: 1, borderColor: "rgba(255,255,255,0.24)" }, brandName: { color: "#FFFFFF", fontSize: 17, fontWeight: "700" }, roundButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.14)", borderWidth: 1, borderColor: "rgba(255,255,255,0.24)" }, heroBottom: { marginTop: 32, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }, heroCopy: { flex: 1 }, heroDate: { color: "rgba(255,255,255,0.7)", fontSize: 12, fontWeight: "600" }, heroTitle: { color: "#FFFFFF", fontSize: 32, fontWeight: "700", letterSpacing: -1.2, marginTop: 5 }, heroSubtitle: { color: "rgba(255,255,255,0.78)", fontSize: 14, marginTop: 7 }, clockFrame: { width: 150, height: 116, alignItems: "center", justifyContent: "center" }, clockProgress: { ...StyleSheet.absoluteFillObject, borderRadius: 28, borderWidth: 5 }, clockContent: { alignItems: "center", justifyContent: "center" }, clockWord: { color: "rgba(255,255,255,0.82)", fontSize: 10, letterSpacing: 1.4, fontWeight: "700", marginTop: 3 }, clockTime: { color: "#FFFFFF", fontSize: 18, fontFamily: "monospace", fontWeight: "700", letterSpacing: -1, marginTop: 4 }, clockCutoff: { color: "rgba(255,255,255,0.8)", fontSize: 10, marginTop: 5, fontWeight: "600" }, homeScroll: { paddingHorizontal: 20, paddingBottom: 110 }, section: { marginTop: 26 }, sectionHeader: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 10 }, sectionTitle: { color: "#111111", fontSize: 17, fontWeight: "700", letterSpacing: -0.3 }, sectionHint: { color: "#6C6C70", fontSize: 13, marginTop: 2 }, counter: { color: "#6C6C70", fontSize: 13, marginTop: 2 }, glass: { overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.72)", backgroundColor: "rgba(255,255,255,0.48)" }, rosterGlass: { height: 268, borderRadius: 20 }, rosterContent: { padding: 6 }, studentRow: { minHeight: 56, borderRadius: 15, paddingHorizontal: 10, flexDirection: "row", alignItems: "center", gap: 12 }, studentSelected: { backgroundColor: "rgba(219,252,231,0.86)" }, avatar: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }, avatarSmall: { width: 36, height: 36, borderRadius: 18 }, avatarText: { fontSize: 11, fontWeight: "800" }, studentCopy: { flex: 1, minWidth: 0 }, studentName: { color: "#161616", fontSize: 15, fontWeight: "650" }, studentId: { color: "#6C6C70", fontSize: 13, marginTop: 2 }, loggedPill: { backgroundColor: "#DFF7E8", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 }, loggedText: { color: "#16864B", fontSize: 11, fontWeight: "700" }, biometricPress: { marginTop: 14, borderRadius: 20, overflow: "hidden" }, disabled: { opacity: 0.45 }, biometricButton: { minHeight: 64, padding: 14, flexDirection: "row", alignItems: "center", gap: 14 }, biometricIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.18)", alignItems: "center", justifyContent: "center" }, biometricCopy: { flex: 1 }, biometricTitle: { color: "#FFFFFF", fontSize: 17, fontWeight: "700" }, biometricSubtitle: { color: "rgba(255,255,255,0.78)", fontSize: 13, marginTop: 3 }, selectionPrompt: { color: "#6C6C70", fontSize: 13, textAlign: "center", marginTop: 10 }, activitySection: { paddingBottom: 10 }, activityGlass: { borderRadius: 20 }, empty: { minHeight: 112, justifyContent: "center", alignItems: "center", paddingHorizontal: 24 }, emptyIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(229,229,234,0.85)" }, emptyTitle: { color: "#171717", fontSize: 15, fontWeight: "600", marginTop: 10 }, emptyText: { color: "#6C6C70", fontSize: 13, marginTop: 3 }, activityRow: { minHeight: 64, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 10 }, rowDivider: { borderBottomColor: "rgba(60,60,67,0.12)", borderBottomWidth: StyleSheet.hairlineWidth }, time: { color: "#6C6C70", fontSize: 13 }, modePicker: { position: "absolute", left: 16, bottom: 16, flexDirection: "row", borderRadius: 26, padding: 4, borderColor: "rgba(52,199,89,0.35)", borderWidth: 1 }, modeButton: { height: 36, justifyContent: "center", paddingHorizontal: 12, borderRadius: 18 }, modeText: { color: "#6C6C70", fontSize: 12, fontWeight: "700" }, modeTextActive: { color: "#FFFFFF" }, plainScreen: { flex: 1, minHeight: "100%", backgroundColor: "#F2F2F7", paddingHorizontal: 20, paddingTop: 12, paddingBottom: 24 }, captureHeader: { height: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, backButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.65)", alignItems: "center", justifyContent: "center", borderColor: "rgba(255,255,255,0.8)", borderWidth: 1 }, captureHeaderTitle: { fontSize: 15, fontWeight: "700", color: "#111111" }, headerSpacer: { width: 44 }, centeredIntro: { alignItems: "center", marginTop: 36 }, choiceTitle: { color: "#111111", fontSize: 28, fontWeight: "700", letterSpacing: -1, marginTop: 15 }, choiceSubtitle: { color: "#6C6C70", fontSize: 15, marginTop: 7 }, choiceStack: { gap: 12, marginTop: 40 }, choiceCard: { minHeight: 96, borderRadius: 22, padding: 16, flexDirection: "row", alignItems: "center", gap: 14 }, choiceIcon: { width: 56, height: 56, borderRadius: 18, alignItems: "center", justifyContent: "center" }, choiceLabel: { color: "#111111", fontSize: 17, fontWeight: "700" }, choiceDetail: { color: "#6C6C70", fontSize: 13, marginTop: 4 }, captureIntro: { alignItems: "center", marginTop: 22 }, captureTitle: { color: "#111111", fontSize: 28, fontWeight: "700", letterSpacing: -1, marginTop: 12 }, captureText: { color: "#6C6C70", fontSize: 15, textAlign: "center", lineHeight: 21, marginTop: 7, maxWidth: 300 }, cameraFeed: { flex: 1, minHeight: 330, borderRadius: 22, marginTop: 24, overflow: "hidden", alignItems: "center", justifyContent: "center" }, cameraGuide: { position: "absolute", top: 16, bottom: 16, left: 16, right: 16, borderRadius: 16, borderColor: "rgba(255,255,255,0.48)", borderWidth: 1 }, cameraIcon: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.18)", borderColor: "rgba(255,255,255,0.35)", borderWidth: 1 }, cameraLabel: { position: "absolute", bottom: 18, color: "#FFFFFF", fontSize: 12, fontWeight: "600" }, logButton: { height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", marginTop: 16 }, logButtonText: { color: "#FFFFFF", fontSize: 17, fontWeight: "700" }, successTop: { height: 48, flexDirection: "row", justifyContent: "space-between", alignItems: "center" }, successBrand: { flexDirection: "row", alignItems: "center", gap: 9 }, successMark: { width: 40, height: 40, borderRadius: 14, alignItems: "center", justifyContent: "center" }, successBrandName: { color: "#111111", fontSize: 17, fontWeight: "700" }, successBody: { flex: 1, alignItems: "center", justifyContent: "center", marginTop: -34 }, successCircle: { width: 112, height: 112, borderRadius: 56, alignItems: "center", justifyContent: "center" }, sparkle: { position: "absolute", right: -2, top: 3, width: 34, height: 34, borderRadius: 17, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }, successEyebrow: { fontSize: 12, fontWeight: "700", letterSpacing: 1.1, marginTop: 28 }, successTitle: { color: "#111111", fontSize: 34, fontWeight: "700", letterSpacing: -1.4, marginTop: 6 }, successSubtitle: { color: "#6C6C70", fontSize: 17, marginTop: 8 }, successCard: { width: "100%", maxWidth: 340, borderRadius: 20, padding: 16, flexDirection: "row", alignItems: "center", gap: 12, marginTop: 28 }, doneButton: { height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" }, doneButtonText: { color: "#FFFFFF", fontSize: 17, fontWeight: "700" },
});

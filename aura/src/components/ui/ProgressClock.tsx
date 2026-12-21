import { Clock3 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Mode } from '../../types/attendance';
import { formatCurrentTime, getDeadline } from '../../utils/timeUtils';

interface ProgressClockProps {
  mode: Mode;
  late: boolean;
}

export function ProgressClock({ mode, late }: ProgressClockProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const deadline = getDeadline(mode, now);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const progress = Math.min(1, Math.max(0, (now.getTime() - start.getTime()) / (deadline.getTime() - start.getTime())));
  const time = formatCurrentTime(now);
  const cutoff = mode === "regular" ? "Late after: 9:00 AM" : "Late after: 12:40 PM";
  const color = late ? "#FF453A" : "#34C759";

  return (
    <View style={styles.clockFrame} accessibilityLabel={`Current time ${time}. ${late ? "Absent" : cutoff}`}>
      <View style={[styles.clockProgress, { borderColor: color, opacity: 0.28 + progress * 0.72 }]} />
      <View style={styles.clockContent}>
        <Clock3 size={14} color="#FFFFFF" strokeWidth={2}/>
        <Text style={styles.clockWord}>CLOCK</Text>
        <Text style={styles.clockTime}>{time}</Text>
        <Text style={[styles.clockCutoff, late && { color: "#FFB4AE" }]}>{late ? "Absent" : cutoff}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  clockFrame: {
    width: 150,
    height: 116,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clockProgress: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 28,
    borderWidth: 5,
  },
  clockContent: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  clockWord: {
    color: 'rgba(255,255,255,0.82)',
    fontSize: 10,
    letterSpacing: 1.4,
    fontWeight: '700',
    marginTop: 3,
  },
  clockTime: {
    color: '#FFFFFF',
    fontSize: 18,
    fontFamily: 'monospace',
    fontWeight: '700',
    letterSpacing: -1,
    marginTop: 4,
  },
  clockCutoff: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 10,
    marginTop: 5,
    fontWeight: '600',
  },
});
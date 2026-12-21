import { StyleSheet, Text, View } from 'react-native';
import { Student } from '../../types/student';

interface AvatarProps {
  student: Student;
  small?: boolean;
}

export function Avatar({ student, small = false }: AvatarProps) {
  return (
    <View style={[styles.avatar, small && styles.avatarSmall, { backgroundColor: student.avatar }]}>
      <Text style={[styles.avatarText, { color: student.avatarText }]}>{student.initials}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarSmall: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  avatarText: {
    fontSize: 11,
    fontWeight: '800',
  },
});
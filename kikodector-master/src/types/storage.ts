export interface AttendanceRecord {
  lrn: string;
  name: string;
  gender: 'M' | 'F';
  section?: string; // class id this check-in belongs to (dynamic classes)
  timestamp: string; // ISO format
  time: string; // Display time
  status: 'ON TIME' | 'LATE';
  method: 'face' | 'palm';
  confidence: number;
  verified: boolean;
}

export interface StorageState {
  records: AttendanceRecord[];
  lastUpdated: string | null;
}

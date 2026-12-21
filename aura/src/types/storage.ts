export interface AttendanceRecord {
  lrn: string;
  name: string;
  gender: 'M' | 'F';
  section?: string; // class id this check-in belongs to (dynamic classes)
  timestamp: string; // ISO format
  time: string; // Display time
  status: 'ON TIME' | 'LATE';
  /**
   * How they were verified. 'qr' is not a biometric — it is the phone factor
   * answering an HMAC challenge (see features/biometrics/qr). The column is
   * TEXT and the SF2 export writes it verbatim, so it round-trips unchanged.
   */
  method: 'face' | 'palm' | 'qr' | 'pin';
  confidence: number;
  verified: boolean;
}

export interface StorageState {
  records: AttendanceRecord[];
  lastUpdated: string | null;
}

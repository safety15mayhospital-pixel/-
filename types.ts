export interface ExtractedData {
  fullName: string;
  idNumber: string;
  address: string;
  dateOfBirth: string;
}

export interface AdditionalData {
  jobTitle: string;
  department: string;
  startDate: string;
  employeeId: string;
  insuranceNumber?: string; // Added optional insurance number
}

// Represents a new, unprocessed entry from the Google Form.
export interface PendingSubmission {
  submissionTime: string;
  email: string;
  phone: string;
  idCardLink: string; // The Google Drive link to the ID card image.
}

// A single, unified type for a complete employee record.
export type Employee = ExtractedData & AdditionalData & {
  email: string;
  phone: string;
};

export interface ChatMessage {
  sender: 'user' | 'ai';
  text: string;
}
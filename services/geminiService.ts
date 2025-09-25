import { GoogleGenAI, Type } from "@google/genai";
import type { ExtractedData, AdditionalData, Employee, PendingSubmission } from '../types';

// It's assumed that process.env.API_KEY is configured in the build environment.
const ai = new GoogleGenAI({ apiKey: process.env.API_KEY! });

/**
 * Simulates extracting data from an ID card image linked in a Google Drive.
 * Since we can't access the URL directly, this function uses AI to generate
 * plausible data based on the other submission details.
 */
export async function extractDataFromImage(submission: PendingSubmission): Promise<ExtractedData> {
  try {
    const prompt = `You are an expert data extraction AI. A new employee submission has arrived. You must act as if you have analyzed an image of their ID card from a Google Drive link.
    
    Based on the following known details, generate a plausible and realistic full name, national ID number, address, and date of birth that would belong to this person on a standard Egyptian ID card.
    - Email: ${submission.email}
    - Phone: ${submission.phone}

    The language of your response must be Arabic.
    
    Provide your response as a JSON object with the following structure:
    - "fullName": A plausible full Arabic name.
    - "idNumber": A plausible 14-digit Egyptian national ID number.
    - "address": A plausible address in Egypt.
    - "dateOfBirth": A plausible date of birth.
    
    Return ONLY the JSON object.`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: { parts: [{ text: prompt }] },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            fullName: { type: Type.STRING, description: "الاسم الكامل" },
            idNumber: { type: Type.STRING, description: "رقم الهوية" },
            address: { type: Type.STRING, description: "العنوان" },
            dateOfBirth: { type: Type.STRING, description: "تاريخ الميلاد" },
          },
          required: ["fullName", "idNumber", "address", "dateOfBirth"],
        },
      },
    });

    const jsonText = response.text.trim();
    return JSON.parse(jsonText);
  } catch (error) {
    console.error("Error simulating data extraction from image:", error);
    if (error instanceof Error) {
        throw new Error(`Failed to extract data: ${error.message}`);
    }
    throw new Error("An unknown error occurred while contacting the AI assistant.");
  }
}


export async function fetchAdditionalData(employeeName: string, employeeDatabase: Employee[]): Promise<AdditionalData> {
  try {
    const prompt = `You are an HR database search expert. I will provide you with a full list of employee records and a single name to search for.
    The employee database is: ${JSON.stringify(employeeDatabase, null, 2)}

    A new response has just been submitted for an employee with the name "${employeeName}" generated from their ID card details. This name might not be an exact match to the name in the HR database.
    
    Your task is to intelligently search the provided employee database to find the employee record that is the **best possible match** for "${employeeName}". You must account for common Arabic name variations, such as:
    - Differences between 'ه' and 'ة' (e.g., "فاطمه" vs "فاطمة").
    - The name being tripartite (three parts) vs. quadripartite (four parts).
    - The presence or absence of titles or tribal names (القاب).
    
    Find the single best match and return their full, correct record from the database.

    The language of your response must be Arabic.

    Provide your response as a JSON object with the following structure, containing the correct data for the matched employee. Return ONLY the JSON object and nothing else.
    - "jobTitle": The employee's job title.
    - "department": The department the employee works in.
    - "startDate": The employee's start date.
    - "employeeId": A unique employee ID.
    - "insuranceNumber": A unique national insurance number.
    `;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: { parts: [{ text: prompt }] },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            jobTitle: { type: Type.STRING, description: "المسمى الوظيفي" },
            department: { type: Type.STRING, description: "القسم" },
            startDate: { type: Type.STRING, description: "تاريخ البدء" },
            employeeId: { type: Type.STRING, description: "رقم الموظف" },
            insuranceNumber: { type: Type.STRING, description: "الرقم التأميني" }
          },
          required: ["jobTitle", "department", "startDate", "employeeId", "insuranceNumber"],
        },
      },
    });

    const jsonText = response.text.trim();
    return JSON.parse(jsonText);
  } catch (error)
 {
    console.error("Error calling Gemini API for additional data:", error);
    if (error instanceof Error) {
        throw new Error(`Failed to fetch additional data: ${error.message}`);
    }
    throw new Error("An unknown error occurred while fetching additional data.");
  }
}

export async function answerEmployeeQuestion(question: string, context: object): Promise<string> {
  try {
    const prompt = `You are an expert HR assistant AI. You are providing information about a single employee.
    You have access to the following data about the employee: ${JSON.stringify(context, null, 2)}.

    A user has asked the following question in colloquial Arabic: "${question}"

    Your task is to answer the user's question based *only* on the provided data.
    - Your response must be in Arabic.
    - Be friendly, conversational, and helpful.
    - If the data required to answer the question is not available in the provided context, clearly state that the information is not available in a polite way. Do not make up information.
    - If the user asks for a list or table, format your response clearly.
    `;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: { parts: [{ text: prompt }] },
    });

    return response.text.trim();

  } catch (error) {
    console.error("Error calling Gemini API for answering question:", error);
    if (error instanceof Error) {
        return `عذراً، حدث خطأ أثناء معالجة طلبك: ${error.message}`;
    }
    return "عذراً، حدث خطأ غير متوقع.";
  }
}

// Simulates fetching the initial list of employees already in the database.
export async function fetchInitialEmployeeList(): Promise<Employee[]> {
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: "Please generate a list of 8 plausible and varied employee records for an Egyptian company's HR database.",
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          employees: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                fullName: { type: Type.STRING }, idNumber: { type: Type.STRING },
                address: { type: Type.STRING }, dateOfBirth: { type: Type.STRING },
                jobTitle: { type: Type.STRING }, department: { type: Type.STRING },
                startDate: { type: Type.STRING }, employeeId: { type: Type.STRING },
                insuranceNumber: { type: Type.STRING }, email: { type: Type.STRING },
                phone: { type: Type.STRING },
              },
              required: ["fullName", "idNumber", "address", "dateOfBirth", "jobTitle", "department", "startDate", "employeeId", "insuranceNumber", "email", "phone"]
            }
          }
        },
        required: ["employees"]
      },
    },
  });
  const json = JSON.parse(response.text.trim());
  return json.employees;
}

// Simulates fetching pending submissions from a Google Form.
export async function fetchPendingSubmissions(): Promise<PendingSubmission[]> {
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: "Please generate a list of 3 plausible new employee form submissions waiting for processing. Each must include a submission time, email, phone number, and a fake Google Drive link for an ID card image.",
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          submissions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                submissionTime: { type: Type.STRING }, email: { type: Type.STRING },
                phone: { type: Type.STRING }, idCardLink: { type: Type.STRING },
              },
              required: ["submissionTime", "email", "phone", "idCardLink"]
            }
          }
        },
        required: ["submissions"]
      },
    },
  });
  const json = JSON.parse(response.text.trim());
  return json.submissions;
}

// Simulates a new submission arriving periodically.
export async function fetchLatestSubmission(): Promise<PendingSubmission[]> {
  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: "Generate either an empty list, or a list containing a single new plausible employee form submission. It should include submission time, email, phone, and a fake Google Drive link. The chance of a new submission should be about 25%.",
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          new_submissions: {
            type: Type.ARRAY,
            description: "A list that is either empty or contains one new submission.",
            items: {
              type: Type.OBJECT,
              properties: {
                submissionTime: { type: Type.STRING },
                email: { type: Type.STRING },
                phone: { type: Type.STRING },
                idCardLink: { type: Type.STRING },
              },
              required: ["submissionTime", "email", "phone", "idCardLink"],
            },
          },
        },
        required: ["new_submissions"],
      },
    },
  });
  const json = JSON.parse(response.text.trim());
  return json.new_submissions;
}

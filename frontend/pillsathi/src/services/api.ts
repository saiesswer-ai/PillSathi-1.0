import axios from 'axios';
import { DEMO_CONFIG, isRuntimeDemoModeEnabled } from '@/src/config/demoConfig';
import {
  ApiServiceError,
  parseApiError,
  validateAudioGuidanceResponse,
  validateCaregiverOverviewResponse,
  validateHealthCheckResponse,
  validatePrescriptionRecord,
  validateTranslatedPlanResponse,
  validateUploadPrescriptionResponse,
} from '@/src/lib/validation';
import {
  AudioGuidanceResponse,
  CaregiverOverviewResponse,
  GenerateAudioRequest,
  HealthCheckResponse,
  LanguageCode,
  MedicationItem,
  PrescriptionRecord,
  TranslatedPlanResponse,
  UploadPrescriptionRequest,
  UploadPrescriptionResponse,
  VerificationConfirmRequest,
  isPrescriptionApproved,
} from '@/src/types/prescription';
import {
  DEMO_SYNTHETIC_PRESCRIPTION,
  INITIAL_CAREGIVER_PATIENTS,
  INITIAL_PRESCRIPTIONS,
  SAMPLE_RX_IMAGE_DISCHARGE,
  SAMPLE_RX_IMAGE_HANDWRITTEN,
} from '@/src/data/mockPrescriptions';
import {
  getLanguageOption,
  getLocalizedMedicationContent,
} from '@/src/data/translations';

/**
 * Single typed Axios API client configured via VITE_API_BASE_URL.
 * Exact planned FastAPI routes:
 *  - GET   /api/health
 *  - GET   /api/caregiver/overview
 *  - GET   /api/prescriptions
 *  - POST  /api/prescriptions/upload
 *  - POST  /api/prescriptions/{id}/extract
 *  - GET   /api/prescriptions/{id}
 *  - PATCH /api/prescriptions/{id}/language
 *  - POST  /api/prescriptions/{id}/verify
 *  - POST  /api/prescriptions/{id}/translate
 *  - POST  /api/prescriptions/{id}/audio
 *  - GET   /api/prescriptions/{id}/plan
 *
 * No Gemini, Sarvam, or ElevenLabs API keys are ever referenced in frontend code.
 */
export const apiClient = axios.create({
  baseURL: DEMO_CONFIG.apiBaseUrl,
  timeout: 45000,
  headers: {
    'Content-Type': 'application/json',
  },
});

export interface ApiCallOptions {
  forceDemo?: boolean;
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// In-memory demo store for explicit demo mode uploads before verification
const demoUploadRegistry = new Map<string, UploadPrescriptionRequest>();

// Client-side audio response cache + in-flight request deduplication
const audioResponseCache = new Map<string, AudioGuidanceResponse>();
const inFlightAudioRequests = new Map<string, Promise<AudioGuidanceResponse>>();

function buildMedicationFingerprint(record?: PrescriptionRecord): string {
  if (!record) return 'no-record';
  return JSON.stringify({
    verifiedAt: record.verifiedAt || '',
    meds: record.medications.map((m) => ({
      id: m.id,
      name: m.medicineName,
      strength: m.strength,
      dosage: m.dosage,
      frequency: m.frequency,
      food: m.foodInstruction,
      days: m.durationDays,
      special: m.specialInstructions,
      schedule: m.schedule,
      localizedScripts: Object.fromEntries(
        Object.entries(m.localized || {}).map(([lang, content]) => [
          lang,
          content?.spokenScript || '',
        ])
      ),
    })),
  });
}

function decodeBase64Utf8Header(
  encoded: string | null | undefined,
  fallback: string
): string {
  if (!encoded) return fallback;
  try {
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes) || fallback;
  } catch {
    return fallback;
  }
}

async function blobToDataUrl(blob: Blob, fallbackMime = 'audio/wav'): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  const mime = (blob.type || fallbackMime).split(';')[0].trim() || fallbackMime;
  return `data:${mime};base64,${btoa(binary)}`;
}

function normalizeAudioUrlString(rawAudio: string): string {
  const trimmed = rawAudio.trim();
  if (!trimmed) return trimmed;
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  return `data:audio/wav;base64,${trimmed.replace(/\s+/g, '')}`;
}

export function clearAudioCacheForPrescription(prescriptionId: string): void {
  const prefix = `${prescriptionId}::`;
  for (const key of audioResponseCache.keys()) {
    if (key.startsWith(prefix)) {
      audioResponseCache.delete(key);
    }
  }
}

/**
 * 1. Health Check — GET /api/health
 */
export async function checkHealth(): Promise<HealthCheckResponse> {
  if (!isRuntimeDemoModeEnabled()) {
    try {
      const response = await apiClient.get<unknown>('/api/health');
      return validateHealthCheckResponse(response.data);
    } catch (error) {
      throw parseApiError(error);
    }
  }

  await delay(80);
  return {
    status: 'ok',
    service: 'pillsathi-demo-mode',
    mode: 'demo',
    timestamp: new Date().toISOString(),
    repository: 'synthetic_demo',
    providers: {
      vision: 'synthetic_demo',
      translation: 'synthetic_demo',
      voice: 'placeholder',
    },
  };
}

/**
 * 1b. Caregiver Overview — GET /api/caregiver/overview
 */
export async function fetchCaregiverOverview(): Promise<CaregiverOverviewResponse> {
  if (!isRuntimeDemoModeEnabled()) {
    try {
      const response = await apiClient.get<unknown>('/api/caregiver/overview');
      return validateCaregiverOverviewResponse(response.data);
    } catch (error) {
      throw parseApiError(error);
    }
  }

  await delay(120);
  return {
    patients: structuredClone(INITIAL_CAREGIVER_PATIENTS),
    prescriptions: [
      ...structuredClone(INITIAL_PRESCRIPTIONS),
      structuredClone(DEMO_SYNTHETIC_PRESCRIPTION),
    ],
  };
}

/**
 * 1c. Update Preferred Language — PATCH /api/prescriptions/{id}/language
 */
export async function updatePrescriptionLanguage(
  prescriptionId: string,
  language: LanguageCode
): Promise<PrescriptionRecord> {
  clearAudioCacheForPrescription(prescriptionId);
  if (!isRuntimeDemoModeEnabled()) {
    try {
      const response = await apiClient.patch<unknown>(
        `/api/prescriptions/${encodeURIComponent(prescriptionId)}/language`,
        { language }
      );
      return validatePrescriptionRecord(response.data);
    } catch (error) {
      throw parseApiError(error);
    }
  }

  await delay(80);
  const found = [...INITIAL_PRESCRIPTIONS, DEMO_SYNTHETIC_PRESCRIPTION].find(
    (rx) => rx.id === prescriptionId
  );
  if (!found) {
    throw new ApiServiceError(`Prescription "${prescriptionId}" not found.`, {
      statusCode: 404,
    });
  }
  return { ...structuredClone(found), preferredLanguage: language };
}

/**
 * 2. Prescription Upload — POST /api/prescriptions/upload
 */
export async function uploadPrescription(
  payload: UploadPrescriptionRequest,
  onProgress?: (percent: number) => void
): Promise<UploadPrescriptionResponse> {
  if (!isRuntimeDemoModeEnabled()) {
    try {
      const formData = new FormData();
      if (payload.file) {
        formData.append('file', payload.file);
      }
      formData.append('file_name', payload.fileName);
      formData.append('preferred_language', payload.preferredLanguage);
      if (payload.patientName?.trim()) {
        formData.append('patient_name', payload.patientName.trim());
      }
      if (payload.sampleKey) {
        formData.append('sample_key', payload.sampleKey);
      }

      const response = await apiClient.post<unknown>(
        '/api/prescriptions/upload',
        formData,
        {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (evt) => {
            if (evt.total && onProgress) {
              onProgress(Math.round((evt.loaded / evt.total) * 100));
            }
          },
        }
      );

      return validateUploadPrescriptionResponse(response.data);
    } catch (error) {
      throw parseApiError(error);
    }
  }

  // Explicit demo mode upload simulation
  for (const pct of [25, 60, 100]) {
    await delay(140);
    onProgress?.(pct);
  }

  const id = `rx-upload-${Date.now().toString().slice(-5)}`;
  demoUploadRegistry.set(id, payload);

  return {
    id,
    fileName: payload.fileName,
    imageUrl: payload.previewUrl,
    preferredLanguage: payload.preferredLanguage,
    patientName: payload.patientName,
    verified: false,
    status: 'pending_verification',
    sampleKey: payload.sampleKey,
  };
}

/**
 * 3. Prescription Extraction — POST /api/prescriptions/{id}/extract
 */
export async function extractPrescription(
  prescriptionId: string
): Promise<PrescriptionRecord> {
  if (!isRuntimeDemoModeEnabled()) {
    try {
      const response = await apiClient.post<unknown>(
        `/api/prescriptions/${encodeURIComponent(prescriptionId)}/extract`
      );
      const validated = validatePrescriptionRecord(response.data);
      if (validated.verified || validated.status === 'verified') {
        throw new ApiServiceError(
          'Safety contract violation: extracted prescription must start pending verification.'
        );
      }
      return validated;
    } catch (error) {
      throw parseApiError(error);
    }
  }

  // Explicit demo mode extraction simulation
  await delay(420);
  const uploadPayload = demoUploadRegistry.get(prescriptionId);
  const fileName = uploadPayload?.fileName || 'Sample_Prescription.jpg';
  const isDischarge =
    uploadPayload?.sampleKey === 'rx_discharge' ||
    fileName.toLowerCase().includes('discharge');

  const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');

  if (isDischarge) {
    return {
      id: prescriptionId,
      patientId: 'pat-new',
      patientName:
        uploadPayload?.patientName?.trim() || 'Uploaded Patient Record',
      patientAge: 62,
      preferredLanguage: uploadPayload?.preferredLanguage || 'ta',
      prescribedBy: 'Dr. Emily R. Hayes',
      clinicName: 'Cityside Community Hospital',
      prescriptionDate: new Date().toISOString().slice(0, 10),
      uploadedAt: nowStr,
      imageUrl: uploadPayload?.previewUrl || SAMPLE_RX_IMAGE_DISCHARGE,
      imageLabel: fileName,
      verified: false,
      status: 'pending_verification',
      medications: [
        {
          id: `${prescriptionId}-med-1`,
          medicineName: 'Amoxicillin',
          strength: '500 mg',
          dosage: '1 capsule',
          frequency: 'Every 8 hours (3 times daily)',
          timing: 'Morning, Afternoon, Night',
          schedule: {
            morning: { enabled: true, pillCount: 1, label: '1 capsule' },
            afternoon: { enabled: true, pillCount: 1, label: '1 capsule' },
            night: { enabled: true, pillCount: 1, label: '1 capsule' },
          },
          foodInstruction: 'unspecified',
          durationDays: 7,
          specialInstructions: 'Complete full course of antibiotics.',
          pillShape: 'capsule',
          pillColor: '#FCA5A5',
          uncertainty: {
            medicineName: { level: 'high' },
            strength: { level: 'high' },
            dosage: { level: 'high' },
            frequency: { level: 'high' },
            timing: { level: 'high' },
            foodInstruction: {
              level: 'uncertain',
              note: 'Food instruction was not printed. Pharmacist review required.',
            },
            durationDays: { level: 'high' },
          },
          localized: {},
        },
        {
          id: `${prescriptionId}-med-2`,
          medicineName: 'Paracetamol',
          strength: '650 mg',
          dosage: '1 tablet',
          frequency: 'Every 4–6 hours as needed',
          timing: 'As needed for fever or pain',
          schedule: {
            morning: { enabled: false, pillCount: 0, label: '' },
            afternoon: { enabled: false, pillCount: 0, label: '' },
            night: { enabled: false, pillCount: 0, label: '' },
          },
          foodInstruction: 'after_food',
          durationDays: null,
          specialInstructions: 'Maximum 4 grams in 24 hours.',
          pillShape: 'oval',
          pillColor: '#FFFFFF',
          uncertainty: {
            medicineName: { level: 'high' },
            strength: { level: 'high' },
            dosage: { level: 'high' },
            frequency: {
              level: 'uncertain',
              note: 'As-needed schedule. Confirm fixed vs. symptom-based timing.',
            },
            timing: {
              level: 'missing',
              note: 'No fixed time of day stated. Do not invent morning/night schedule.',
            },
            foodInstruction: { level: 'high' },
            durationDays: {
              level: 'missing',
              note: 'Duration omitted on original prescription.',
            },
          },
          localized: {},
        },
      ],
    };
  }

  return {
    id: prescriptionId,
    patientId: 'pat-new',
    patientName:
      uploadPayload?.patientName?.trim() || 'Uploaded Patient Record',
    patientAge: 64,
    preferredLanguage: uploadPayload?.preferredLanguage || 'ta',
    prescribedBy: 'Dr. Elizabeth Harper, MD',
    clinicName: 'Oakwood Medical Clinic',
    prescriptionDate: new Date().toISOString().slice(0, 10),
    uploadedAt: nowStr,
    imageUrl: uploadPayload?.previewUrl || SAMPLE_RX_IMAGE_HANDWRITTEN,
    imageLabel: fileName,
    verified: false,
    status: 'pending_verification',
    medications: structuredClone(DEMO_SYNTHETIC_PRESCRIPTION.medications).map(
      (med, idx) => ({
        ...med,
        id: `${prescriptionId}-med-${idx + 1}`,
      })
    ),
  };
}

/**
 * 4. Fetch Prescription — GET /api/prescriptions/{id}
 */
export async function fetchPrescription(
  prescriptionId: string
): Promise<PrescriptionRecord> {
  if (!isRuntimeDemoModeEnabled()) {
    try {
      const response = await apiClient.get<unknown>(
        `/api/prescriptions/${encodeURIComponent(prescriptionId)}`
      );
      return validatePrescriptionRecord(response.data);
    } catch (error) {
      throw parseApiError(error);
    }
  }

  await delay(140);
  const all = [...INITIAL_PRESCRIPTIONS, DEMO_SYNTHETIC_PRESCRIPTION];
  const found = all.find((rx) => rx.id === prescriptionId);
  if (!found) {
    throw new ApiServiceError(`Prescription "${prescriptionId}" not found.`, {
      statusCode: 404,
    });
  }
  return structuredClone(found);
}

/**
 * 5. Save Verification — POST /api/prescriptions/{id}/verify
 */
export async function verifyPrescription(
  prescriptionId: string,
  payload: VerificationConfirmRequest,
  demoBaseRecord?: PrescriptionRecord,
  options?: ApiCallOptions
): Promise<PrescriptionRecord> {
  if (!payload.confirmed) {
    throw new ApiServiceError(
      'Explicit human confirmation is required before marking a prescription as verified.',
      { statusCode: 400 }
    );
  }

  if (!isRuntimeDemoModeEnabled() && !options?.forceDemo) {
    try {
      const response = await apiClient.post<unknown>(
        `/api/prescriptions/${encodeURIComponent(prescriptionId)}/verify`,
        payload
      );
      clearAudioCacheForPrescription(prescriptionId);
      return validatePrescriptionRecord(response.data);
    } catch (error) {
      throw parseApiError(error);
    }
  }

  await delay(300);
  const base =
    demoBaseRecord ||
    [...INITIAL_PRESCRIPTIONS, DEMO_SYNTHETIC_PRESCRIPTION].find(
      (rx) => rx.id === prescriptionId
    );

  if (!base) {
    throw new ApiServiceError(`Prescription "${prescriptionId}" not found.`, {
      statusCode: 404,
    });
  }

  const resolvedMeds: MedicationItem[] = payload.medications.map((med) => ({
    ...med,
    uncertainty: {
      medicineName: { level: 'high' },
      strength: { level: 'high' },
      dosage: { level: 'high' },
      frequency: { level: 'high' },
      timing: { level: 'high' },
      foodInstruction: { level: 'high' },
      durationDays: med.durationDays
        ? { level: 'high' }
        : {
            level: 'missing',
            note: 'As needed / clinician confirmed open duration',
          },
    },
  }));

  return {
    ...base,
    verified: true,
    status: 'verified',
    verifiedBy: payload.verifiedBy.trim() || 'Clinical Reviewer',
    verifiedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
    reviewerNotes: payload.reviewerNotes.trim(),
    medications: resolvedMeds,
  };
}

/**
 * 6. Translate Verified Instructions — POST /api/prescriptions/{id}/translate
 */
export async function translatePrescription(
  prescriptionId: string,
  language: LanguageCode,
  demoRecord?: PrescriptionRecord,
  options?: ApiCallOptions
): Promise<TranslatedPlanResponse> {
  if (!isRuntimeDemoModeEnabled() && !options?.forceDemo) {
    try {
      const response = await apiClient.post<unknown>(
        `/api/prescriptions/${encodeURIComponent(prescriptionId)}/translate`,
        { language }
      );
      clearAudioCacheForPrescription(prescriptionId);
      return validateTranslatedPlanResponse(response.data);
    } catch (error) {
      throw parseApiError(error);
    }
  }

  await delay(160);
  const target =
    demoRecord ||
    [...INITIAL_PRESCRIPTIONS, DEMO_SYNTHETIC_PRESCRIPTION].find(
      (rx) => rx.id === prescriptionId
    );

  if (!target) {
    throw new ApiServiceError(`Prescription "${prescriptionId}" not found.`, {
      statusCode: 404,
    });
  }

  if (!isPrescriptionApproved(target)) {
    throw new ApiServiceError(
      'Only verified prescriptions (verified=true, status="verified") can be translated into a patient plan.',
      { statusCode: 403 }
    );
  }

  const translatedMeds = target.medications.map((med) => ({
    ...med,
    localized: {
      ...med.localized,
      [language]: getLocalizedMedicationContent(med, language),
    },
  }));

  return {
    prescriptionId: target.id,
    language,
    verified: target.verified,
    status: target.status,
    medications: translatedMeds,
  };
}

/**
 * 7. Generate Audio — POST /api/prescriptions/{id}/audio
 */
export async function generateAudio(
  prescriptionId: string,
  payload: GenerateAudioRequest,
  demoRecord?: PrescriptionRecord,
  options?: ApiCallOptions
): Promise<AudioGuidanceResponse> {
  const resolvedLanguageCode =
    payload.languageCode || getLanguageOption(payload.language).bcp47;
  const requestBody: GenerateAudioRequest = {
    language: payload.language,
    languageCode: resolvedLanguageCode,
    ...(payload.medicationId ? { medicationId: payload.medicationId } : {}),
    ...(payload.text?.trim() ? { text: payload.text.trim() } : {}),
  };

  if (!isRuntimeDemoModeEnabled() && !options?.forceDemo) {
    const cacheKey = `${prescriptionId}::${payload.medicationId || 'full'}::${payload.language}::${resolvedLanguageCode}::${buildMedicationFingerprint(demoRecord)}::${requestBody.text || ''}`;

    const cached = audioResponseCache.get(cacheKey);
    if (cached && cached.audioUrl && !cached.isPlaceholderAudio) {
      return { ...cached, cached: true };
    }

    const existingPromise = inFlightAudioRequests.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }

    const requestPromise = (async () => {
      try {
        const response = await apiClient.post<Blob>(
          `/api/prescriptions/${encodeURIComponent(prescriptionId)}/audio`,
          requestBody,
          { responseType: 'blob' }
        );
        const responseBlob = response.data;
        const headerContentType = String(
          response.headers['content-type'] || responseBlob?.type || ''
        ).toLowerCase();

        let validated: AudioGuidanceResponse;

        if (headerContentType.startsWith('audio/')) {
          if (!responseBlob || responseBlob.size === 0) {
            throw new ApiServiceError(
              'Audio generation returned an empty audio stream.',
              { statusCode: 502 }
            );
          }
          const mimeType = headerContentType.split(';')[0].trim();
          const requestIdHeader =
            typeof response.headers['x-audio-request-id'] === 'string'
              ? response.headers['x-audio-request-id']
              : undefined;
          const transcript = decodeBase64Utf8Header(
            typeof response.headers['x-audio-transcript-base64'] === 'string'
              ? response.headers['x-audio-transcript-base64']
              : undefined,
            requestBody.text || ''
          );
          console.info('[PillSathi Audio] Received binary audio response', {
            contentType: mimeType,
            size: responseBlob.size,
            language: payload.language,
            requestId: requestIdHeader,
          });
          const dataUrl = await blobToDataUrl(responseBlob, mimeType);
          validated = {
            prescriptionId,
            medicationId: payload.medicationId,
            language: payload.language,
            languageCode:
              (typeof response.headers['x-audio-language-code'] === 'string' &&
                response.headers['x-audio-language-code']) ||
              resolvedLanguageCode,
            transcript,
            audioUrl: dataUrl,
            isPlaceholderAudio: false,
            requestId: requestIdHeader,
            success: true,
          };
        } else {
          const rawText = await responseBlob.text();
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(rawText);
          } catch {
            throw new ApiServiceError(
              'Audio endpoint returned an unreadable non-JSON response.',
              { statusCode: 502 }
            );
          }

          if (
            parsedJson &&
            typeof parsedJson === 'object' &&
            !Array.isArray(parsedJson) &&
            !('audioUrl' in parsedJson) &&
            'audios' in parsedJson &&
            Array.isArray((parsedJson as { audios?: unknown }).audios)
          ) {
            const rawRecord = parsedJson as {
              audios: unknown[];
              request_id?: string;
            };
            const firstAudio =
              typeof rawRecord.audios[0] === 'string' ? rawRecord.audios[0] : '';
            if (!firstAudio.trim()) {
              throw new ApiServiceError(
                'Audio endpoint returned an empty audio payload.',
                { statusCode: 502 }
              );
            }
            validated = {
              prescriptionId,
              medicationId: payload.medicationId,
              language: payload.language,
              languageCode: resolvedLanguageCode,
              transcript: requestBody.text || '',
              audioUrl: normalizeAudioUrlString(firstAudio),
              isPlaceholderAudio: false,
              requestId: rawRecord.request_id,
              success: true,
            };
          } else {
            validated = validateAudioGuidanceResponse(parsedJson);
            if (validated.audioUrl) {
              validated = {
                ...validated,
                audioUrl: normalizeAudioUrlString(validated.audioUrl),
              };
            }
          }

          console.info('[PillSathi Audio] Received JSON audio response', {
            provider: validated.provider,
            requestId: validated.requestId,
            language: validated.language,
            cached: validated.cached,
            hasAudioUrl: Boolean(validated.audioUrl),
          });
        }

        if (validated.isPlaceholderAudio || (!validated.audioUrl && !validated.streamUrl)) {
          throw new ApiServiceError(
            'Audio generation did not return a real playable audio stream. Please try again.',
            { statusCode: 503 }
          );
        }
        if (validated.audioUrl) {
          audioResponseCache.set(cacheKey, validated);
        }
        return validated;
      } catch (error) {
        if (
          axios.isAxiosError(error) &&
          error.response &&
          error.response.data instanceof Blob
        ) {
          try {
            const errText = await error.response.data.text();
            error.response.data = JSON.parse(errText) as unknown;
          } catch {
            // Leave raw data as-is if not JSON
          }
        }
        throw parseApiError(error);
      } finally {
        inFlightAudioRequests.delete(cacheKey);
      }
    })();

    inFlightAudioRequests.set(cacheKey, requestPromise);
    return requestPromise;
  }

  await delay(150);
  const target =
    demoRecord ||
    [...INITIAL_PRESCRIPTIONS, DEMO_SYNTHETIC_PRESCRIPTION].find(
      (rx) => rx.id === prescriptionId
    );

  if (!target) {
    throw new ApiServiceError(`Prescription "${prescriptionId}" not found.`, {
      statusCode: 404,
    });
  }

  if (!isPrescriptionApproved(target)) {
    throw new ApiServiceError(
      'Audio guidance can only be generated for verified medication plans.',
      { statusCode: 403 }
    );
  }

  const transcript =
    payload.text ||
    (payload.medicationId
      ? (() => {
          const med = target.medications.find(
            (m) => m.id === payload.medicationId
          );
          return med ? buildSpokenSentence(med, payload.language) : '';
        })()
      : target.medications
          .map(
            (m, idx) => `${idx + 1}. ${buildSpokenSentence(m, payload.language)}`
          )
          .join(' '));

  return {
    prescriptionId,
    medicationId: payload.medicationId,
    language: payload.language,
    languageCode: resolvedLanguageCode,
    transcript,
    audioUrl: null,
    isPlaceholderAudio: true,
  };
}

/**
 * 7b. Stream Audio — POST /api/prescriptions/{id}/audio/stream
 */
export async function streamAudioGuidance(
  prescriptionId: string,
  payload: GenerateAudioRequest
): Promise<{ blobUrl: string; transcript: string; languageCode: string }> {
  const resolvedLanguageCode =
    payload.languageCode || getLanguageOption(payload.language).bcp47;
  const baseUrl = DEMO_CONFIG.apiBaseUrl.replace(/\/$/, '');
  const response = await fetch(
    `${baseUrl}/api/prescriptions/${encodeURIComponent(prescriptionId)}/audio/stream`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: payload.language,
        languageCode: resolvedLanguageCode,
        ...(payload.medicationId ? { medicationId: payload.medicationId } : {}),
        ...(payload.text?.trim() ? { text: payload.text.trim() } : {}),
      }),
    }
  );

  if (!response.ok) {
    let message = `Audio stream failed with HTTP ${response.status}`;
    try {
      const errBody = (await response.json()) as { detail?: string };
      if (typeof errBody?.detail === 'string' && errBody.detail) {
        message = errBody.detail;
      }
    } catch {
      // ignore non-JSON error body
    }
    throw new ApiServiceError(message, { statusCode: response.status });
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().startsWith('audio/')) {
    throw new ApiServiceError('Audio stream endpoint returned non-audio content.', {
      statusCode: 502,
    });
  }

  const blob = await response.blob();
  if (!blob.size) {
    throw new ApiServiceError('Audio stream returned empty audio bytes.', {
      statusCode: 502,
    });
  }

  console.info('[PillSathi Audio] Streamed audio Blob received', {
    mimeType: blob.type || contentType,
    size: blob.size,
    language: payload.language,
    requestId: response.headers.get('x-audio-request-id') || undefined,
  });

  const transcript = decodeBase64Utf8Header(
    response.headers.get('x-audio-transcript-base64'),
    payload.text || ''
  );

  return {
    blobUrl: URL.createObjectURL(blob),
    transcript,
    languageCode:
      response.headers.get('x-audio-language-code') || resolvedLanguageCode,
  };
}

/**
 * 8. Fetch Patient Medication Plan — GET /api/prescriptions/{id}/plan
 */
export async function fetchPatientMedicationPlan(
  prescriptionId: string,
  demoRecord?: PrescriptionRecord,
  options?: ApiCallOptions
): Promise<PrescriptionRecord> {
  if (!isRuntimeDemoModeEnabled() && !options?.forceDemo) {
    try {
      const response = await apiClient.get<unknown>(
        `/api/prescriptions/${encodeURIComponent(prescriptionId)}/plan`
      );
      const validated = validatePrescriptionRecord(response.data);
      if (!isPrescriptionApproved(validated)) {
        throw new ApiServiceError(
          'Patient medication plan requires verified=true and status="verified".',
          { statusCode: 403 }
        );
      }
      return validated;
    } catch (error) {
      throw parseApiError(error);
    }
  }

  await delay(140);
  const target =
    demoRecord ||
    [...INITIAL_PRESCRIPTIONS, DEMO_SYNTHETIC_PRESCRIPTION].find(
      (rx) => rx.id === prescriptionId
    );

  if (!target) {
    throw new ApiServiceError(`Prescription "${prescriptionId}" not found.`, {
      statusCode: 404,
    });
  }

  if (!isPrescriptionApproved(target)) {
    throw new ApiServiceError(
      'Medication plan requires verified=true and status="verified".',
      { statusCode: 403 }
    );
  }

  return target;
}

export function buildSpokenSentence(
  med: MedicationItem,
  language: LanguageCode
): string {
  return getLocalizedMedicationContent(med, language).spokenScript;
}

export interface SendDailyGuideEmailResponse {
  sent: boolean;
  emailId: string;
  to: string;
  subject: string;
  medicineCount: number;
  dailyGuideUrl: string;
}

/**
 * 9. Send Daily Guide Morning Reminder Email — POST /api/prescriptions/{id}/send-daily-guide-email
 */
export async function sendDailyGuideEmail(
  prescriptionId: string,
  options?: {
    toEmail?: string;
    dailyGuideUrl?: string;
    prescription?: PrescriptionRecord;
  }
): Promise<SendDailyGuideEmailResponse> {
  try {
    const response = await apiClient.post<SendDailyGuideEmailResponse>(
      `/api/prescriptions/${encodeURIComponent(prescriptionId)}/send-daily-guide-email`,
      {
        ...(options?.toEmail ? { toEmail: options.toEmail } : {}),
        ...(options?.dailyGuideUrl ? { dailyGuideUrl: options.dailyGuideUrl } : {}),
        ...(options?.prescription ? { prescription: options.prescription } : {}),
      }
    );
    return response.data;
  } catch (error) {
    throw parseApiError(error);
  }
}

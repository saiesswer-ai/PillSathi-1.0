import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Languages,
  Loader2,
  Lock,
  Mail,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sun,
  SunDim,
  Utensils,
  XCircle,
} from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { Progress } from '@/src/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/src/components/ui/select';
import { VerificationBadge } from '@/src/components/shared/VerificationBadge';
import { AudioPlayerButton } from '@/src/components/shared/AudioPlayerButton';
import {
  PATIENT_PLAN_TRANSLATIONS,
  SUPPORTED_LANGUAGES,
  getLanguageOption,
  getLocalizedMedicationContent,
} from '@/src/data/translations';
import { usePrescriptions } from '@/src/context/PrescriptionContext';
import {
  fetchPatientMedicationPlan,
  fetchPrescription,
  generateAudio,
  sendDailyGuideEmail,
  translatePrescription,
} from '@/src/services/api';
import { parseApiError } from '@/src/lib/validation';
import { cn } from '@/src/lib/utils';
import {
  LanguageCode,
  MedicationItem,
  PrescriptionRecord,
  TimeSlotKey,
  isPrescriptionApproved,
} from '@/src/types/prescription';

type MedIntakeStatus = 'pending' | 'taken' | 'missed';

const STORAGE_KEY_PREFIX = 'pillsathi_daily_guide_';
const EMAIL_SENT_KEY_PREFIX = 'pillsathi_daily_email_sent_';
const inFlightDailyEmails = new Set<string>();

function loadDailyStatus(prescriptionId: string): Record<string, MedIntakeStatus> {
  if (typeof window === 'undefined' || !prescriptionId) return {};
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${prescriptionId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveDailyStatus(
  prescriptionId: string,
  statusMap: Record<string, MedIntakeStatus>
): void {
  if (typeof window === 'undefined' || !prescriptionId) return;
  try {
    window.localStorage.setItem(
      `${STORAGE_KEY_PREFIX}${prescriptionId}`,
      JSON.stringify(statusMap)
    );
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function getActiveTimeSlots(
  med: MedicationItem,
  labels: Record<TimeSlotKey, string>
): Array<{ key: TimeSlotKey; label: string; pillCount: number }> {
  const slots: TimeSlotKey[] = ['morning', 'afternoon', 'night'];
  return slots
    .filter((slot) => med.schedule[slot]?.enabled)
    .map((slot) => ({
      key: slot,
      label: labels[slot],
      pillCount: med.schedule[slot].pillCount || 1,
    }));
}

function SlotIcon({ slot }: { slot: TimeSlotKey }) {
  if (slot === 'morning') {
    return <Sun className="h-4 w-4 text-[#D97706]" aria-hidden="true" />;
  }
  if (slot === 'afternoon') {
    return <SunDim className="h-4 w-4 text-[#0D7377]" aria-hidden="true" />;
  }
  return <Moon className="h-4 w-4 text-[#1E3A8A]" aria-hidden="true" />;
}

export function DailyGuidePage() {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();
  const {
    prescriptions,
    activePrescriptionId,
    addOrUpdatePrescription,
    updateLanguagePreference,
    isDemoMode,
    isLoadingOverview,
  } = usePrescriptions();

  const defaultVerified =
    prescriptions.find((p) => isPrescriptionApproved(p)) || prescriptions[0];
  const contextRecord =
    (id
      ? prescriptions.find((p) => p.id === id)
      : prescriptions.find((p) => p.id === activePrescriptionId)) ||
    defaultVerified;

  const targetId = id || contextRecord?.id;

  const [record, setRecord] = useState<PrescriptionRecord | undefined>(
    contextRecord
  );
  const [selectedLang, setSelectedLang] = useState<LanguageCode>(
    contextRecord?.preferredLanguage || 'ta'
  );
  const [statusMap, setStatusMap] = useState<Record<string, MedIntakeStatus>>(
    () => (contextRecord?.id ? loadDailyStatus(contextRecord.id) : {})
  );
  const [isLoadingPlan, setIsLoadingPlan] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [pendingLanguage, setPendingLanguage] = useState<LanguageCode | null>(
    null
  );
  const [reloadTick, setReloadTick] = useState(0);
  const [emailStatus, setEmailStatus] = useState<
    'idle' | 'sending' | 'sent' | 'error'
  >('idle');
  const [emailRecipient, setEmailRecipient] = useState<string>('');
  const [emailError, setEmailError] = useState<string | null>(null);

  useEffect(() => {
    if (isDemoMode) {
      setRecord(contextRecord);
      if (contextRecord) {
        setSelectedLang(contextRecord.preferredLanguage);
        setStatusMap(loadDailyStatus(contextRecord.id));
      }
      setApiError(null);
      setIsLoadingPlan(false);
      return;
    }
  }, [isDemoMode, contextRecord]);

  useEffect(() => {
    if (isDemoMode || !targetId) {
      if (!isDemoMode && !isLoadingOverview && !targetId) {
        setRecord(undefined);
      }
      return;
    }

    let cancelled = false;
    setIsLoadingPlan(true);
    setApiError(null);
    setTranslateError(null);

    fetchPatientMedicationPlan(targetId)
      .then((planRecord) => {
        if (cancelled) return;
        setRecord(planRecord);
        setSelectedLang(planRecord.preferredLanguage);
        setStatusMap(loadDailyStatus(planRecord.id));
        addOrUpdatePrescription(planRecord);
      })
      .catch(async (err) => {
        if (cancelled) return;
        const parsed = parseApiError(err);
        if (parsed.statusCode === 403) {
          try {
            const unverified = await fetchPrescription(targetId);
            if (!cancelled) {
              setRecord(unverified);
              addOrUpdatePrescription(unverified);
              setApiError(null);
              return;
            }
          } catch {
            // Fall through to show error card
          }
        }
        if (!cancelled) {
          setApiError(parsed.message);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingPlan(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isDemoMode, targetId, isLoadingOverview, reloadTick]);

  const triggerDailyGuideEmail = async (
    targetRecord: PrescriptionRecord,
    force = false
  ) => {
    const rxId = targetRecord.id;
    const sentStorageKey = `${EMAIL_SENT_KEY_PREFIX}${rxId}`;
    if (!force && typeof window !== 'undefined') {
      try {
        const cachedRecipient = window.sessionStorage.getItem(sentStorageKey);
        if (cachedRecipient) {
          setEmailRecipient(cachedRecipient);
          setEmailStatus('sent');
          setEmailError(null);
          return;
        }
      } catch {
        // Ignore sessionStorage errors
      }
    }

    if (inFlightDailyEmails.has(rxId)) return;
    inFlightDailyEmails.add(rxId);
    setEmailStatus('sending');
    setEmailError(null);

    try {
      const dailyGuideUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/daily-guide/${rxId}`
          : undefined;
      const res = await sendDailyGuideEmail(rxId, {
        dailyGuideUrl,
        prescription: targetRecord,
      });
      setEmailRecipient(res.to);
      setEmailStatus('sent');
      if (typeof window !== 'undefined') {
        try {
          window.sessionStorage.setItem(sentStorageKey, res.to);
        } catch {
          // Ignore sessionStorage errors
        }
      }
    } catch (err) {
      setEmailStatus('error');
      setEmailError(parseApiError(err).message);
    } finally {
      inFlightDailyEmails.delete(rxId);
    }
  };

  useEffect(() => {
    if (!record || !isPrescriptionApproved(record)) return;
    void triggerDailyGuideEmail(record, false);
  }, [record?.id, record?.verified, record?.status]);

  if (isLoadingPlan || (!isDemoMode && !id && isLoadingOverview)) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 flex flex-col items-center gap-3 text-center">
        <Loader2
          className="h-8 w-8 animate-spin text-[#0D7377]"
          aria-hidden="true"
        />
        <p className="text-base font-medium text-[#0F2744]">
          Loading your daily guide...
        </p>
      </div>
    );
  }

  if (apiError && !isDemoMode) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <Card className="border-[#FECACA] bg-[#FEF2F2]">
          <CardContent className="p-8 space-y-4">
            <div className="flex items-start gap-3">
              <AlertCircle
                className="mt-0.5 h-6 w-6 shrink-0 text-[#B91C1C]"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h1 className="font-display text-xl font-bold text-[#B91C1C]">
                  Daily Guide Unavailable
                </h1>
                <p className="text-sm text-[#0F2744]">{apiError}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <Button
                variant="outline"
                onClick={() => setReloadTick((t) => t + 1)}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Retry
              </Button>
              {targetId && (
                <Button
                  variant="default"
                  onClick={() => navigate(`/verify/${targetId}`)}
                >
                  Open Verification Dashboard
                </Button>
              )}
              <Button variant="outline" onClick={() => navigate('/caregiver')}>
                Back to Caregiver Directory
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!record) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center">
        <h1 className="font-display text-2xl font-bold text-[#0F2744]">
          No Daily Guide Available
        </h1>
        <p className="mt-2 text-base text-[#475569]">
          Upload and verify a prescription first to start tracking your daily
          medicines.
        </p>
        <Button
          variant="teal"
          size="lg"
          className="mt-6"
          onClick={() => navigate('/upload')}
        >
          Upload Prescription
        </Button>
      </div>
    );
  }

  const activeLanguage = record.preferredLanguage || selectedLang;
  const strings = PATIENT_PLAN_TRANSLATIONS[activeLanguage];
  const activeLanguageBcp47 = getLanguageOption(activeLanguage).bcp47;

  const handleLanguageChange = async (lang: LanguageCode) => {
    setTranslateError(null);
    setPendingLanguage(lang);

    if (!isPrescriptionApproved(record)) return;

    setIsTranslating(true);
    try {
      const translated = await translatePrescription(record.id, lang, record);
      if (!isDemoMode) {
        await updateLanguagePreference(record.id, lang).catch(() => {});
      } else {
        await updateLanguagePreference(record.id, lang);
      }
      const updatedRecord: PrescriptionRecord = {
        ...record,
        preferredLanguage: lang,
        medications: translated.medications,
      };
      setRecord(updatedRecord);
      setSelectedLang(lang);
      setPendingLanguage(null);
      addOrUpdatePrescription(updatedRecord);
    } catch (err) {
      setTranslateError(parseApiError(err).message);
    } finally {
      setIsTranslating(false);
    }
  };

  // STRICT SAFETY GATE: Unverified instructions must NEVER be presented unless verified === true && status === 'verified'
  if (!isPrescriptionApproved(record)) {
    const verifiedRecords = prescriptions.filter((p) =>
      isPrescriptionApproved(p)
    );

    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <Card className="border-[#FDE68A] bg-white">
          <CardContent className="p-8 space-y-6">
            <div className="flex items-start gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]">
                <Lock className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="space-y-2">
                <VerificationBadge status={record.status} />
                <h1 className="font-display text-2xl font-bold text-[#0F2744]">
                  Daily Guide Locked Until Human Verification
                </h1>
                <p className="text-base leading-relaxed text-[#475569]">
                  The prescription for{' '}
                  <strong className="text-[#0F2744]">{record.patientName}</strong>{' '}
                  is awaiting clinician verification. Confirm verification first
                  to unlock daily medicine tracking.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-[#E2DDD3] bg-[#FAF9F6] p-4 flex items-start gap-3 text-sm text-[#475569]">
              <ShieldAlert
                className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]"
                aria-hidden="true"
              />
              <span>
                Compare extracted dosages, timing, and food rules against the
                original prescription image and confirm verification to unlock
                this daily guide.
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="default"
                size="lg"
                onClick={() => navigate(`/verify/${record.id}`)}
              >
                Review &amp; Verify Now
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>

              {verifiedRecords[0] && (
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => navigate(`/daily-guide/${verifiedRecords[0].id}`)}
                >
                  Open Verified Guide ({verifiedRecords[0].patientName})
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const totalCount = record.medications.length;
  const takenCount = record.medications.filter(
    (med) => statusMap[med.id] === 'taken'
  ).length;
  const missedCount = record.medications.filter(
    (med) => statusMap[med.id] === 'missed'
  ).length;
  const remainingCount = Math.max(0, totalCount - takenCount - missedCount);
  const progressPercent =
    totalCount > 0 ? Math.round((takenCount / totalCount) * 100) : 0;
  const allTaken = totalCount > 0 && takenCount === totalCount;

  const handleMarkStatus = (medId: string, nextStatus: 'taken' | 'missed') => {
    setStatusMap((prev) => {
      const current = prev[medId] || 'pending';
      const updated: Record<string, MedIntakeStatus> = {
        ...prev,
        [medId]: current === nextStatus ? 'pending' : nextStatus,
      };
      saveDailyStatus(record.id, updated);
      return updated;
    });
  };

  const handleResetProcess = () => {
    setStatusMap({});
    saveDailyStatus(record.id, {});
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      {/* Header & Language Selector */}
      <div className="rounded-2xl border-2 border-[#0F2744]/15 bg-white p-6 shadow-sm">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-md border border-[#BBF7D0] bg-[#ECFDF5] px-3 py-1 text-sm font-bold text-[#15803D]">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{strings.verifiedSeal}</span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F2744] sm:text-3xl">
              Daily Guide
            </h1>
            <p className="text-base font-medium text-[#475569]">
              {record.patientName} · Mark each medicine as you take it today
            </p>
          </div>

          <div className="min-w-[210px]">
            <label htmlFor="daily-guide-lang" className="sr-only">
              Language Selector
            </label>
            <Select
              value={activeLanguage}
              disabled={isTranslating}
              onValueChange={(val) =>
                handleLanguageChange(val as LanguageCode)
              }
            >
              <SelectTrigger
                id="daily-guide-lang"
                className="min-h-[48px] text-base font-semibold border-2 border-[#0F2744]/25"
              >
                <div className="flex items-center gap-2">
                  {isTranslating ? (
                    <Loader2
                      className="h-5 w-5 animate-spin text-[#0D7377]"
                      aria-hidden="true"
                    />
                  ) : (
                    <Languages
                      className="h-5 w-5 text-[#0D7377]"
                      aria-hidden="true"
                    />
                  )}
                  <SelectValue />
                </div>
              </SelectTrigger>
              <SelectContent>
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <SelectItem
                    key={lang.code}
                    value={lang.code}
                    className="text-base py-3"
                  >
                    {lang.nativeName} ({lang.name})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {emailStatus !== 'idle' && (
          <div
            className={cn(
              'mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm',
              emailStatus === 'sent' &&
                'border-[#BBF7D0] bg-[#ECFDF5] text-[#15803D]',
              emailStatus === 'sending' &&
                'border-[#BAE6FD] bg-[#F0F9FF] text-[#0369A1]',
              emailStatus === 'error' &&
                'border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]'
            )}
          >
            <div className="flex items-center gap-2 font-medium">
              {emailStatus === 'sending' ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              {emailStatus === 'sending' && (
                <span>Sending morning medicine reminder email...</span>
              )}
              {emailStatus === 'sent' && (
                <span>
                  Morning medicine reminder sent to{' '}
                  <strong>{emailRecipient || 'your email'}</strong>
                </span>
              )}
              {emailStatus === 'error' && (
                <span>
                  Could not send reminder email: {emailError || 'Unknown error'}
                </span>
              )}
            </div>

            {(emailStatus === 'sent' || emailStatus === 'error') && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => triggerDailyGuideEmail(record, true)}
                className="bg-white"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {emailStatus === 'error' ? 'Retry Email' : 'Resend Email'}
              </Button>
            )}
          </div>
        )}

        {translateError && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-sm text-[#B91C1C]"
          >
            <div className="flex items-start gap-2">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span>{translateError}</span>
            </div>
            {pendingLanguage && !isTranslating && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleLanguageChange(pendingLanguage)}
                className="border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEF2F2]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry Translation
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Today's Process Card */}
      <Card className="border-2 border-[#0D7377]/25 bg-white shadow-sm">
        <CardContent className="p-6 sm:p-8 space-y-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-[#0D7377]">
                Daily Tracker
              </p>
              <h2 className="font-display text-2xl font-bold text-[#0F2744]">
                Today&apos;s Process
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="rounded-xl border border-[#D5CFC2] bg-[#FAF9F6] px-4 py-2 text-center">
                <span className="font-mono-tabular text-2xl font-bold text-[#0F2744]">
                  {takenCount}/{totalCount}
                </span>
                <span className="ml-2 text-sm font-semibold text-[#475569]">
                  medicines taken
                </span>
              </div>

              <Button
                type="button"
                variant="outline"
                size="default"
                onClick={handleResetProcess}
                disabled={takenCount === 0 && missedCount === 0}
                className="border-[#D5CFC2] text-[#0F2744] hover:bg-[#F2EFE9]"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Reset Process
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Progress value={progressPercent} className="h-3.5" />
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium text-[#475569]">
              <div className="flex flex-wrap items-center gap-4">
                <span className="inline-flex items-center gap-1.5 text-[#15803D] font-semibold">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Taken: {takenCount}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#B91C1C] font-semibold">
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  Missed: {missedCount}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#475569]">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  Remaining: {remainingCount}
                </span>
              </div>
              <span className="font-mono-tabular font-bold text-[#0F2744]">
                {progressPercent}% complete
              </span>
            </div>
          </div>

          {allTaken && (
            <div className="flex items-center gap-3 rounded-xl border border-[#BBF7D0] bg-[#ECFDF5] p-4 text-sm font-semibold text-[#15803D]">
              <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>
                All {totalCount} medicines have been marked as taken for today.
                Use &ldquo;Reset Process&rdquo; tomorrow to start a fresh day.
              </span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Medicine-by-Medicine Checklist */}
      <div className="space-y-5">
        {record.medications.map((med, idx) => {
          const localized = getLocalizedMedicationContent(med, activeLanguage);
          const status = statusMap[med.id] || 'pending';
          const activeSlots = getActiveTimeSlots(med, {
            morning: strings.morning,
            afternoon: strings.afternoon,
            night: strings.night,
          });

          const audioText = med.specialInstructions
            ? `${localized.spokenScript} ${med.specialInstructions}`
            : localized.spokenScript;

          return (
            <Card
              key={med.id}
              className={cn(
                'overflow-hidden border-2 transition-colors',
                status === 'taken' && 'border-[#86EFAC] bg-[#F0FDF4]/60',
                status === 'missed' && 'border-[#FCA5A5] bg-[#FEF2F2]/60',
                status === 'pending' && 'border-[#D5CFC2] bg-white'
              )}
            >
              <CardContent className="p-6 sm:p-8 space-y-5">
                {/* Top Row: Medicine Title + Status + Audio Button */}
                <div className="flex flex-col gap-4 border-b border-[#E2DDD3] pb-5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono-tabular text-sm font-bold text-[#0D7377]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      {status === 'taken' && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#BBF7D0] bg-[#ECFDF5] px-2.5 py-0.5 text-xs font-bold text-[#15803D]">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Taken
                        </span>
                      )}
                      {status === 'missed' && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 text-xs font-bold text-[#B91C1C]">
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          Missed
                        </span>
                      )}
                      {status === 'pending' && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#E2DDD3] bg-[#FAF9F6] px-2.5 py-0.5 text-xs font-semibold text-[#475569]">
                          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          Pending
                        </span>
                      )}
                    </div>

                    <h3 className="font-display text-2xl font-bold text-[#0F2744]">
                      {med.medicineName}{' '}
                      <span className="font-mono-tabular text-[#0D7377]">
                        {med.strength}
                      </span>
                    </h3>
                  </div>

                  <div className="w-full lg:w-56">
                    <AudioPlayerButton
                      textToSpeak={audioText}
                      language={activeLanguage}
                      cacheKey={`${record.id}:daily:${activeLanguage}:${med.id}:${record.verifiedAt || ''}:${audioText}`}
                      playLabel={strings.playAudio}
                      stopLabel={strings.stopAudio}
                      playingLabel={strings.playingAudio}
                      onRequestAudio={() =>
                        generateAudio(
                          record.id,
                          {
                            language: activeLanguage,
                            languageCode: activeLanguageBcp47,
                            medicationId: med.id,
                            ...(isDemoMode ? { text: audioText } : {}),
                          },
                          record
                        )
                      }
                      size="lg"
                      variant="teal"
                      showTranscriptOnPlay={false}
                    />
                  </div>
                </div>

                {/* When to Take Section */}
                <div className="rounded-xl border border-[#E2DDD3] bg-[#FAF9F6] p-4 space-y-3">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#0D7377]">
                    When to Take
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {activeSlots.length > 0 ? (
                      activeSlots.map((slot) => (
                        <span
                          key={slot.key}
                          className="inline-flex items-center gap-2 rounded-lg border border-[#D5CFC2] bg-white px-3 py-1.5 text-sm font-semibold text-[#0F2744]"
                        >
                          <SlotIcon slot={slot.key} />
                          <span>
                            {slot.label} ({slot.pillCount}{' '}
                            {med.pillShape === 'capsule'
                              ? strings.capsuleWord
                              : strings.tabletWord}
                            )
                          </span>
                        </span>
                      ))
                    ) : (
                      <span className="inline-flex items-center gap-2 rounded-lg border border-[#D5CFC2] bg-white px-3 py-1.5 text-sm font-semibold text-[#0F2744]">
                        <Clock className="h-4 w-4 text-[#0D7377]" aria-hidden="true" />
                        <span>{med.timing || strings.asNeededPhrase}</span>
                      </span>
                    )}

                    <span className="inline-flex items-center gap-2 rounded-lg border border-[#D5CFC2] bg-white px-3 py-1.5 text-sm font-semibold text-[#0F2744]">
                      <Utensils
                        className="h-4 w-4 text-[#0D7377]"
                        aria-hidden="true"
                      />
                      <span>{localized.foodLabel}</span>
                    </span>
                  </div>
                </div>

                {/* Purpose & Plain Instructions */}
                <div className="space-y-1.5">
                  <p className="text-base font-semibold leading-relaxed text-[#0F2744] sm:text-lg">
                    {localized.instructionLine}
                  </p>
                  {med.specialInstructions && (
                    <p className="text-sm text-[#475569]">
                      <span className="font-semibold text-[#0F2744]">
                        Purpose &amp; Note:
                      </span>{' '}
                      {med.specialInstructions}
                    </p>
                  )}
                </div>

                {/* Taken / Missed Action Buttons */}
                <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                  <Button
                    type="button"
                    size="lg"
                    variant={status === 'taken' ? 'default' : 'outline'}
                    onClick={() => handleMarkStatus(med.id, 'taken')}
                    aria-pressed={status === 'taken'}
                    className={cn(
                      'min-h-[52px] text-base font-bold',
                      status === 'taken'
                        ? 'bg-[#15803D] text-white hover:bg-[#166534] border-[#15803D]'
                        : 'border-2 border-[#BBF7D0] bg-white text-[#15803D] hover:bg-[#ECFDF5]'
                    )}
                  >
                    <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    {status === 'taken' ? 'Taken ✓' : 'Taken'}
                  </Button>

                  <Button
                    type="button"
                    size="lg"
                    variant={status === 'missed' ? 'default' : 'outline'}
                    onClick={() => handleMarkStatus(med.id, 'missed')}
                    aria-pressed={status === 'missed'}
                    className={cn(
                      'min-h-[52px] text-base font-bold',
                      status === 'missed'
                        ? 'bg-[#B91C1C] text-white hover:bg-[#991B1B] border-[#B91C1C]'
                        : 'border-2 border-[#FECACA] bg-white text-[#B91C1C] hover:bg-[#FEF2F2]'
                    )}
                  >
                    <XCircle className="h-5 w-5" aria-hidden="true" />
                    {status === 'missed' ? 'Missed ✕' : 'Missed'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

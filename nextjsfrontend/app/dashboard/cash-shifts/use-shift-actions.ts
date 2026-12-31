import { moneyValue } from "@/lib/field-values";
import { FormEvent, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/app-preferences-provider";
import { useStoreContext } from "@/components/store-context-provider";
import { api, ApiError } from "@/lib/api";
import type { Branch, CashShiftZReport } from "@/lib/api";
import { selectedShiftBranch } from "./shift-branch";
import { clearResourceCache } from "@/lib/use-api-resource";

function shiftAmount(raw: string, minimum = 0) {
  const amount = moneyValue(raw, minimum);
  if (amount === null || /[.][0-9]{3,}/.test(raw)) throw new RangeError("invalidMoney");
  return amount;
}

function useSubmission(reload: () => void) {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const [actionError, setActionError] = useState<ApiError | string>("");
  const [successKey, setSuccessKey] = useState<
    "shiftOpenedSuccess" | "shiftClosedSuccess" | "shiftReviewedSuccess" | null
  >(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function submit(save: (token: string) => Promise<void>) {
    if (!auth?.accessToken || isSubmitting) return;
    setActionError("");
    setSuccessKey(null);
    setIsSubmitting(true);
    try {
      await save(auth.accessToken);
      reload();
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t(err instanceof RangeError ? "invalidMoney" : "requestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  return { submit, isSubmitting, actionError, setActionError, successKey, setSuccessKey };
}

type Submission = ReturnType<typeof useSubmission>;

function useOpenShift(
  { submit, isSubmitting, setSuccessKey, actionError, successKey }: Submission,
  activeBranches: Branch[],
) {
  const { defaultBranchId } = useStoreContext();
  const [branchId, setBranchId] = useState(defaultBranchId ?? "");
  const [openingFloat, setOpeningFloat] = useState("1000");
  const [openNote, setOpenNote] = useState("");

  const selectedBranchId = selectedShiftBranch(activeBranches, branchId);

  function handleOpenShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedBranchId) return;
    return submit(async (token) => {
      await api.openCashShift(token, {
        branchId: selectedBranchId,
        openingFloat: shiftAmount(openingFloat),
        note: openNote.trim() || undefined,
      });
      setOpenNote("");
      setSuccessKey("shiftOpenedSuccess");
    });
  }

  return {
    setBranchId,
    openingFloat,
    setOpeningFloat,
    openNote,
    setOpenNote,
    actionError,
    successKey,
    isSubmitting,
    selectedBranchId,
    activeBranches,
    handleOpenShift,
  };
}

function useCloseShift({ submit, isSubmitting, setSuccessKey }: Submission) {
  const [closingShiftId, setClosingShiftId] = useState<string | null>(null);
  const [countedCash, setCountedCash] = useState("");
  const [closeNote, setCloseNote] = useState("");

  function handleCloseShift(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!closingShiftId) return;
    return submit(async (token) => {
      await api.closeCashShift(token, closingShiftId, {
        countedCash: shiftAmount(countedCash),
        note: closeNote.trim() || undefined,
      });
      setClosingShiftId(null);
      setCountedCash("");
      setCloseNote("");
      setSuccessKey("shiftClosedSuccess");
    });
  }

  return {
    closingShiftId,
    setClosingShiftId,
    countedCash,
    setCountedCash,
    closeNote,
    setCloseNote,
    isSubmitting,
    handleCloseShift,
  };
}

function useDrawerMovement({ submit, isSubmitting }: Submission) {
  const [movementShiftId, setMovementShiftId] = useState<string | null>(null);
  const [movementType, setMovementType] = useState<"CASH_IN" | "CASH_OUT" | "SAFE_DROP">("SAFE_DROP");
  const [movementAmount, setMovementAmount] = useState("");
  const [movementReason, setMovementReason] = useState("");

  function handleAddMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!movementShiftId) return;
    return submit(async (token) => {
      await api.addCashShiftMovement(token, movementShiftId, {
        type: movementType,
        amount: shiftAmount(movementAmount, 0.01),
        reason: movementReason.trim() || undefined,
      });
      setMovementShiftId(null);
      setMovementAmount("");
      setMovementReason("");
    });
  }

  return {
    movementShiftId,
    setMovementShiftId,
    movementType,
    setMovementType,
    movementAmount,
    setMovementAmount,
    movementReason,
    setMovementReason,
    isSubmitting,
    handleAddMovement,
  };
}

function useReviewShift({ submit, isSubmitting, setSuccessKey }: Submission) {
  const [reviewedShiftId, setReviewedShiftId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState("");

  function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reviewedShiftId) return;
    return submit(async (token) => {
      await api.reviewCashShift(token, reviewedShiftId, reviewNote.trim() || undefined);
      setReviewedShiftId(null);
      setReviewNote("");
      setSuccessKey("shiftReviewedSuccess");
      clearResourceCache("/cash-shifts", "/statistics", "/activity");
    });
  }

  return { reviewedShiftId, setReviewedShiftId, reviewNote, setReviewNote, isSubmitting, handleReview };
}

export function useShiftActions(activeBranches: Branch[], reload: () => void) {
  const { auth } = useAuth();
  const { t } = usePreferences();
  const submission = useSubmission(reload);
  const { setActionError, setSuccessKey } = submission;
  const open = useOpenShift(submission, activeBranches);
  const close = useCloseShift(submission);
  const movement = useDrawerMovement(submission);
  const review = useReviewShift(submission);
  const [zReport, setZReport] = useState<CashShiftZReport | null>(null);

  async function loadZReport(shiftId: string) {
    if (!auth?.accessToken) return;
    setActionError("");
    try {
      setZReport(await api.cashShiftZReport(auth.accessToken, shiftId));
    } catch (err) {
      setActionError(err instanceof ApiError ? err : t("requestFailed"));
    }
  }

  return {
    open,
    close,
    review,
    movement,
    report: { zReport },
    table: {
      loadZReport,
      startMovement(id: string) {
        movement.setMovementShiftId(id);
        setActionError("");
      },
      startClosing(id: string, openingFloat: string) {
        close.setClosingShiftId(id);
        close.setCountedCash(openingFloat);
        setActionError("");
      },
      startReview(id: string) {
        review.setReviewedShiftId(id);
        review.setReviewNote("");
        setActionError("");
        setSuccessKey(null);
      },
    },
  };
}

export type ShiftActions = ReturnType<typeof useShiftActions>;

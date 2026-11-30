"use client";

import { useEffect, useState } from "react";
import PaymentSection from "./PaymentSection";
import LockedHeader from "./LockedHeader";
import RegistrationSteps from "./RegistrationSteps";
import RosterSummary from "./RosterSummary";
import { formatRupees, getPaymentBalance } from "@/lib/registration/labels";
import { GLOBAL_RULES } from "@/lib/sports/config";
import { STAFF_MAX } from "@/lib/registration/contingent";

const EMPTY_PAYMENT_DETAILS = {
  transactionDate: "",
  transactionId: "",
  proofPathname: "",
  proofFileName: "",
};

function getStoredPaymentDetails(storageKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
      return { ...EMPTY_PAYMENT_DETAILS };
    }

    return {
      transactionDate: typeof saved.transactionDate === "string" ? saved.transactionDate : "",
      transactionId: typeof saved.transactionId === "string" ? saved.transactionId : "",
      proofPathname: typeof saved.proofPathname === "string" ? saved.proofPathname : "",
      proofFileName: typeof saved.proofFileName === "string" ? saved.proofFileName : "",
    };
  } catch {
    return { ...EMPTY_PAYMENT_DETAILS };
  }
}

export default function PaymentPending({ iiitCode, registrationData, onEditRoster }) {
  // Keep entered details and the uploaded proof reference in this browser so a
  // reload or expired session does not lose them before submission.
  const storageKey = `inter_iiit_payment_${iiitCode}_${registrationData.rosterVersion}`;
  const [paymentDetails, setPaymentDetails] = useState(() => getStoredPaymentDetails(storageKey));
  const [attempted, setAttempted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(paymentDetails));
    } catch {
      // Storage is a convenience; the form still works without it.
    }
  }, [storageKey, paymentDetails]);

  const { registration, entries } = registrationData;
  const uniqueStudentsCount = registration.totalStudentsCount;
  const earlierPayments = registrationData.earlierPayments || [];
  const { total: totalFee, paidEarlier, balance, refund } = getPaymentBalance(uniqueStudentsCount, registrationData.paidEarlier);
  const totalPayable = balance;
  const nothingDue = paidEarlier > 0 && balance === 0;
  // Lists saved while there was no staff cap must be corrected before payment.
  const tooManyStaff = registration.staffCount != null && registration.staffCount > STAFF_MAX;

  const validatePayment = () => {
    const errors = {};
    if (nothingDue) return errors;
    if (!paymentDetails?.transactionDate) {
      errors.transactionDate = "Transaction date is required.";
    } else {
      const d = new Date(paymentDetails.transactionDate);
      const today = new Date();
      today.setHours(23, 59, 59, 999);
      if (d > today) errors.transactionDate = "Transaction date cannot be in the future.";
    }
    if (!paymentDetails?.proofPathname) {
      errors.proof = "Transaction proof is required.";
    }
    return errors;
  };

  const handleFinalSubmit = async () => {
    setSubmitError("");
    setAttempted(true);
    if (Object.keys(validatePayment()).length > 0) {
      // Errors render on the next paint; then move focus to the first one.
      setTimeout(() => document.querySelector("[aria-invalid='true']")?.focus(), 0);
      return;
    }
    if (uploadBusy || isSubmitting || tooManyStaff) return;

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/payment/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rosterVersion: registrationData.rosterVersion,
          ...(nothingDue ? {} : {
            paymentDetails: {
              transactionDate: paymentDetails.transactionDate,
              transactionId: paymentDetails.transactionId,
              proofPathname: paymentDetails.proofPathname,
            },
          }),
        }),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        throw new Error((data && data.error) ? data.error : `Submission failed with status ${res.status}`);
      }

      // Success — reload to show submitted/locked state
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // The server has the payment; a stale local copy is harmless.
      }
      window.location.reload();
    } catch (err) {
      setSubmitError(err.message || "An unexpected error occurred during payment submission.");
      setIsSubmitting(false);
    }
  };

  // After the first submit attempt, errors update as the coordinator fixes them.
  const paymentErrors = attempted ? validatePayment() : {};
  const canFinalSubmit = !uploadBusy && !isSubmitting && !tooManyStaff;

  return (
    <div className="min-h-screen bg-ivory pb-20">
      <LockedHeader iiitName={registration.iiitName} />

      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 mt-8 sm:mt-10 space-y-5">
        <section className="card card-accent overflow-hidden">
          <div className="px-5 pt-6 pb-5 sm:px-8 sm:pt-8">
            <p className="eyebrow">Step 2 of 3 · Payment</p>
            <h1 className="heading-section mt-2">{nothingDue ? "Updated roster saved — confirm it" : "Roster saved — payment pending"}</h1>
            {paidEarlier > 0 ? (
              <p className="mt-3 max-w-2xl text-[15px] text-ink-soft">
                Your updated roster of {uniqueStudentsCount} {uniqueStudentsCount === 1 ? "student" : "students"} comes to <strong className="text-ink">{formatRupees(totalFee)}</strong>. You have already paid <strong className="text-ink">{formatRupees(paidEarlier)}</strong>, so{" "}
                {balance > 0
                  ? <>you only need to pay the balance of <strong className="text-ink">{formatRupees(balance)}</strong>. Pay it on the portal, then submit the new transaction&apos;s date, reference and receipt below.</>
                  : refund > 0
                    ? <>nothing more is due. The Sports Cell will refund the extra <strong className="text-ink">{formatRupees(refund)}</strong>. Confirm the roster below to lock it.</>
                    : <>nothing more is due. Confirm the roster below to lock it.</>}
              </p>
            ) : (
              <p className="mt-3 max-w-2xl text-[15px] text-ink-soft">
                Your roster of {uniqueStudentsCount} {uniqueStudentsCount === 1 ? "student" : "students"} is saved and remains editable until you submit payment details and the receipt. The total payable is <strong className="text-ink">{formatRupees(totalPayable)}</strong>, including {GLOBAL_RULES.REGISTRATION_GST_PERCENT}% GST and the refundable caution deposit. Complete payment on the portal, then submit the transaction date, reference, and receipt below.
              </p>
            )}
            {tooManyStaff && (
              <div role="alert" className="mt-4 rounded-card border border-red-200 bg-red-50 p-4">
                <h2 className="text-sm font-bold text-red-800">Correct your accompanying staff before paying</h2>
                <p className="mt-1 text-sm text-red-700">
                  Your contingent lists <strong>{registration.staffCount}</strong> accompanying staff. As per the rulebook, at most {STAFF_MAX} may accompany the contingent: 2 officials (Faculty In-Charge for Sports / Sports Officers / PTIs) and 1 supporting staff, including a permanent staff member. Use <strong>Edit roster / teams</strong>, set the staff to {STAFF_MAX} or fewer and submit the list again. Payment opens after that.
                </p>
              </div>
            )}
            <button type="button" onClick={onEditRoster} disabled={isSubmitting || uploadBusy} className="btn btn-outline mt-4">Edit roster / teams</button>
            <p className="meta mt-2">Changes to the student count will recalculate your payment total. Check your final roster before paying.</p>
          </div>
          <div className="border-t border-line bg-ivory/70 px-5 py-5 sm:px-8">
            <div className="mx-auto max-w-lg">
              <RegistrationSteps current={1} />
            </div>
          </div>
        </section>

        <details className="group card overflow-hidden">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 hover:bg-ivory/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-primary sm:px-6">
            <h2 className="heading-card">Check your saved roster <span className="font-medium text-ink-muted">({entries?.length || 0} event entries)</span></h2>
            <svg className="h-5 w-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
          </summary>
          <div className="space-y-3 border-t border-line bg-ivory/60 px-5 py-4 sm:px-6">
            <RosterSummary entries={entries} />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <a href="/api/registration/csv" download className="btn btn-outline btn-sm">
                Download roster as CSV
              </a>
              <p className="meta">Found a mistake? Use Edit roster / teams above before submitting payment.</p>
            </div>
          </div>
        </details>

        {submitError && (
          <div role="alert" className="rounded-card border border-red-200 bg-red-50 p-4">
            <h2 className="text-sm font-bold text-red-800">Payment could not be submitted</h2>
            <p className="mt-0.5 text-sm text-red-700">{submitError}</p>
          </div>
        )}

        <section className="card p-5 sm:p-8">
          <PaymentSection
            uniqueStudentsCount={uniqueStudentsCount}
            earlierPayments={earlierPayments}
            paidEarlier={paidEarlier}
            paymentDetails={paymentDetails}
            onChange={setPaymentDetails}
            errors={paymentErrors}
            onUploadBusy={setUploadBusy}
          />

          <div className="mt-8 flex flex-col gap-4 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-ink-soft sm:max-w-md">
              {nothingDue
                ? "Confirming locks your roster and team entries. Your earlier payment covers the fee."
                : "Submitting locks your roster, team entries, payment details and receipt. The organizers then check the transfer against their bank statement."}
            </p>
            <button
              type="button"
              disabled={!canFinalSubmit}
              className="btn btn-primary w-full shrink-0 px-7 sm:w-auto"
              onClick={handleFinalSubmit}
            >
              {isSubmitting
                ? "Submitting…"
                : uploadBusy
                ? "Upload in progress…"
                : nothingDue ? "Confirm updated roster" : paidEarlier > 0 ? `Submit balance payment (${formatRupees(balance)})` : "Submit payment"}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

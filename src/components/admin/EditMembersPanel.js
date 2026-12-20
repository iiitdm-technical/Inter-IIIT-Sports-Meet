"use client";

import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { Search, RefreshCw, Plus, Trash2, CheckCircle2, AlertTriangle, UserPen, UserPlus, ShieldAlert, UserCheck } from "lucide-react";
import { GLOBAL_RULES } from "@/lib/sports/config";
import { getSportName, getEventName, getCategoryLabel } from "@/lib/registration/labels";
import useModalFocus from "@/components/useModalFocus";
import { normalizeName, normalizeRoll } from "@/lib/registration/identity";
import {
  buildRosterOccupancy,
  computeStudentQuotas,
  getEditableSportsCatalog,
  makeOccupancyKey,
} from "@/lib/admin/member-edit";

function eventKey(ev) {
  return `${String(ev.sportId).toLowerCase()}|${String(ev.eventId).toLowerCase()}|${ev.eventGender}|${ev.isReserve ? "R" : "M"}`;
}

function sameEventsList(a, b) {
  if (a.length !== b.length) return false;
  const setA = new Set(a.map(eventKey));
  return b.every((item) => setA.has(eventKey(item)));
}

export default function EditMembersPanel({ institutes = [], canDelete = false, onMemberUpdated, focus = null, onFocusChange }) {
  const lockedInstitutes = useMemo(
    () =>
      institutes
        .filter((inst) => inst.isSubmitted)
        .sort((a, b) => (a.iiitName || "").localeCompare(b.iiitName || "")),
    [institutes]
  );

  const [selectedIiit, setSelectedIiit] = useState(() => focus?.iiitCode || "");
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState("");
  const [registrationInfo, setRegistrationInfo] = useState(null);
  const [members, setMembers] = useState([]);

  // Search & list filters
  const [searchQuery, setSearchQuery] = useState("");
  const [genderFilter, setGenderFilter] = useState("ALL");

  // Selected member & draft state
  const [isCreating, setIsCreating] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [draftName, setDraftName] = useState("");
  const [draftRoll, setDraftRoll] = useState("");
  const [draftGender, setDraftGender] = useState("M");
  const [draftEvents, setDraftEvents] = useState([]);

  // Add-sport picker state
  const [pickerSportId, setPickerSportId] = useState("");
  const [pickerOptionKey, setPickerOptionKey] = useState("");
  const [pickerRole, setPickerRole] = useState("main");

  // Save state
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveDetails, setSaveDetails] = useState([]);
  const [saveSuccess, setSaveSuccess] = useState("");
  const [saveWarnings, setSaveWarnings] = useState([]);

  const loadInstituteRoster = useCallback(async (iiitCode, { preserveSelectedId = null } = {}) => {
    if (!iiitCode) {
      setRegistrationInfo(null);
      setMembers([]);
      setSelectedId(null);
      return;
    }
    setRosterLoading(true);
    setRosterError("");
    setSaveError("");
    setSaveDetails([]);
    setSaveSuccess("");
    setSaveWarnings([]);
    try {
      const res = await fetch(`/api/admin/members?iiitCode=${encodeURIComponent(iiitCode)}`);
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.data) {
        throw new Error(payload?.error || "Could not load institute members");
      }
      const nextMembers = payload.data.students || [];
      setRegistrationInfo(payload.data.registration || null);
      setMembers(nextMembers);

      const keepMember =
        preserveSelectedId != null
          ? nextMembers.find((m) => m.id === preserveSelectedId)
          : nextMembers[0];
      setIsCreating(false);
      if (keepMember) {
        setSelectedId(keepMember.id);
        setDraftName(keepMember.studentName);
        setDraftRoll(keepMember.rollNumber);
        setDraftGender(keepMember.studentGender);
        setDraftEvents(keepMember.events || []);
      } else {
        setSelectedId(null);
        setDraftName("");
        setDraftRoll("");
        setDraftGender("M");
        setDraftEvents([]);
      }
    } catch (err) {
      setRosterError(err.message || "Failed to load institute members");
      setRegistrationInfo(null);
      setMembers([]);
      setSelectedId(null);
    } finally {
      setRosterLoading(false);
    }
  }, []);

  // Open the IIIT/student last opened in Check-in or Edit Members (once, on mount).
  const [initialFocus] = useState(focus);
  useEffect(() => {
    if (!initialFocus?.iiitCode) return;
    const timer = setTimeout(() => {
      loadInstituteRoster(initialFocus.iiitCode, { preserveSelectedId: initialFocus.studentId ?? null });
    }, 0);
    return () => clearTimeout(timer);
  }, [initialFocus, loadInstituteRoster]);

  // The member currently open, read by background saves when they finish.
  const selectedIdRef = useRef(selectedId);
  // Latest save number per member, so an older save finishing late never
  // overwrites a newer edit of the same member.
  const saveSeqRef = useRef(new Map());
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  // Share the open student with the Check-in tab.
  useEffect(() => {
    if (onFocusChange && selectedIiit && selectedId != null) {
      onFocusChange({ iiitCode: selectedIiit, studentId: selectedId });
    }
  }, [onFocusChange, selectedIiit, selectedId]);

  const handleIiitChange = (iiitCode) => {
    setSelectedIiit(iiitCode);
    setSearchQuery("");
    setGenderFilter("ALL");
    setPickerSportId("");
    setPickerOptionKey("");
    setPickerRole("main");
    loadInstituteRoster(iiitCode);
  };

  const selectedMember = useMemo(
    () => (isCreating ? null : members.find((m) => m.id === selectedId) || null),
    [isCreating, members, selectedId]
  );

  const contingentCounts = useMemo(() => {
    const total = members.length;
    const men = members.filter((m) => m.studentGender === "M").length;
    const women = members.filter((m) => m.studentGender === "F").length;
    return {
      total,
      men,
      women,
      totalFull: total >= GLOBAL_RULES.MAX_UNIQUE_STUDENTS_PER_IIIT,
      menFull: men >= GLOBAL_RULES.MAX_MALE_STUDENTS_PER_IIIT,
      womenFull: women >= GLOBAL_RULES.MAX_FEMALE_STUDENTS_PER_IIIT,
    };
  }, [members]);

  const activeGender = isCreating || selectedMember ? draftGender : null;

  const startCreateMember = () => {
    if (!selectedIiit || contingentCounts.totalFull) return;
    const defaultGender = contingentCounts.menFull && !contingentCounts.womenFull ? "F" : "M";
    setIsCreating(true);
    setDraftName("");
    setDraftRoll("");
    setDraftGender(defaultGender);
    setDraftEvents([]);
    setPickerSportId("");
    setPickerOptionKey("");
    setPickerRole("main");
    setSaveError("");
    setSaveDetails([]);
    setSaveSuccess("");
    setSaveWarnings([]);
  };

  const cancelCreateMember = () => {
    setIsCreating(false);
    const fallback = members.find((m) => m.id === selectedId) || members[0] || null;
    if (fallback) {
      setSelectedId(fallback.id);
      setDraftName(fallback.studentName);
      setDraftRoll(fallback.rollNumber);
      setDraftGender(fallback.studentGender);
      setDraftEvents(fallback.events || []);
    } else {
      setDraftName("");
      setDraftRoll("");
      setDraftGender("M");
      setDraftEvents([]);
    }
    setPickerSportId("");
    setPickerOptionKey("");
    setPickerRole("main");
    setSaveError("");
    setSaveDetails([]);
    setSaveSuccess("");
    setSaveWarnings([]);
  };

  const handleDraftGenderChange = (nextGender) => {
    if (nextGender === draftGender) return;
    setDraftGender(nextGender);
    // Drop any gender-specific events that don't match the new gender (keep mixed events)
    setDraftEvents((prev) =>
      prev.filter((ev) => ev.eventGender === "mixed" || ev.eventGender === nextGender)
    );
    setPickerSportId("");
    setPickerOptionKey("");
    setPickerRole("main");
    setSaveError("");
    setSaveDetails([]);
  };

  const selectMember = (member) => {
    setIsCreating(false);
    setSelectedId(member.id);
    setDraftName(member.studentName);
    setDraftRoll(member.rollNumber);
    setDraftGender(member.studentGender);
    setDraftEvents(member.events || []);
    setPickerSportId("");
    setPickerOptionKey("");
    setPickerRole("main");
    setSaveError("");
    setSaveDetails([]);
    setSaveSuccess("");
    setSaveWarnings([]);
  };

  // Filtered member list
  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return members.filter((m) => {
      if (genderFilter !== "ALL" && m.studentGender !== genderFilter) return false;
      if (!q) return true;
      if (m.studentName.toLowerCase().includes(q)) return true;
      if (m.rollNumber.toLowerCase().includes(q)) return true;
      return (m.events || []).some((ev) =>
        getSportName(ev.sportId).toLowerCase().includes(q)
      );
    });
  }, [members, searchQuery, genderFilter]);

  // Live occupancy of all OTHER students in this IIIT (all students when creating)
  const otherOccupancy = useMemo(() => {
    if (!isCreating && !selectedMember) return {};
    const flatParticipations = [];
    for (const m of members) {
      if (!isCreating && selectedMember && m.id === selectedMember.id) continue;
      for (const ev of m.events || []) {
        flatParticipations.push({
          studentId: m.id,
          sportId: ev.sportId,
          eventId: ev.eventId,
          eventGender: ev.eventGender,
          isReserve: ev.isReserve,
        });
      }
    }
    return buildRosterOccupancy(
      members.map((m) => ({ id: m.id, gender: m.studentGender })),
      flatParticipations
    );
  }, [isCreating, members, selectedMember]);

  // Quotas and editable sports catalog for the active member's current draft
  const quotas = useMemo(() => computeStudentQuotas(draftEvents), [draftEvents]);

  const sportsCatalog = useMemo(() => {
    if (!activeGender) return [];
    return getEditableSportsCatalog(activeGender, draftEvents, otherOccupancy);
  }, [activeGender, draftEvents, otherOccupancy]);

  const selectedCatalogSport = useMemo(
    () => sportsCatalog.find((s) => s.sportId === pickerSportId) || null,
    [sportsCatalog, pickerSportId]
  );

  const selectedOption = useMemo(() => {
    if (!selectedCatalogSport || !pickerOptionKey) return null;
    return (
      selectedCatalogSport.options.find(
        (opt) => `${opt.eventGender}|${opt.eventId}` === pickerOptionKey
      ) || null
    );
  }, [selectedCatalogSport, pickerOptionKey]);

  const handlePickerSportChange = (nextSportId) => {
    setPickerSportId(nextSportId);
    const sport = sportsCatalog.find((s) => s.sportId === nextSportId);
    if (sport && sport.options.length === 1) {
      const only = sport.options[0];
      setPickerOptionKey(`${only.eventGender}|${only.eventId}`);
      setPickerRole(!only.canAddMain && only.canAddReserve ? "reserve" : "main");
    } else {
      setPickerOptionKey("");
      setPickerRole("main");
    }
  };

  const handlePickerOptionChange = (nextKey) => {
    setPickerOptionKey(nextKey);
    const opt = selectedCatalogSport?.options.find(
      (item) => `${item.eventGender}|${item.eventId}` === nextKey
    );
    if (opt && !opt.canAddMain && opt.canAddReserve) {
      setPickerRole("reserve");
    } else {
      setPickerRole("main");
    }
  };

  // Live duplicate roll check within the selected IIIT
  const normalizedDraftName = normalizeName(draftName);
  const normalizedDraftRoll = normalizeRoll(draftRoll);

  const duplicateRollOwner = useMemo(() => {
    if ((!isCreating && !selectedMember) || !normalizedDraftRoll) return null;
    return (
      members.find(
        (m) =>
          (isCreating || m.id !== selectedMember?.id) &&
          normalizeRoll(m.rollNumber) === normalizedDraftRoll
      ) || null
    );
  }, [isCreating, members, selectedMember, normalizedDraftRoll]);

  const createGenderCapBlocked =
    isCreating &&
    (contingentCounts.totalFull ||
      (draftGender === "M" && contingentCounts.menFull) ||
      (draftGender === "F" && contingentCounts.womenFull));

  // Compare with the stored value exactly (not case-folded), so a name or roll
  // stored in the wrong case can still be saved in its normalized form.
  const hasChanges = useMemo(() => {
    if (!selectedMember) return false;
    if (normalizedDraftName !== selectedMember.studentName) return true;
    if (normalizedDraftRoll !== selectedMember.rollNumber) return true;
    if (draftGender !== selectedMember.studentGender) return true;
    return !sameEventsList(draftEvents, selectedMember.events || []);
  }, [selectedMember, normalizedDraftName, normalizedDraftRoll, draftGender, draftEvents]);

  const changeSummary = useMemo(() => {
    if (!selectedMember) return [];
    const parts = [];
    if (normalizedDraftName !== selectedMember.studentName) parts.push("Name updated");
    if (normalizedDraftRoll !== selectedMember.rollNumber) parts.push("Roll number updated");
    if (draftGender !== selectedMember.studentGender) parts.push(`Gender → ${draftGender === "M" ? "Men" : "Women"}`);
    const origKeys = new Set((selectedMember.events || []).map(eventKey));
    const draftKeys = new Set(draftEvents.map(eventKey));
    let added = 0;
    let removed = 0;
    for (const k of draftKeys) if (!origKeys.has(k)) added += 1;
    for (const k of origKeys) if (!draftKeys.has(k)) removed += 1;
    if (added > 0) parts.push(`+${added} event${added === 1 ? "" : "s"}`);
    if (removed > 0) parts.push(`-${removed} event${removed === 1 ? "" : "s"}`);
    return parts;
  }, [selectedMember, normalizedDraftName, normalizedDraftRoll, draftGender, draftEvents]);

  const handleAddEvent = () => {
    if (!selectedOption) return;
    const isReserve = pickerRole === "reserve";
    if (isReserve && !selectedOption.canAddReserve) return;
    if (!isReserve && !selectedOption.canAddMain) return;

    setDraftEvents((prev) => [
      ...prev,
      {
        sportId: selectedOption.sportId,
        eventId: selectedOption.eventId,
        eventGender: selectedOption.eventGender,
        isReserve,
      },
    ]);
    setSaveError("");
    setSaveDetails([]);
    setSaveSuccess("");
    if (selectedCatalogSport?.options.length === 1) {
      setPickerSportId("");
    }
    setPickerOptionKey("");
    setPickerRole("main");
  };

  const handleRemoveEvent = (index) => {
    if (!isCreating && draftEvents.length <= 1) return;
    setDraftEvents((prev) => prev.filter((_, idx) => idx !== index));
    setSaveError("");
    setSaveDetails([]);
    setSaveSuccess("");
  };

  const handleReset = () => {
    if (isCreating) {
      setDraftName("");
      setDraftRoll("");
      setDraftEvents([]);
      setSaveError("");
      setSaveDetails([]);
      setSaveSuccess("");
      setSaveWarnings([]);
      return;
    }
    if (!selectedMember) return;
    setDraftName(selectedMember.studentName);
    setDraftRoll(selectedMember.rollNumber);
    setDraftEvents(selectedMember.events || []);
    setSaveError("");
    setSaveDetails([]);
    setSaveSuccess("");
    setSaveWarnings([]);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;

    if (isCreating) {
      if (
        !selectedIiit ||
        !normalizedDraftName ||
        !normalizedDraftRoll ||
        duplicateRollOwner ||
        createGenderCapBlocked ||
        draftEvents.length === 0
      ) {
        return;
      }

      setSaving(true);
      setSaveError("");
      setSaveDetails([]);
      setSaveSuccess("");
      setSaveWarnings([]);

      try {
        const res = await fetch("/api/admin/members", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            iiitCode: selectedIiit,
            name: draftName,
            rollNumber: draftRoll,
            gender: draftGender,
            events: draftEvents.map((ev) => ({
              sportId: ev.sportId,
              eventId: ev.eventId,
              eventGender: ev.eventGender,
              isReserve: Boolean(ev.isReserve),
            })),
          }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok || !payload?.data?.student) {
          setSaveError(payload?.error || "Could not create member");
          setSaveDetails(Array.isArray(payload?.details) ? payload.details : []);
          return;
        }

        const created = payload.data.student;
        setMembers((prev) =>
          [...prev, created].sort(
            (a, b) =>
              a.studentName.localeCompare(b.studentName) ||
              a.rollNumber.localeCompare(b.rollNumber)
          )
        );
        if (payload.data.registrationCounts) {
          setRegistrationInfo((prev) =>
            prev
              ? { ...prev, totalStudentsCount: payload.data.registrationCounts.totalStudentsCount }
              : prev
          );
        }
        setIsCreating(false);
        setSelectedId(created.id);
        setDraftName(created.studentName);
        setDraftRoll(created.rollNumber);
        setDraftGender(created.studentGender);
        setDraftEvents(created.events || []);
        setSaveSuccess(`Created new member ${created.studentName} (${created.rollNumber}).`);
        setSaveWarnings(payload.data.warnings || []);
        if (onMemberUpdated) onMemberUpdated();
      } catch {
        setSaveError("Network error while creating member. Please try again.");
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!selectedMember || !hasChanges) return;
    if (!normalizedDraftName || !normalizedDraftRoll || duplicateRollOwner || draftEvents.length === 0) {
      return;
    }

    // Optimistic save: show the change as saved immediately, confirm with the
    // server in the background, and put the edit back if the server refuses.
    const previous = selectedMember;
    const seq = (saveSeqRef.current.get(previous.id) || 0) + 1;
    saveSeqRef.current.set(previous.id, seq);
    const isLatest = () => saveSeqRef.current.get(previous.id) === seq;
    const attempted = { name: draftName, roll: draftRoll, gender: draftGender, events: draftEvents };
    const optimistic = {
      ...previous,
      studentName: normalizedDraftName,
      rollNumber: normalizedDraftRoll,
      studentGender: draftGender,
      events: draftEvents,
    };
    setMembers((prev) => prev.map((m) => (m.id === previous.id ? optimistic : m)));
    setDraftName(optimistic.studentName);
    setDraftRoll(optimistic.rollNumber);
    setDraftEvents(optimistic.events);
    setSaveError("");
    setSaveDetails([]);
    setSaveWarnings([]);
    setSaveSuccess(`Saved changes for ${optimistic.studentName} (${optimistic.rollNumber}).`);

    const undo = (message, details = []) => {
      if (!isLatest()) {
        setSaveError(`An earlier save for ${previous.studentName} (${previous.rollNumber}) failed: ${message}`);
        return;
      }
      setMembers((prev) => prev.map((m) => (m.id === previous.id ? previous : m)));
      setSaveSuccess("");
      if (selectedIdRef.current === previous.id) {
        setDraftName(attempted.name);
        setDraftRoll(attempted.roll);
        setDraftGender(attempted.gender);
        setDraftEvents(attempted.events);
        setSaveError(message);
        setSaveDetails(details);
      } else {
        setSaveError(`${previous.studentName} (${previous.rollNumber}) was NOT saved: ${message}`);
        setSaveDetails(details);
      }
    };

    try {
      const res = await fetch(`/api/admin/students/${previous.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: attempted.name,
          rollNumber: attempted.roll,
          gender: attempted.gender,
          events: attempted.events.map((ev) => ({
            sportId: ev.sportId,
            eventId: ev.eventId,
            eventGender: ev.eventGender,
            isReserve: Boolean(ev.isReserve),
          })),
        }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.data?.student) {
        undo(payload?.error || "Could not save member changes", Array.isArray(payload?.details) ? payload.details : []);
        return;
      }

      const updated = payload.data.student;
      if (onMemberUpdated) onMemberUpdated();
      if (!isLatest()) return;
      setMembers((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      if (selectedIdRef.current === updated.id) {
        setDraftName(updated.studentName);
        setDraftRoll(updated.rollNumber);
        setDraftGender(updated.studentGender);
        setDraftEvents(updated.events || []);
        setSaveWarnings(payload.data.warnings || []);
      }
    } catch {
      undo("Network error while saving member changes. Please try again.");
    }
  };

  // Check the open member in from here (instant on screen, confirmed by the
  // server in the background; put back with an error if it fails).
  const [checkingInIds, setCheckingInIds] = useState(() => new Set());
  const handleCheckIn = async () => {
    const member = selectedMember;
    if (!member || member.checkedIn || hasChanges || checkingInIds.has(member.id)) return;
    const optimisticAt = new Date().toISOString();
    setCheckingInIds((prev) => new Set(prev).add(member.id));
    setMembers((prev) => prev.map((m) => (m.id === member.id ? { ...m, checkedIn: true, checkedInAt: optimisticAt } : m)));
    setSaveError("");
    setSaveDetails([]);
    setSaveSuccess(`Checked in ${member.studentName} (${member.rollNumber}).`);
    try {
      const res = await fetch(`/api/admin/students/${member.id}/check-in`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.data) throw new Error(payload?.error || "Check-in failed");
      const { checkedInAt, checkedInBy } = payload.data;
      setMembers((prev) => prev.map((m) => (m.id === member.id ? { ...m, checkedIn: true, checkedInAt: checkedInAt || optimisticAt, checkedInBy: checkedInBy || m.checkedInBy } : m)));
    } catch (err) {
      setMembers((prev) => prev.map((m) => (m.id === member.id ? { ...m, checkedIn: member.checkedIn, checkedInAt: member.checkedInAt, checkedInBy: member.checkedInBy } : m)));
      setSaveSuccess("");
      setSaveError(`${member.studentName} (${member.rollNumber}) was NOT checked in: ${err.message || "network error"}`);
    } finally {
      setCheckingInIds((prev) => {
        const next = new Set(prev);
        next.delete(member.id);
        return next;
      });
    }
  };

  // Delete a player (admins only). Waits for the server: it cannot be undone.
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const closeDelete = () => {
    if (!deleteBusy) setDeleteTarget(null);
  };
  const deletePanelRef = useModalFocus(Boolean(deleteTarget), closeDelete);

  const confirmDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    const target = deleteTarget;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      const res = await fetch(`/api/admin/students/${target.id}`, { method: "DELETE" });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.data) {
        setDeleteError(payload?.error || "Could not delete member");
        return;
      }
      const index = members.findIndex((m) => m.id === target.id);
      const remaining = members.filter((m) => m.id !== target.id);
      setMembers((prev) => prev.filter((m) => m.id !== target.id));
      setRegistrationInfo((prev) =>
        prev ? { ...prev, totalStudentsCount: payload.data.registrationCounts.totalStudentsCount } : prev
      );
      const next = remaining[Math.min(index, remaining.length - 1)];
      if (next) selectMember(next);
      else setSelectedId(null);
      setSaveSuccess(`Deleted ${target.studentName} (${target.rollNumber}) from the registration.`);
      setSaveWarnings(payload.data.warnings || []);
      setDeleteTarget(null);
      if (onMemberUpdated) onMemberUpdated();
    } catch {
      setDeleteError("Network error while deleting. Refresh the roster to check before trying again.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const normalSportsCatalog = sportsCatalog.filter((s) => !s.isExemptFromSportLimit);
  const exemptSportsCatalog = sportsCatalog.filter((s) => s.isExemptFromSportLimit);

  return (
    <section aria-labelledby="edit-members-heading" className="space-y-5">
      {/* Section Header */}
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="eyebrow">Admin Roster Corrections</p>
          <h2 id="edit-members-heading" className="heading-section mt-1 text-[2rem]">
            Edit Members
          </h2>
          <p className="mt-1 text-sm text-ink-soft">
            Select an IIIT, find a registered student, and update their name, roll number, or sport entries within rulebook limits.
          </p>
        </div>
        {selectedIiit && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={startCreateMember}
              disabled={rosterLoading || contingentCounts.totalFull}
              title={
                contingentCounts.totalFull
                  ? `Institute is at the ${GLOBAL_RULES.MAX_UNIQUE_STUDENTS_PER_IIIT}-student cap`
                  : "Add a new member to this IIIT"
              }
              className="btn btn-primary btn-sm"
            >
              <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Member</span>
            </button>
            <button
              type="button"
              onClick={() => loadInstituteRoster(selectedIiit, { preserveSelectedId: selectedId })}
              disabled={rosterLoading}
              className="btn btn-outline btn-sm"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${rosterLoading ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>Refresh Roster</span>
            </button>
          </div>
        )}
      </div>

      {/* Top IIIT Selector + Search Bar */}
      <div className="card p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div>
            <label htmlFor="edit-member-iiit" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-ink-muted">
              1. Select IIIT
            </label>
            <select
              id="edit-member-iiit"
              value={selectedIiit}
              onChange={(e) => handleIiitChange(e.target.value)}
              className="w-full rounded-control border border-line bg-paper px-3 py-2.5 text-sm font-medium text-ink focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
            >
              <option value="">— Choose an IIIT ({lockedInstitutes.length} submitted) —</option>
              {lockedInstitutes.map((inst) => (
                <option key={inst.iiitCode} value={inst.iiitCode}>
                  {inst.iiitName} ({inst.totalStudentsCount} students)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="edit-member-search" className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-ink-muted">
              2. Search Member
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
              <input
                id="edit-member-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                disabled={!selectedIiit || rosterLoading}
                placeholder={selectedIiit ? "Search by name, roll number, or sport…" : "Select an IIIT first"}
                className="w-full rounded-control border border-line bg-paper py-2.5 pl-9 pr-3 text-sm text-ink placeholder:text-ink-muted/70 focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20 disabled:bg-ivory/70 disabled:text-ink-muted"
              />
            </div>
          </div>
        </div>
      </div>

      {rosterError && (
        <div role="alert" className="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          {rosterError}
        </div>
      )}

      {!selectedIiit ? (
        <div className="card p-10 text-center">
          <UserPen className="mx-auto h-9 w-9 text-brand-primary/60" aria-hidden="true" />
          <p className="mt-3 font-display text-xl font-bold uppercase text-ink">Select an IIIT to begin</p>
          <p className="mt-1 text-sm text-ink-soft">
            Choose an institute above to load its registered members and live team slot counts.
          </p>
        </div>
      ) : rosterLoading ? (
        <div className="card p-10 text-center">
          <p className="text-sm font-semibold text-ink-soft">Loading institute roster and team limits…</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] lg:items-start">
          {/* Left column: Member list */}
          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-ivory/70 px-4 py-3">
              <span className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                Members ({filteredMembers.length}/{members.length})
              </span>
              <div className="flex gap-1" role="group" aria-label="Filter by gender">
                {[["ALL", "All"], ["M", "Men"], ["F", "Women"]].map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setGenderFilter(code)}
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold transition-colors ${
                      genderFilter === code
                        ? "bg-brand-primary text-white"
                        : "bg-paper text-ink-soft hover:bg-ivory-dark"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[68vh] divide-y divide-line overflow-y-auto bg-paper">
              {filteredMembers.length === 0 ? (
                <p className="px-4 py-10 text-center text-sm text-ink-muted">
                  No members match your search.
                </p>
              ) : (
                filteredMembers.map((member) => {
                  const active = !isCreating && member.id === selectedId;
                  return (
                    <button
                      key={member.id}
                      type="button"
                      onClick={() => selectMember(member)}
                      className={`flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors ${
                        active
                          ? "bg-green-wash/80 ring-1 ring-inset ring-brand-primary/30"
                          : "hover:bg-ivory/70"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-ink">{member.studentName}</p>
                        <p className="mt-0.5 font-mono text-xs text-ink-soft">{member.rollNumber}</p>
                        <p className="mt-1 text-xs text-ink-muted">
                          {(member.events || []).length} {(member.events || []).length === 1 ? "event" : "events"}
                          {member.checkedIn ? " · Checked in" : ""}
                        </p>
                      </div>
                      <span className={`chip shrink-0 ${member.studentGender === "F" ? "chip-gold" : ""}`}>
                        {member.studentGender}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right column: Full Details & Editor (or Create New Member) */}
          {!isCreating && !selectedMember ? (
            <div className="card p-10 text-center text-sm text-ink-muted">
              Select a member from the list to view full details and edit, or click <strong>New Member</strong> above.
            </div>
          ) : (
            <form onSubmit={handleSave} className="card card-accent overflow-hidden lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
              <div className="sticky top-0 z-20 space-y-3 border-b border-line bg-paper/95 px-5 py-3 backdrop-blur sm:px-6">
                  {/* Action bar: pinned to the top of the editor so Save is always in reach */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs text-ink-muted">
                      {isCreating ? (
                        <span className="font-semibold text-ink">
                          New {draftGender === "M" ? "male" : "female"} member · {draftEvents.length}{" "}
                          {draftEvents.length === 1 ? "event" : "events"} selected
                        </span>
                      ) : hasChanges ? (
                        <span className="font-semibold text-ink">
                          Pending changes: {changeSummary.join(" · ")}
                        </span>
                      ) : (
                        <span>No unsaved changes.</span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {!isCreating && selectedMember && (
                        selectedMember.checkedIn ? (
                          <span className="inline-flex items-center gap-1.5 rounded-control border border-green-300 bg-green-wash px-3 py-1.5 text-sm font-bold text-brand-primary">
                            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                            Checked in
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={handleCheckIn}
                            disabled={saving || hasChanges || checkingInIds.has(selectedMember.id)}
                            title={hasChanges ? "Save the changes first, then check in" : "Check this student in"}
                            className="btn btn-sm inline-flex items-center gap-1.5 border border-brand-primary bg-paper px-4 font-bold text-brand-primary hover:bg-green-wash disabled:opacity-50"
                          >
                            <UserCheck className="h-4 w-4" aria-hidden="true" />
                            Check In
                          </button>
                        )
                      )}
                      <button
                        type="button"
                        onClick={isCreating ? cancelCreateMember : handleReset}
                        disabled={saving || (!isCreating && !hasChanges)}
                        className="btn btn-outline btn-sm"
                      >
                        {isCreating ? "Cancel" : "Reset"}
                      </button>
                      <button
                        type="submit"
                        disabled={
                          saving ||
                          !normalizedDraftName ||
                          !normalizedDraftRoll ||
                          Boolean(duplicateRollOwner) ||
                          draftEvents.length === 0 ||
                          (isCreating ? createGenderCapBlocked : !hasChanges)
                        }
                        className="btn btn-primary btn-sm px-5"
                      >
                        {saving
                          ? isCreating
                            ? "Creating…"
                            : "Saving…"
                          : isCreating
                            ? "Create Member"
                            : "Save Changes"}
                      </button>
                    </div>
                  </div>
                  {/* Status Banners */}
                  {saveError && (
                    <div role="alert" className="rounded-control border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                      <div className="flex items-start gap-2 font-bold">
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{saveError}</span>
                      </div>
                      {saveDetails.length > 1 && (
                        <ul className="mt-2 list-disc space-y-1 pl-6 text-xs">
                          {saveDetails.slice(1).map((detail, i) => (
                            <li key={i}>{detail}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {saveSuccess && (
                    <div role="status" className="rounded-control border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-brand-primary">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{saveSuccess}</span>
                      </div>
                    </div>
                  )}

                  {saveWarnings.length > 0 && (
                    <div role="status" className="rounded-control border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                      <div className="flex items-start gap-2 font-bold">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Relay reminder:</span>
                      </div>
                      <ul className="mt-1 list-disc space-y-1 pl-6">
                        {saveWarnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

              </div>

              {/* Member Header & Full Details */}
              <div className="border-b border-line bg-ivory/60 px-5 py-3 sm:px-6">
                {isCreating ? (
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="chip">New Member</span>
                        <span className="meta">
                          Contingent: {contingentCounts.total}/{GLOBAL_RULES.MAX_UNIQUE_STUDENTS_PER_IIIT} total ·{" "}
                          {contingentCounts.men}/{GLOBAL_RULES.MAX_MALE_STUDENTS_PER_IIIT} men ·{" "}
                          {contingentCounts.women}/{GLOBAL_RULES.MAX_FEMALE_STUDENTS_PER_IIIT} women
                        </span>
                      </div>
                      <h3 className="mt-1.5 font-display text-xl font-bold uppercase text-ink sm:text-2xl">
                        Add Member to {registrationInfo?.iiitName}
                      </h3>
                      <p className="mt-0.5 text-sm text-ink-soft">
                        Enter the student&apos;s identity and assign at least one sport or event within rulebook limits.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={cancelCreateMember}
                      className="btn btn-outline btn-sm"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`chip ${selectedMember.studentGender === "F" ? "chip-gold" : ""}`}>
                          {selectedMember.studentGender === "M" ? "Men (M)" : "Women (F)"}
                        </span>
                        <span className="chip">
                          {registrationInfo?.status === "submitted" ? "Submitted" : "Payment Pending"}
                        </span>
                        {selectedMember.checkedIn ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-bold text-brand-primary">
                            Checked In
                            {selectedMember.checkedInBy ? ` by ${selectedMember.checkedInBy}` : ""}
                          </span>
                        ) : (
                          <span className="rounded-full bg-ivory-dark px-2.5 py-0.5 text-xs font-semibold text-ink-muted">
                            Not checked in
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1.5 font-display text-xl font-bold uppercase text-ink sm:text-2xl">
                        {selectedMember.studentName}
                      </h3>
                      <p className="mt-0.5 text-sm text-ink-soft">
                        <span className="font-mono font-semibold text-ink">{selectedMember.rollNumber}</span>
                        {" · "}
                        {selectedMember.iiitName}
                      </p>
                      {selectedMember.checkedIn && selectedMember.checkedInAt && (
                        <p className="mt-1 text-xs text-ink-muted">
                          Checked in on{" "}
                          {new Date(selectedMember.checkedInAt).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                            hour12: true,
                          })}
                        </p>
                      )}
                    </div>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError("");
                          setDeleteTarget(selectedMember);
                        }}
                        className="btn btn-sm border-red-300 text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Delete Player</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Live Quota Summary */}
                <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="rounded-control border border-line bg-paper px-3 py-2">
                    <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">Normal Sports</dt>
                    <dd className="mt-0.5 text-sm font-bold text-ink">
                      {quotas.normalSportsCount} / {quotas.maxNormalSports}
                      {quotas.normalSports.length > 0 && (
                        <span className="ml-1.5 text-xs font-normal text-ink-soft">
                          ({quotas.normalSports.map(getSportName).join(", ")})
                        </span>
                      )}
                    </dd>
                  </div>
                  <div className="rounded-control border border-line bg-paper px-3 py-2">
                    <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">Athletics Indiv.</dt>
                    <dd className="mt-0.5 text-sm font-bold text-ink">
                      {quotas.athleticsIndividualCount} / {quotas.maxAthleticsIndividual}
                      <span className="ml-1.5 text-xs font-normal text-ink-muted">(relays exempt)</span>
                    </dd>
                  </div>
                  <div className="rounded-control border border-line bg-paper px-3 py-2">
                    <dt className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">Aquatics Indiv.</dt>
                    <dd className="mt-0.5 text-sm font-bold text-ink">
                      {quotas.aquaticsIndividualCount} / {quotas.maxAquaticsIndividual}
                      <span className="ml-1.5 text-xs font-normal text-ink-muted">(relays exempt)</span>
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="space-y-5 p-5 sm:p-6">
                {/* Identity Fields */}
                <div>
                  <h4 className="font-display text-lg font-bold uppercase tracking-wide text-ink">
                    Identity Details
                  </h4>
                  <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="edit-student-name" className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-muted">
                        Student Name
                      </label>
                      <input
                        id="edit-student-name"
                        type="text"
                        required
                        maxLength={128}
                        value={draftName}
                        onChange={(e) => {
                          setDraftName(e.target.value);
                          setSaveSuccess("");
                        }}
                        className="w-full rounded-control border border-line bg-paper px-3 py-2 text-sm font-medium text-ink focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
                      />
                      {draftName && normalizedDraftName !== draftName && (
                        <p className="mt-1 text-xs text-ink-muted">
                          Will save as: <span className="font-semibold text-ink">{normalizedDraftName}</span>
                        </p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="edit-student-roll" className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-muted">
                        Roll Number
                      </label>
                      <input
                        id="edit-student-roll"
                        type="text"
                        required
                        maxLength={64}
                        value={draftRoll}
                        onChange={(e) => {
                          setDraftRoll(e.target.value);
                          setSaveSuccess("");
                        }}
                        className={`w-full rounded-control border bg-paper px-3 py-2 font-mono text-sm font-medium text-ink focus:outline-none focus:ring-2 ${
                          duplicateRollOwner
                            ? "border-red-400 focus:border-red-500 focus:ring-red-200"
                            : "border-line focus:border-brand-primary focus:ring-brand-primary/20"
                        }`}
                      />
                      {duplicateRollOwner ? (
                        <p className="mt-1 text-xs font-semibold text-red-700">
                          Already assigned to {duplicateRollOwner.studentName} in this IIIT.
                        </p>
                      ) : draftRoll && normalizedDraftRoll !== draftRoll ? (
                        <p className="mt-1 text-xs text-ink-muted">
                          Will save as: <span className="font-mono font-semibold text-ink">{normalizedDraftRoll}</span>
                        </p>
                      ) : null}
                    </div>
                  </div>

                  {(isCreating || selectedMember) && (
                    <div className="mt-4">
                      <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-ink-muted">
                        Gender
                      </span>
                      <div className="inline-flex rounded-control border border-line bg-paper p-1 text-sm font-bold" role="group" aria-label="Select member gender">
                        <button
                          type="button"
                          disabled={contingentCounts.menFull && (isCreating || selectedMember?.studentGender !== "M")}
                          onClick={() => handleDraftGenderChange("M")}
                          className={`rounded-[6px] px-4 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                            draftGender === "M" ? "bg-brand-primary text-white" : "text-ink-soft hover:bg-ivory"
                          }`}
                        >
                          Men (M) {contingentCounts.menFull && (isCreating || selectedMember?.studentGender !== "M") ? "· Full" : ""}
                        </button>
                        <button
                          type="button"
                          disabled={contingentCounts.womenFull && (isCreating || selectedMember?.studentGender !== "F")}
                          onClick={() => handleDraftGenderChange("F")}
                          className={`rounded-[6px] px-4 py-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                            draftGender === "F" ? "bg-brand-accent text-white" : "text-ink-soft hover:bg-ivory"
                          }`}
                        >
                          Women (F) {contingentCounts.womenFull && (isCreating || selectedMember?.studentGender !== "F") ? "· Full" : ""}
                        </button>
                      </div>
                      {!isCreating && selectedMember && draftGender !== selectedMember.studentGender && (
                        <p className="mt-1.5 text-xs font-semibold text-amber-800">
                          Changing gender removed this student&apos;s {selectedMember.studentGender === "M" ? "men's" : "women's"} events. Add {draftGender === "M" ? "men's" : "women's"} events, then Save.
                        </p>
                      )}
                      {createGenderCapBlocked && (
                        <p className="mt-1.5 text-xs font-semibold text-red-700">
                          Institute headcount limit reached for this gender.
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Current Sports & Events */}
                <div className="border-t border-line pt-5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-display text-lg font-bold uppercase tracking-wide text-ink">
                      Sports &amp; Events ({draftEvents.length})
                    </h4>
                    <span className="meta">
                      {`Showing options for ${activeGender === "M" ? "Men" : "Women"}`}
                    </span>
                  </div>

                  {draftEvents.length === 0 ? (
                    <p className="mt-3 rounded-control border border-dashed border-line bg-ivory/40 px-4 py-4 text-sm text-ink-muted">
                      No sports added yet. Use the picker below to add at least one sport or event.
                    </p>
                  ) : (
                  <ul className="mt-3 space-y-2">
                    {draftEvents.map((ev, idx) => {
                      const occKey = makeOccupancyKey(ev.sportId, ev.eventGender, ev.eventId);
                      const other = otherOccupancy[occKey] || { mainCount: 0, reserveCount: 0 };
                      const matchingOpt = sportsCatalog
                        .find((s) => s.sportId === ev.sportId)
                        ?.options.find((o) => o.eventId === ev.eventId && o.eventGender === ev.eventGender);

                      const totalMain = other.mainCount + (ev.isReserve ? 0 : 1);
                      const totalRes = other.reserveCount + (ev.isReserve ? 1 : 0);

                      return (
                        <li
                          key={`${ev.sportId}|${ev.eventId}|${ev.eventGender}|${ev.isReserve ? "R" : "M"}`}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line bg-ivory/50 px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-ink">
                                {getSportName(ev.sportId)}
                              </span>
                              {ev.eventId !== "team" && (
                                <span className="text-sm font-medium text-ink-soft">
                                  · {getEventName(ev.sportId, ev.eventId, ev.eventGender)}
                                </span>
                              )}
                              <span className={`chip ${ev.isReserve ? "chip-gold" : ""}`}>
                                {getCategoryLabel(ev.eventGender)}
                                {ev.isReserve ? " · Reserve" : ""}
                              </span>
                            </div>
                            {matchingOpt && (
                              <p className="mt-0.5 text-xs text-ink-muted">
                                Team/slot occupancy: {totalMain}/{matchingOpt.maxMain} main
                                {matchingOpt.maxReserves > 0 ? ` · ${totalRes}/${matchingOpt.maxReserves} reserve` : ""}
                              </p>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={!isCreating && draftEvents.length <= 1}
                            onClick={() => handleRemoveEvent(idx)}
                            title={!isCreating && draftEvents.length <= 1 ? "Member must remain in at least one event" : "Remove event"}
                            className="inline-flex items-center gap-1 rounded-control border border-red-200 bg-paper px-2.5 py-1.5 text-xs font-bold text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Remove</span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  )}
                  {!isCreating && draftEvents.length <= 1 && (
                    <p className="mt-2 text-xs text-ink-muted">
                      Every registered member must remain in at least 1 sport or event. Add a new sport first if you want to swap this one out.
                    </p>
                  )}

                  {/* Add Sport / Event Box */}
                  <div className="mt-4 rounded-card border border-line bg-ivory/70 p-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">
                      Add Sport / Event
                    </p>
                    <div className="mt-2.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="add-sport-select" className="sr-only">Sport</label>
                        <select
                          id="add-sport-select"
                          value={pickerSportId}
                          onChange={(e) => handlePickerSportChange(e.target.value)}
                          className="w-full rounded-control border border-line bg-paper px-3 py-2 text-sm text-ink focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
                        >
                          <option value="">— Select sport —</option>
                          <optgroup label={`Normal Sports (${quotas.normalSportsCount}/${quotas.maxNormalSports} used)`}>
                            {normalSportsCatalog.map((sport) => {
                              const opt = sport.options[0];
                              const statusText = opt.alreadyEntered
                                ? "Entered"
                                : opt.canAddMain
                                  ? `${opt.mainUsed}/${opt.maxMain}`
                                  : opt.mainReason;
                              return (
                                <option key={sport.sportId} value={sport.sportId}>
                                  {sport.sportName} ({getCategoryLabel(opt.eventGender)}) — {statusText}
                                </option>
                              );
                            })}
                          </optgroup>
                          <optgroup label="Exempt Sports (Athletics, Aquatics, Powerlifting)">
                            {exemptSportsCatalog.map((sport) => (
                              <option key={sport.sportId} value={sport.sportId}>
                                {sport.sportName}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      </div>

                      {selectedCatalogSport && selectedCatalogSport.options.length > 1 && (
                        <div>
                          <label htmlFor="add-event-select" className="sr-only">Event</label>
                          <select
                            id="add-event-select"
                            value={pickerOptionKey}
                            onChange={(e) => handlePickerOptionChange(e.target.value)}
                            className="w-full rounded-control border border-line bg-paper px-3 py-2 text-sm text-ink focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20"
                          >
                            <option value="">— Select event —</option>
                            {selectedCatalogSport.options.map((opt) => {
                              const key = `${opt.eventGender}|${opt.eventId}`;
                              const available = opt.canAddMain || opt.canAddReserve;
                              const label = opt.alreadyEntered
                                ? "Entered"
                                : available
                                  ? `${opt.mainUsed}/${opt.maxMain}${opt.maxReserves > 0 ? ` · res ${opt.reserveUsed}/${opt.maxReserves}` : ""}`
                                  : opt.mainReason;
                              return (
                                <option key={key} value={key}>
                                  {opt.eventName} ({getCategoryLabel(opt.eventGender)}) — {label}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      )}
                    </div>

                    {selectedOption && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-3">
                        <div className="space-y-1 text-xs">
                          <p className="font-semibold text-ink">
                            {selectedOption.sportName}
                            {selectedOption.eventId !== "team" ? ` · ${selectedOption.eventName}` : ""}
                            {" "}({getCategoryLabel(selectedOption.eventGender)})
                          </p>
                          <p className="text-ink-muted">
                            Main: {selectedOption.mainUsed}/{selectedOption.maxMain}
                            {selectedOption.maxReserves > 0
                              ? ` · Reserve: ${selectedOption.reserveUsed}/${selectedOption.maxReserves}`
                              : ""}
                          </p>
                          {!selectedOption.canAddMain && !selectedOption.canAddReserve && (
                            <p className="font-semibold text-amber-800">
                              Cannot add: {selectedOption.mainReason}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {selectedOption.maxReserves > 0 && (selectedOption.canAddMain || selectedOption.canAddReserve) && (
                            <div className="inline-flex rounded-control border border-line bg-paper p-0.5 text-xs font-bold">
                              <button
                                type="button"
                                disabled={!selectedOption.canAddMain}
                                onClick={() => setPickerRole("main")}
                                className={`rounded-[6px] px-2.5 py-1 transition-colors disabled:opacity-40 ${
                                  pickerRole === "main" ? "bg-brand-primary text-white" : "text-ink-soft"
                                }`}
                              >
                                Main
                              </button>
                              <button
                                type="button"
                                disabled={!selectedOption.canAddReserve}
                                onClick={() => setPickerRole("reserve")}
                                className={`rounded-[6px] px-2.5 py-1 transition-colors disabled:opacity-40 ${
                                  pickerRole === "reserve" ? "bg-brand-accent text-white" : "text-ink-soft"
                                }`}
                              >
                                Reserve
                              </button>
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={handleAddEvent}
                            disabled={
                              pickerRole === "reserve"
                                ? !selectedOption.canAddReserve
                                : !selectedOption.canAddMain
                            }
                            className="btn btn-primary btn-sm"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Add</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

              </div>
            </form>
          )}
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-dark/75 p-4 backdrop-blur-[2px]" onClick={(event) => { if (event.target === event.currentTarget) closeDelete(); }}>
          <div ref={deletePanelRef} role="dialog" aria-modal="true" aria-labelledby="delete-member-title" tabIndex={-1} className="w-full max-w-lg rounded-card border border-line bg-paper p-6 shadow-lift outline-none">
            <p className="eyebrow">Roster correction</p>
            <h2 id="delete-member-title" className="heading-section mt-1 text-[2rem]">Delete {deleteTarget.studentName}?</h2>
            <p className="mt-1 text-sm text-ink-soft">
              <span className="font-mono font-semibold text-ink">{deleteTarget.rollNumber}</span> · {deleteTarget.iiitName}
            </p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink-soft">
              <li>
                The player and their {(deleteTarget.events || []).length} event {(deleteTarget.events || []).length === 1 ? "entry" : "entries"} are removed from the registration. This cannot be undone.
              </li>
              {deleteTarget.checkedIn && (
                <li className="font-semibold text-amber-800">This player has already checked in. Their check-in record is deleted too.</li>
              )}
              <li>Submitted payment records and amounts are not changed.</li>
            </ul>
            {deleteError && <p role="alert" className="mt-4 rounded-control border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{deleteError}</p>}
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" data-autofocus onClick={closeDelete} disabled={deleteBusy} className="btn btn-outline">Cancel</button>
              <button type="button" onClick={confirmDelete} disabled={deleteBusy} className="btn bg-red-700 text-white hover:bg-red-800">{deleteBusy ? "Deleting…" : "Delete player"}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

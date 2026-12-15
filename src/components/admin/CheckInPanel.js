"use client";

import { useState, useEffect, useCallback, useMemo, useRef, useDeferredValue } from "react";
import {
  Search,
  X,
  RefreshCw,
  CheckCircle2,
  Clock,
  Undo2,
  Copy,
  Check,
  UserCheck,
  UserMinus,
  Keyboard,
  Loader2,
} from "lucide-react";
import { getCategoryLabel, getEventName, getSportName } from "@/lib/registration/labels";
import {
  prepareStudentSearchIndex,
  filterAndRankStudents,
  computeCheckInSummary,
  applyStatusUpdates,
} from "@/lib/admin/checkin-search";
import { FOOD_PREFERENCES, foodLabel } from "@/lib/checkin/food";

const CACHE_KEY = "interiiit_checkin_roster_v1";
const PREF_AUTOCLEAR_KEY = "interiiit_checkin_autoclear_v1";
const DELTA_SYNC_MS = 20_000;
const INITIAL_VISIBLE = 80;
const VISIBLE_STEP = 80;

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

function formatShortTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function formatRelativeSync(isoString, nowMs) {
  if (!isoString) return "Not synced";
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(isoString).getTime()) / 1000));
  if (diffSec < 5) return "Synced just now";
  if (diffSec < 60) return `Synced ${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  return `Synced ${mins}m ago`;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightText({ text, tokens }) {
  const str = String(text || "");
  if (!tokens || tokens.length === 0) return str;
  const pattern = tokens
    .filter((t) => t.length > 0)
    .map(escapeRegExp)
    .join("|");
  if (!pattern) return str;
  const regex = new RegExp(`(${pattern})`, "gi");
  const parts = str.split(regex);
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded-[2px] bg-brand-highlight/50 px-0.5 text-ink">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

/** The familiar Indian food mark: a square with a dot, green for veg, red-brown for non-veg. */
function FoodMark({ value, className = "h-3.5 w-3.5" }) {
  const tone = value === "veg" ? "border-green-700 text-green-700" : "border-[#9a3412] text-[#9a3412]";
  return (
    <span className={`inline-flex shrink-0 items-center justify-center rounded-[3px] border-2 bg-white ${tone} ${className}`} aria-hidden="true">
      <span className="h-1/2 w-1/2 rounded-full bg-current" />
    </span>
  );
}

const FOOD_BUTTON_CLASS = {
  veg: "border-green-700 bg-green-700 text-white hover:bg-green-800",
  nonveg: "border-[#9a3412] bg-[#9a3412] text-white hover:bg-[#7c2d12]",
};

function readCachedRoster() {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.students)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function readAutoClearPref() {
  if (typeof window === "undefined") return true;
  try {
    return localStorage.getItem(PREF_AUTOCLEAR_KEY) !== "false";
  } catch {
    return true;
  }
}

function writeCachedRoster(students, syncedAt) {
  try {
    const compact = students.map((student) => {
      const { _search: _unused, ...rest } = student;
      return rest;
    });
    sessionStorage.setItem(CACHE_KEY, JSON.stringify({ students: compact, syncedAt }));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

export default function CheckInPanel({ currentUser, onCheckInSuccess }) {
  const [initialCache] = useState(readCachedRoster);
  const hasInitialCache = Boolean(initialCache?.students?.length);

  const [roster, setRoster] = useState(() =>
    hasInitialCache ? prepareStudentSearchIndex(initialCache.students) : [],
  );
  const [loadingRoster, setLoadingRoster] = useState(!hasInitialCache);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(() => initialCache?.syncedAt || null);
  const [loadError, setLoadError] = useState("");
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Filters & view state
  const [query, setQuery] = useState("");
  const [selectedIiit, setSelectedIiit] = useState("");
  const [statusFilter, setStatusFilter] = useState("all"); // 'all' | 'pending' | 'checked_in'
  const [genderFilter, setGenderFilter] = useState("all"); // 'all' | 'M' | 'F'
  const [sortBy, setSortBy] = useState("default"); // 'default' | 'name' | 'recent'
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE);

  // Selection & mutations
  const [selectedId, setSelectedId] = useState(null);
  const [busyIds, setBusyIds] = useState(() => new Set());
  const [confirmRemoveId, setConfirmRemoveId] = useState(null);
  const [copiedRoll, setCopiedRoll] = useState(false);

  // Quality of life: desk session counter, recent activity, toast, auto-clear preference
  const [sessionCount, setSessionCount] = useState(0);
  const [recentActions, setRecentActions] = useState([]);
  const [toast, setToast] = useState(null);
  const [autoClearSearch, setAutoClearSearch] = useState(readAutoClearPref);

  const searchInputRef = useRef(null);
  const listContainerRef = useRef(null);
  const rowRefs = useRef(new Map());
  const lastSyncedRef = useRef(initialCache?.syncedAt || null);
  const toastTimerRef = useRef(null);
  const rosterRef = useRef(roster);

  useEffect(() => {
    rosterRef.current = roster;
  }, [roster]);

  const toggleAutoClear = (checked) => {
    setAutoClearSearch(checked);
    try {
      localStorage.setItem(PREF_AUTOCLEAR_KEY, String(checked));
    } catch {
      // Ignore storage errors.
    }
  };

  const showToast = useCallback((nextToast) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(nextToast);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 6500);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  // Load full roster (with instant sessionStorage hydration)
  const loadFullRoster = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setSyncing(true);
    setLoadError("");
    try {
      const res = await fetch("/api/admin/checkin/roster", { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load check-in roster");
      const payload = await res.json();
      const rawStudents = payload?.data?.students || [];
      const syncedAt = payload?.data?.syncedAt || new Date().toISOString();
      const indexed = prepareStudentSearchIndex(rawStudents);
      setRoster(indexed);
      setLastSyncedAt(syncedAt);
      lastSyncedRef.current = syncedAt;
      writeCachedRoster(indexed, syncedAt);
    } catch (err) {
      console.error("Check-in roster load error:", err);
      setLoadError("Could not load students. Check your connection and click Refresh.");
    } finally {
      setLoadingRoster(false);
      setSyncing(false);
    }
  }, []);

  // Lightweight delta sync for 3-4 concurrent desks
  const syncDelta = useCallback(async () => {
    if (!lastSyncedRef.current || document.visibilityState === "hidden") return;
    try {
      const res = await fetch(
        `/api/admin/checkin/roster?since=${encodeURIComponent(lastSyncedRef.current)}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const payload = await res.json();
      const updates = payload?.data?.updates || [];
      const syncedAt = payload?.data?.syncedAt || new Date().toISOString();
      lastSyncedRef.current = syncedAt;
      setLastSyncedAt(syncedAt);
      if (updates.length > 0) {
        setRoster((prev) => {
          const next = applyStatusUpdates(prev, updates);
          if (next !== prev) writeCachedRoster(next, syncedAt);
          return next;
        });
      }
    } catch {
      // Silent background sync — ignore transient hiccups.
    }
  }, []);

  // Initial mount: fetch fresh roster asynchronously (already hydrated from cache if present)
  useEffect(() => {
    let cancelled = false;
    async function hydrateFromServer() {
      try {
        const res = await fetch("/api/admin/checkin/roster", { cache: "no-store" });
        if (!res.ok) throw new Error("Could not load check-in roster");
        const payload = await res.json();
        if (cancelled) return;
        const rawStudents = payload?.data?.students || [];
        const syncedAt = payload?.data?.syncedAt || new Date().toISOString();
        const indexed = prepareStudentSearchIndex(rawStudents);
        setRoster(indexed);
        setLastSyncedAt(syncedAt);
        lastSyncedRef.current = syncedAt;
        writeCachedRoster(indexed, syncedAt);
      } catch (err) {
        if (cancelled) return;
        console.error("Check-in roster load error:", err);
        setLoadError("Could not load students. Check your connection and click Refresh.");
      } finally {
        if (!cancelled) setLoadingRoster(false);
      }
    }
    hydrateFromServer();
    return () => {
      cancelled = true;
    };
  }, []);

  // Background delta sync interval + focus refresh + relative clock tick
  useEffect(() => {
    const syncTimer = setInterval(syncDelta, DELTA_SYNC_MS);
    const clockTimer = setInterval(() => setNowTick(Date.now()), 10_000);
    const handleFocus = () => {
      if (lastSyncedRef.current) {
        const ageMs = Date.now() - new Date(lastSyncedRef.current).getTime();
        if (ageMs >= 5000) syncDelta();
      }
    };
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleFocus);
    return () => {
      clearInterval(syncTimer);
      clearInterval(clockTimer);
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleFocus);
    };
  }, [syncDelta]);

  // Auto-focus search input once roster is ready
  useEffect(() => {
    if (!loadingRoster && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [loadingRoster]);

  // Derived summaries & filtered list (instant in-memory)
  const summary = useMemo(() => computeCheckInSummary(roster), [roster]);

  const activeScopeSummary = useMemo(() => {
    if (!selectedIiit) return summary;
    const scoped = roster.filter((s) => s.iiitCode === selectedIiit);
    return computeCheckInSummary(scoped);
  }, [roster, selectedIiit, summary]);

  const deferredQuery = useDeferredValue(query);
  const isSearching = query !== deferredQuery;

  const queryTokens = useMemo(
    () => deferredQuery.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [deferredQuery],
  );

  const filtered = useMemo(
    () =>
      filterAndRankStudents(roster, {
        query: deferredQuery,
        iiit: selectedIiit,
        status: statusFilter,
        gender: genderFilter,
        sort: sortBy,
      }),
    [roster, deferredQuery, selectedIiit, statusFilter, genderFilter, sortBy],
  );

  const visibleRows = useMemo(
    () => filtered.rows.slice(0, visibleCount),
    [filtered.rows, visibleCount],
  );

  // Auto-select first matching student when query/filters change and current selection is not in view
  const activeSelectedId = useMemo(() => {
    if (selectedId && filtered.rows.some((r) => r.id === selectedId)) {
      return selectedId;
    }
    return filtered.rows[0]?.id ?? null;
  }, [filtered.rows, selectedId]);

  const displayedStudent = useMemo(() => {
    if (selectedId) {
      const exact = roster.find((s) => s.id === selectedId);
      if (exact) return exact;
    }
    if (activeSelectedId) {
      return roster.find((s) => s.id === activeSelectedId) || null;
    }
    return null;
  }, [roster, selectedId, activeSelectedId]);

  const handleFilterChange = (setter) => (value) => {
    setter(value);
    setVisibleCount(INITIAL_VISIBLE);
    setConfirmRemoveId(null);
    if (listContainerRef.current) listContainerRef.current.scrollTop = 0;
  };

  const resetAllFilters = () => {
    setQuery("");
    setSelectedIiit("");
    setStatusFilter("all");
    setGenderFilter("all");
    setSortBy("default");
    setVisibleCount(INITIAL_VISIBLE);
    searchInputRef.current?.focus();
  };

  const hasActiveFilters = Boolean(
    query.trim() || selectedIiit || statusFilter !== "all" || genderFilter !== "all",
  );

  // Optimistic Check-In
  const performCheckIn = useCallback(
    async (student, { fromUndoToast = false, foodPreference } = {}) => {
      if (!student || busyIds.has(student.id)) return;
      if (!FOOD_PREFERENCES.includes(foodPreference)) {
        showToast({ tone: "error", message: "Choose Veg or Non-veg to check in." });
        return;
      }
      const previous = {
        checkedIn: student.checkedIn,
        checkedInAt: student.checkedInAt,
        checkedInBy: student.checkedInBy,
        foodPreference: student.foodPreference || null,
      };
      const optimisticAt = new Date().toISOString();
      const actor = currentUser?.username || "desk";

      setBusyIds((prev) => new Set(prev).add(student.id));
      setConfirmRemoveId(null);
      setSelectedId(student.id);

      // Optimistic update
      setRoster((prev) =>
        applyStatusUpdates(prev, [
          {
            id: student.id,
            checkedIn: true,
            checkedInAt: optimisticAt,
            checkedInBy: actor,
            foodPreference,
          },
        ]),
      );

      try {
        const res = await fetch(`/api/admin/students/${student.id}/check-in`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ override: false, foodPreference }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(payload?.error || "Could not check in student");
        }
        const updated = payload.data;
        const syncedAt = new Date().toISOString();
        setRoster((prev) => {
          const next = applyStatusUpdates(prev, [
            {
              id: student.id,
              checkedIn: true,
              checkedInAt: updated.checkedInAt,
              checkedInBy: updated.checkedInBy,
              foodPreference: updated.foodPreference,
            },
          ]);
          writeCachedRoster(next, lastSyncedRef.current || syncedAt);
          return next;
        });

        if (!updated.wasAlreadyCheckedIn) {
          setSessionCount((c) => c + 1);
        }
        setRecentActions((prev) => [
          {
            key: `${student.id}-in-${Date.now()}`,
            studentId: student.id,
            studentName: student.studentName,
            rollNumber: student.rollNumber,
            iiitName: student.iiitName,
            type: "checkin",
            food: updated.foodPreference,
            at: updated.checkedInAt || optimisticAt,
          },
          ...prev.filter((item) => item.studentId !== student.id),
        ].slice(0, 8));

        if (onCheckInSuccess) onCheckInSuccess();

        showToast({
          tone: "success",
          message: updated.wasAlreadyCheckedIn
            ? `${student.studentName} was already checked in (${formatShortTime(updated.checkedInAt)}${updated.foodPreference ? `, ${foodLabel(updated.foodPreference)}` : ""}).`
            : `Checked in ${student.studentName} (${student.rollNumber}) · ${foodLabel(updated.foodPreference)}`,
          studentId: student.id,
          undoAction: "remove",
        });

        if (autoClearSearch && !fromUndoToast) {
          setQuery("");
          setVisibleCount(INITIAL_VISIBLE);
          requestAnimationFrame(() => {
            searchInputRef.current?.focus();
          });
        }
      } catch (err) {
        // Rollback
        setRoster((prev) =>
          applyStatusUpdates(prev, [{ id: student.id, ...previous }]),
        );
        showToast({
          tone: "error",
          message: err.message || "Could not check in student. Please retry.",
        });
      } finally {
        setBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(student.id);
          return next;
        });
      }
    },
    [busyIds, currentUser, onCheckInSuccess, showToast, autoClearSearch],
  );

  // Optimistic Remove Check-In
  const performRemoveCheckIn = useCallback(
    async (student) => {
      if (!student || busyIds.has(student.id)) return;
      const previous = {
        checkedIn: student.checkedIn,
        checkedInAt: student.checkedInAt,
        checkedInBy: student.checkedInBy,
        foodPreference: student.foodPreference || null,
      };

      setBusyIds((prev) => new Set(prev).add(student.id));
      setConfirmRemoveId(null);

      // Optimistic update
      setRoster((prev) =>
        applyStatusUpdates(prev, [
          {
            id: student.id,
            checkedIn: false,
            checkedInAt: null,
            checkedInBy: null,
            foodPreference: null,
          },
        ]),
      );

      try {
        const res = await fetch(`/api/admin/students/${student.id}/check-in`, {
          method: "DELETE",
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(payload?.error || "Could not remove check-in");
        }

        setRoster((prev) => {
          writeCachedRoster(prev, lastSyncedRef.current || new Date().toISOString());
          return prev;
        });
        setSessionCount((c) => Math.max(0, c - 1));
        setRecentActions((prev) => [
          {
            key: `${student.id}-out-${Date.now()}`,
            studentId: student.id,
            studentName: student.studentName,
            rollNumber: student.rollNumber,
            iiitName: student.iiitName,
            type: "removed",
            at: new Date().toISOString(),
          },
          ...prev.filter((item) => item.studentId !== student.id),
        ].slice(0, 8));

        if (onCheckInSuccess) onCheckInSuccess();

        showToast({
          tone: "neutral",
          message: `Removed check-in for ${student.studentName} (${student.rollNumber})`,
          studentId: student.id,
          // Re-checking in restores the meal choice that was just removed.
          undoAction: previous.foodPreference ? "checkin" : null,
          foodPreference: previous.foodPreference,
        });
      } catch (err) {
        // Rollback
        setRoster((prev) =>
          applyStatusUpdates(prev, [{ id: student.id, ...previous }]),
        );
        showToast({
          tone: "error",
          message: err.message || "Could not remove check-in. Please retry.",
        });
      } finally {
        setBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(student.id);
          return next;
        });
      }
    },
    [busyIds, onCheckInSuccess, showToast],
  );

  // Change the meal choice of a student who is already checked in
  const performChangeFood = useCallback(
    async (student, foodPreference) => {
      if (!student || !student.checkedIn || busyIds.has(student.id)) return;
      if (!FOOD_PREFERENCES.includes(foodPreference) || student.foodPreference === foodPreference) return;
      const previousFood = student.foodPreference || null;
      const keep = { checkedIn: true, checkedInAt: student.checkedInAt, checkedInBy: student.checkedInBy };

      setBusyIds((prev) => new Set(prev).add(student.id));
      setRoster((prev) => applyStatusUpdates(prev, [{ id: student.id, ...keep, foodPreference }]));

      try {
        const res = await fetch(`/api/admin/students/${student.id}/check-in`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ foodPreference }),
        });
        const payload = await res.json().catch(() => null);
        if (!res.ok) throw new Error(payload?.error || "Could not change the meal choice");
        setRoster((prev) => {
          writeCachedRoster(prev, lastSyncedRef.current || new Date().toISOString());
          return prev;
        });
        showToast({
          tone: "success",
          message: `${student.studentName}: meal changed to ${foodLabel(foodPreference)}`,
        });
      } catch (err) {
        setRoster((prev) => applyStatusUpdates(prev, [{ id: student.id, ...keep, foodPreference: previousFood }]));
        showToast({ tone: "error", message: err.message || "Could not change the meal choice. Please retry." });
      } finally {
        setBusyIds((prev) => {
          const next = new Set(prev);
          next.delete(student.id);
          return next;
        });
      }
    },
    [busyIds, showToast],
  );

  const vegButtonRef = useRef(null);

  // Keyboard shortcuts for high-speed laptop desk operation
  useEffect(() => {
    const handleKeyDown = (e) => {
      const target = e.target;
      const isSearchInput = target === searchInputRef.current;
      const isFormControl =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT");

      // Ctrl+K / Cmd+K or '/' focuses search
      if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !isFormControl)) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (e.key === "Escape") {
        if (confirmRemoveId !== null) {
          setConfirmRemoveId(null);
          return;
        }
        if (query) {
          setQuery("");
          setVisibleCount(INITIAL_VISIBLE);
          searchInputRef.current?.focus();
        }
        return;
      }

      // Arrow navigation in the student list (works from search input too)
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && (!isFormControl || isSearchInput)) {
        if (filtered.rows.length === 0) return;
        e.preventDefault();
        const currentIdx = filtered.rows.findIndex((r) => r.id === activeSelectedId);
        let nextIdx;
        if (e.key === "ArrowDown") {
          nextIdx = currentIdx < 0 ? 0 : Math.min(filtered.rows.length - 1, currentIdx + 1);
        } else {
          nextIdx = currentIdx <= 0 ? 0 : currentIdx - 1;
        }
        if (nextIdx >= visibleCount - 5) {
          setVisibleCount((v) => Math.min(filtered.rows.length, v + VISIBLE_STEP));
        }
        const nextRow = filtered.rows[nextIdx];
        if (nextRow) {
          setSelectedId(nextRow.id);
          setConfirmRemoveId(null);
          requestAnimationFrame(() => {
            rowRefs.current.get(nextRow.id)?.scrollIntoView({ block: "nearest" });
          });
        }
        return;
      }

      const candidate = displayedStudent;
      const canCheckIn = candidate && !candidate.checkedIn && !busyIds.has(candidate.id);

      // Enter from the search box (or the list) moves to the meal choice:
      // the Veg button is focused, Tab reaches Non-veg, Enter confirms.
      if (e.key === "Enter" && (isSearchInput || !isFormControl)) {
        if (target?.tagName === "BUTTON") return;
        if (canCheckIn) {
          e.preventDefault();
          vegButtonRef.current?.focus();
        }
        return;
      }

      // V / N check in with that meal, whenever the desk is not typing.
      const key = e.key.toLowerCase();
      if ((key === "v" || key === "n") && !isFormControl && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (canCheckIn) {
          e.preventDefault();
          performCheckIn(candidate, { foodPreference: key === "v" ? "veg" : "nonveg" });
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    filtered.rows,
    activeSelectedId,
    visibleCount,
    displayedStudent,
    busyIds,
    confirmRemoveId,
    query,
    performCheckIn,
  ]);

  const handleListScroll = (e) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 260) {
      if (visibleCount < filtered.rows.length) {
        setVisibleCount((v) => Math.min(filtered.rows.length, v + VISIBLE_STEP));
      }
    }
  };

  const handleCopyRoll = async (roll) => {
    try {
      await navigator.clipboard.writeText(roll);
      setCopiedRoll(true);
      setTimeout(() => setCopiedRoll(false), 1500);
    } catch {
      // Clipboard unavailable.
    }
  };

  const selectedInstituteName = selectedIiit
    ? summary.institutes.find((i) => i.iiitCode === selectedIiit)?.iiitName || selectedIiit
    : null;

  const isDisplayedBusy = displayedStudent ? busyIds.has(displayedStudent.id) : false;

  if (loadingRoster) {
    return (
      <section aria-labelledby="checkin-heading" aria-busy="true" className="space-y-4">
        <div className="card card-accent overflow-hidden">
          <div className="h-1.5 w-full overflow-hidden bg-ivory-dark">
            <div className="loading-bar-slide h-full rounded-full bg-brand-primary" />
          </div>
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center sm:py-20" role="status" aria-live="polite">
            <div className="flex h-14 w-14 items-center justify-center rounded-full border border-brand-primary/20 bg-green-wash text-brand-primary">
              <Loader2 className="h-7 w-7 animate-spin" aria-hidden="true" />
            </div>
            <p className="eyebrow mt-5">Preparing Check-in Desk</p>
            <h2 id="checkin-heading" className="heading-section mt-1 text-[2rem]">
              Loading Student Roster…
            </h2>
            <p className="mt-2 max-w-md text-sm text-ink-soft">
              Fetching all registered students and check-in statuses so search and filtering run instantly on this desk.
            </p>
            {/* Subtle skeleton preview */}
            <div className="mt-8 w-full max-w-2xl space-y-2.5 text-left" aria-hidden="true">
              {[1, 2, 3, 4].map((row) => (
                <div
                  key={row}
                  className="flex items-center justify-between gap-4 rounded-control border border-line bg-ivory/70 px-4 py-3 animate-pulse"
                >
                  <div className="space-y-2 flex-1">
                    <div className="h-3.5 w-44 rounded bg-ivory-dark" />
                    <div className="h-2.5 w-64 rounded bg-ivory-dark" />
                  </div>
                  <div className="h-7 w-20 rounded-control bg-ivory-dark" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="checkin-heading" className="space-y-4">
      {/* Top Progress & Desk Status Strip */}
      <div className="card card-accent p-4 sm:px-5 sm:py-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          {/* Left: Title + Live Progress */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="eyebrow">
                {selectedInstituteName ? `${selectedInstituteName} progress` : "On-site arrival desk"}
              </p>
              <span className="text-xs font-medium text-ink-muted">
                · {activeScopeSummary.pending} pending · Boys {activeScopeSummary.boysCheckedIn}/{activeScopeSummary.boysTotal} · Girls {activeScopeSummary.girlsCheckedIn}/{activeScopeSummary.girlsTotal}
              </span>
              <span className="inline-flex items-center gap-3 text-xs font-semibold text-ink-soft" aria-label={`Meals: ${activeScopeSummary.veg} veg, ${activeScopeSummary.nonVeg} non-veg`}>
                <span className="inline-flex items-center gap-1.5"><FoodMark value="veg" className="h-3 w-3" />Veg <strong className="tabular-nums text-ink">{activeScopeSummary.veg}</strong></span>
                <span className="inline-flex items-center gap-1.5"><FoodMark value="nonveg" className="h-3 w-3" />Non-veg <strong className="tabular-nums text-ink">{activeScopeSummary.nonVeg}</strong></span>
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-4">
              <h2 id="checkin-heading" className="sr-only">
                Student Check-in
              </h2>
              <div className="flex items-baseline gap-2">
                <span className="stat-number text-3xl text-brand-primary sm:text-4xl">
                  {activeScopeSummary.checkedIn}
                </span>
                <span className="font-display text-lg font-bold text-ink-muted">
                  / {activeScopeSummary.total}
                </span>
                <span className="chip ml-1">
                  {activeScopeSummary.percent}% checked in
                </span>
              </div>
              <div className="hidden h-2.5 flex-1 max-w-md overflow-hidden rounded-full bg-ivory-dark sm:block" role="progressbar" aria-label="Check-in progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={activeScopeSummary.percent}>
                <div
                  className="h-full rounded-full bg-brand-primary transition-[width] duration-300"
                  style={{ width: `${activeScopeSummary.percent}%` }}
                />
              </div>
            </div>
          </div>

          {/* Right: Session counter + Sync controls */}
          <div className="flex flex-wrap items-center gap-2.5 lg:shrink-0">
            <div className="flex items-center gap-2 rounded-control border border-line bg-ivory px-3 py-1.5 text-xs">
              <UserCheck className="h-3.5 w-3.5 text-brand-primary" aria-hidden="true" />
              <span className="text-ink-soft">This desk:</span>
              <strong className="font-bold tabular-nums text-ink">{sessionCount}</strong>
            </div>

            <div className="flex items-center gap-1.5 rounded-control border border-line bg-ivory px-3 py-1.5 text-xs text-ink-soft">
              <span
                className={`h-2 w-2 rounded-full ${
                  syncing ? "bg-brand-accent animate-pulse" : "bg-brand-primary"
                }`}
                aria-hidden="true"
              />
              <span>{syncing ? "Syncing…" : formatRelativeSync(lastSyncedAt, nowTick)}</span>
            </div>

            <button
              type="button"
              onClick={() => loadFullRoster()}
              disabled={syncing}
              className="btn btn-outline btn-sm gap-1.5"
              title="Reload full roster and latest statuses from all desks"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </div>

      {loadError && (
        <div role="alert" className="rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          {loadError}
        </div>
      )}

      {syncing && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 rounded-card border border-brand-accent/40 bg-gold-wash px-4 py-2.5 text-sm font-semibold text-ink"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-brand-primary" aria-hidden="true" />
          <span>Refreshing student roster and syncing latest check-ins from all desks…</span>
        </div>
      )}

      {/* Unified Filter & Search Toolbar */}
      <div className="card p-3.5 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          {/* Primary Instant Search */}
          <div className="relative flex-1 min-w-0">
            <label htmlFor="checkin-search" className="sr-only">
              Search student by name, roll number, institute, or sport
            </label>
            {isSearching ? (
              <Loader2
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-brand-primary"
                aria-hidden="true"
              />
            ) : (
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
            )}
            <input
              ref={searchInputRef}
              id="checkin-search"
              type="text"
              value={query}
              onChange={(e) => handleFilterChange(setQuery)(e.target.value)}
              placeholder="Search name, roll no. (or last digits), IIIT, or sport…"
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-control border border-line bg-white py-2.5 pl-10 pr-20 text-sm font-medium text-ink outline-none transition-colors placeholder:font-normal placeholder:text-ink-muted focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/20"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setVisibleCount(INITIAL_VISIBLE);
                  searchInputRef.current?.focus();
                }}
                className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-ink-muted hover:bg-ivory hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear</span>
              </button>
            ) : (
              <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-line bg-ivory px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink-muted sm:inline-block">
                /
              </kbd>
            )}
          </div>

          {/* Institute Selector */}
          <div className="w-full lg:w-[270px] shrink-0">
            <label htmlFor="checkin-institute" className="sr-only">
              Filter by institute
            </label>
            <select
              id="checkin-institute"
              value={selectedIiit}
              onChange={(e) => handleFilterChange(setSelectedIiit)(e.target.value)}
              className="w-full rounded-control border border-line bg-white px-3 py-2.5 text-sm font-medium text-ink outline-none transition-colors focus:border-brand-primary focus:ring-2 focus:ring-brand-primary/20"
            >
              <option value="">
                All Institutes ({summary.institutes.length})
              </option>
              {summary.institutes.map((inst) => (
                <option key={inst.iiitCode} value={inst.iiitCode}>
                  {inst.iiitName} ({inst.checkedIn}/{inst.total})
                  {inst.pending === 0 ? " ✓" : ""}
                </option>
              ))}
            </select>
          </div>

          {/* Status Segmented Control */}
          <div
            className="inline-flex shrink-0 rounded-control border border-line bg-ivory p-0.5"
            role="group"
            aria-label="Filter by check-in status"
          >
            {[
              ["all", "All", filtered.counts.all],
              ["pending", "Pending", filtered.counts.pending],
              ["checked_in", "Checked In", filtered.counts.checkedIn],
            ].map(([val, label, countVal]) => (
              <button
                key={val}
                type="button"
                onClick={() => handleFilterChange(setStatusFilter)(val)}
                className={`rounded-[7px] px-3 py-1.5 text-xs font-bold transition-colors ${
                  statusFilter === val
                    ? "bg-brand-primary text-white shadow-xs"
                    : "text-ink-soft hover:text-ink"
                }`}
              >
                {label}{" "}
                <span
                  className={`ml-0.5 tabular-nums ${
                    statusFilter === val ? "text-white/85" : "text-ink-muted"
                  }`}
                >
                  ({countVal})
                </span>
              </button>
            ))}
          </div>

          {/* Gender Filter */}
          <div
            className="inline-flex shrink-0 rounded-control border border-line bg-ivory p-0.5"
            role="group"
            aria-label="Filter by gender"
          >
            {[
              ["all", "All"],
              ["M", "Boys"],
              ["F", "Girls"],
            ].map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => handleFilterChange(setGenderFilter)(val)}
                className={`rounded-[7px] px-2.5 py-1.5 text-xs font-bold transition-colors ${
                  genderFilter === val
                    ? "bg-brand-dark text-white"
                    : "text-ink-soft hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Secondary QoL Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-2.5 text-xs text-ink-muted">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex cursor-pointer select-none items-center gap-2 font-medium text-ink-soft">
              <input
                type="checkbox"
                checked={autoClearSearch}
                onChange={(e) => toggleAutoClear(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-line text-brand-primary focus:ring-brand-primary"
              />
              Auto-clear &amp; focus search after check-in
            </label>

            <div className="flex items-center gap-1.5">
              <label htmlFor="checkin-sort" className="text-ink-muted">
                Sort:
              </label>
              <select
                id="checkin-sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="rounded border border-line bg-ivory px-2 py-0.5 text-xs font-semibold text-ink outline-none focus:border-brand-primary"
              >
                <option value="default">Best Match / Roll</option>
                <option value="name">Name (A–Z)</option>
                <option value="recent">Recently Checked In</option>
              </select>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="font-semibold text-brand-primary underline underline-offset-2 hover:text-brand-deep"
              >
                Reset filters
              </button>
            )}
          </div>

          <div className="hidden items-center gap-2 xl:flex">
            <Keyboard className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
            <span>
              <kbd className="rounded border border-line bg-ivory px-1 py-0.5 font-mono text-[10px]">/</kbd> Search
            </span>
            <span>·</span>
            <span>
              <kbd className="rounded border border-line bg-ivory px-1 py-0.5 font-mono text-[10px]">↑↓</kbd> Navigate
            </span>
            <span>·</span>
            <span>
              <kbd className="rounded border border-line bg-ivory px-1 py-0.5 font-mono text-[10px]">Enter</kbd> Choose meal
            </span>
            <span>·</span>
            <span>
              <kbd className="rounded border border-line bg-ivory px-1 py-0.5 font-mono text-[10px]">V</kbd> Veg
            </span>
            <span>·</span>
            <span>
              <kbd className="rounded border border-line bg-ivory px-1 py-0.5 font-mono text-[10px]">N</kbd> Non-veg
            </span>
            <span>·</span>
            <span>
              <kbd className="rounded border border-line bg-ivory px-1 py-0.5 font-mono text-[10px]">Esc</kbd> Clear
            </span>
          </div>
        </div>
      </div>

      {/* Main Split-Pane Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left/Center: High-Density Student List */}
        <div className="card relative flex flex-col overflow-hidden lg:col-span-7 xl:col-span-8 lg:h-[calc(100vh-305px)] lg:min-h-[480px] lg:max-h-[780px]">
          {(syncing || isSearching) && (
            <div className="h-1 w-full shrink-0 overflow-hidden bg-ivory-dark" aria-hidden="true">
              <div className="loading-bar-slide h-full rounded-full bg-brand-primary" />
            </div>
          )}
          <div className="flex items-center justify-between border-b border-line bg-ivory px-4 py-2.5 text-xs font-semibold text-ink-soft">
            <span className="flex items-center gap-2">
              {isSearching ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-primary" aria-hidden="true" />
                  <span className="text-brand-primary">Searching…</span>
                </>
              ) : syncing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-primary" aria-hidden="true" />
                  <span className="text-brand-primary">Updating roster…</span>
                </>
              ) : (
                `${filtered.rows.length} matching student${filtered.rows.length === 1 ? "" : "s"}`
              )}
            </span>
            {filtered.rows.length > visibleRows.length && (
              <span className="text-ink-muted">
                Showing {visibleRows.length} of {filtered.rows.length} (scroll for more)
              </span>
            )}
          </div>

          <div
            ref={listContainerRef}
            onScroll={handleListScroll}
            className={`relative flex-1 divide-y divide-line overflow-y-auto bg-paper transition-opacity duration-150 ${
              isSearching ? "opacity-65" : "opacity-100"
            }`}
            role="listbox"
            aria-label="Matching students"
          >
            {syncing && (
              <div
                className="sticky top-0 z-10 flex items-center justify-center bg-paper/80 px-4 py-3 backdrop-blur-[1px] border-b border-brand-primary/20"
                role="status"
              >
                <div className="inline-flex items-center gap-2 rounded-full border border-brand-primary/25 bg-green-wash px-3.5 py-1 text-xs font-bold text-brand-primary shadow-xs">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Syncing latest student roster…</span>
                </div>
              </div>
            )}
            {visibleRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <p className="text-sm font-bold text-ink">No matching students</p>
                <p className="mt-1 max-w-sm text-xs text-ink-muted">
                  Try searching by partial name, last 3–4 digits of roll number, or switch the institute/status filter.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="btn btn-outline btn-sm mt-4"
                  >
                    Clear all filters
                  </button>
                )}
              </div>
            ) : (
              visibleRows.map((student) => {
                const isSelected = displayedStudent?.id === student.id;
                const isBusy = busyIds.has(student.id);
                return (
                  <div
                    key={student.id}
                    ref={(el) => {
                      if (el) rowRefs.current.set(student.id, el);
                      else rowRefs.current.delete(student.id);
                    }}
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={0}
                    onClick={() => {
                      setSelectedId(student.id);
                      setConfirmRemoveId(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedId(student.id);
                        setConfirmRemoveId(null);
                      }
                    }}
                    className={`group flex cursor-pointer items-center justify-between gap-3 border-l-[3px] px-4 py-2.5 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-primary ${
                      isSelected
                        ? "border-l-brand-primary bg-green-wash/60"
                        : "border-l-transparent hover:bg-ivory/80"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-bold text-ink">
                          <HighlightText text={student.studentName} tokens={queryTokens} />
                        </p>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            student.studentGender === "F"
                              ? "bg-gold-wash text-gold-text"
                              : "bg-ivory-dark text-ink-soft"
                          }`}
                        >
                          {student.studentGender}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-soft">
                        <span className="font-mono font-semibold text-ink">
                          <HighlightText text={student.rollNumber} tokens={queryTokens} />
                        </span>
                        <span className="text-line">·</span>
                        <span className="truncate">
                          <HighlightText text={student.iiitName} tokens={queryTokens} />
                        </span>
                        {student.events?.length > 0 && (
                          <>
                            <span className="hidden text-line sm:inline">·</span>
                            <span className="hidden text-ink-muted sm:inline">
                              {student.events.length} {student.events.length === 1 ? "event" : "events"}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Inline 1-Click Action */}
                    <div className="flex shrink-0 items-center gap-2">
                      {student.checkedIn ? (
                        <div className="flex items-center gap-1.5 rounded-full border border-green-200 bg-green-wash px-2.5 py-1 text-xs font-bold text-brand-primary">
                          {student.foodPreference ? (
                            <FoodMark value={student.foodPreference} />
                          ) : (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          )}
                          <span>Checked In{student.foodPreference ? ` · ${foodLabel(student.foodPreference)}` : ""}</span>
                          {student.checkedInAt && (
                            <span className="hidden font-normal text-brand-primary/80 sm:inline">
                              · {formatShortTime(student.checkedInAt)}
                            </span>
                          )}
                        </div>
                      ) : isBusy ? (
                        <span className="inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-ink-muted">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          Saving…
                        </span>
                      ) : (
                        <div className="flex items-center gap-1.5" role="group" aria-label={`Check in ${student.studentName} with meal`}>
                          {FOOD_PREFERENCES.map((food) => (
                            <button
                              key={food}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedId(student.id);
                                performCheckIn(student, { foodPreference: food });
                              }}
                              className={`btn btn-sm min-h-8 gap-1.5 border px-2.5 py-1 text-xs ${FOOD_BUTTON_CLASS[food]}`}
                              title={`Check in as ${foodLabel(food)}`}
                            >
                              {foodLabel(food)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Pane: Sticky Inspector + Recent Desk Activity */}
        <div className="flex flex-col gap-4 lg:col-span-5 xl:col-span-4 lg:h-[calc(100vh-305px)] lg:min-h-[480px] lg:max-h-[780px]">
          {/* Selected Student Inspector */}
          <div className="card card-accent flex-1 overflow-y-auto p-5">
            {!displayedStudent ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-ivory-dark text-brand-primary">
                  <UserCheck className="h-5 w-5" aria-hidden="true" />
                </div>
                <h3 className="heading-card">Select a Student</h3>
                <p className="mt-1 max-w-xs text-xs text-ink-soft">
                  Search by name or roll number, then choose <strong>Veg</strong> or <strong>Non-veg</strong> to check the student in.
                </p>
              </div>
            ) : (
              <div className="flex h-full flex-col justify-between gap-4">
                <div>
                  {/* Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="eyebrow truncate">{displayedStudent.iiitName}</p>
                      <h3 className="mt-1 font-display text-2xl font-extrabold uppercase leading-tight tracking-wide text-ink">
                        {displayedStudent.studentName}
                      </h3>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider ${
                        displayedStudent.checkedIn
                          ? "border border-green-300 bg-green-wash text-brand-primary"
                          : "border border-amber-200 bg-amber-50 text-amber-800"
                      }`}
                    >
                      {displayedStudent.checkedIn ? "Checked In" : "Pending"}
                    </span>
                  </div>

                  {/* Metadata */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 text-sm">
                    <button
                      type="button"
                      onClick={() => handleCopyRoll(displayedStudent.rollNumber)}
                      title="Copy roll number"
                      className="inline-flex items-center gap-1.5 rounded-control border border-line bg-ivory px-2.5 py-1 font-mono text-xs font-bold text-ink transition-colors hover:border-brand-primary/50"
                    >
                      <span>{displayedStudent.rollNumber}</span>
                      {copiedRoll ? (
                        <Check className="h-3 w-3 text-brand-primary" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3 w-3 text-ink-muted" aria-hidden="true" />
                      )}
                    </button>
                    <span className={`chip ${displayedStudent.studentGender === "F" ? "chip-gold" : ""}`}>
                      {displayedStudent.studentGender === "F" ? "Female (F)" : "Male (M)"}
                    </span>
                  </div>

                  {/* Registered Events */}
                  <div className="mt-4 border-t border-line pt-3.5">
                    <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                      Registered Events ({displayedStudent.events?.length || 0})
                    </p>
                    {displayedStudent.events?.length > 0 ? (
                      <ul className="flex flex-wrap gap-1.5">
                        {displayedStudent.events.map((ev) => (
                          <li
                            key={`${ev.sportId}:${ev.eventId}:${ev.eventGender}`}
                            className={`chip text-[11px] ${ev.isReserve ? "chip-gold" : ""}`}
                          >
                            {getSportName(ev.sportId)}
                            {ev.eventId !== "team" &&
                              ` · ${getEventName(ev.sportId, ev.eventId, ev.eventGender)}`}
                            {` (${getCategoryLabel(ev.eventGender)}${ev.isReserve ? ", Reserve" : ""})`}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-ink-muted">No event entries listed.</p>
                    )}
                  </div>
                </div>

                {/* Primary Check-In / Remove Check-In Action Area */}
                <div className="border-t border-line pt-4">
                  {!displayedStudent.checkedIn ? (
                    <div>
                      <p id="meal-choice-label" className="mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">
                        Choose meal to check in
                      </p>
                      {isDisplayedBusy ? (
                        <div className="flex items-center justify-center gap-2 rounded-control border border-line bg-ivory py-3 text-sm font-semibold text-ink-soft">
                          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                          <span>Checking in…</span>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2.5" role="group" aria-labelledby="meal-choice-label">
                          {FOOD_PREFERENCES.map((food) => (
                            <button
                              key={food}
                              ref={food === "veg" ? vegButtonRef : undefined}
                              type="button"
                              onClick={() => performCheckIn(displayedStudent, { foodPreference: food })}
                              className={`btn justify-center gap-2 border py-3 text-base focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-highlight ${FOOD_BUTTON_CLASS[food]}`}
                            >
                              <FoodMark value={food} className="h-4 w-4" />
                              <span>{foodLabel(food)}</span>
                              <kbd className="ml-1 hidden rounded bg-white/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white sm:inline-block">
                                {food === "veg" ? "V" : "N"}
                              </kbd>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="rounded-control border border-green-200 bg-green-wash/80 px-3.5 py-3">
                        <div className="flex items-center gap-2 text-sm font-bold text-brand-primary">
                          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Checked In</span>
                        </div>
                        <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-ink-soft">
                          <Clock className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                          <span>
                            {formatTimestamp(displayedStudent.checkedInAt)}
                            {displayedStudent.checkedInBy ? ` · by ${displayedStudent.checkedInBy}` : ""}
                          </span>
                        </p>
                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-green-200 pt-2.5">
                          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-ink">
                            {displayedStudent.foodPreference ? (
                              <>
                                <FoodMark value={displayedStudent.foodPreference} className="h-4 w-4" />
                                {foodLabel(displayedStudent.foodPreference)}
                              </>
                            ) : (
                              <span className="text-amber-800">Meal not recorded</span>
                            )}
                          </span>
                          <div className="flex items-center gap-1.5" role="group" aria-label="Change meal">
                            {FOOD_PREFERENCES.filter((food) => food !== displayedStudent.foodPreference).map((food) => (
                              <button
                                key={food}
                                type="button"
                                disabled={isDisplayedBusy}
                                onClick={() => performChangeFood(displayedStudent, food)}
                                className="btn btn-outline btn-sm gap-1.5 px-2.5 py-1 text-xs"
                              >
                                <FoodMark value={food} className="h-3 w-3" />
                                {displayedStudent.foodPreference ? `Change to ${foodLabel(food)}` : `Set ${foodLabel(food)}`}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {confirmRemoveId === displayedStudent.id ? (
                        <div className="rounded-control border border-red-200 bg-red-50 p-3">
                          <p className="text-xs font-semibold text-red-900">
                            Remove check-in for {displayedStudent.studentName}?
                          </p>
                          <div className="mt-2.5 flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isDisplayedBusy}
                              onClick={() => performRemoveCheckIn(displayedStudent)}
                              className="btn btn-sm flex-1 bg-red-700 text-white hover:bg-red-800"
                            >
                              {isDisplayedBusy ? "Removing…" : "Confirm Remove"}
                            </button>
                            <button
                              type="button"
                              disabled={isDisplayedBusy}
                              onClick={() => setConfirmRemoveId(null)}
                              className="btn btn-outline btn-sm"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isDisplayedBusy}
                          onClick={() => setConfirmRemoveId(displayedStudent.id)}
                          className="btn btn-sm w-full border-red-200 bg-white text-red-700 hover:border-red-300 hover:bg-red-50"
                        >
                          <UserMinus className="h-4 w-4" aria-hidden="true" />
                          <span>Remove Check-in</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Recent Desk Activity */}
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line bg-ivory px-4 py-2 text-xs font-bold uppercase tracking-[0.06em] text-ink-muted">
              <span>Recent at this desk</span>
              {recentActions.length > 0 && (
                <span className="font-mono text-[11px]">{recentActions.length}</span>
              )}
            </div>
            {recentActions.length === 0 ? (
              <p className="px-4 py-3.5 text-xs text-ink-muted">
                Students you check in or undo will appear here for quick access.
              </p>
            ) : (
              <ul className="max-h-[168px] divide-y divide-line overflow-y-auto bg-paper">
                {recentActions.map((item) => {
                  const liveStudent = roster.find((s) => s.id === item.studentId);
                  return (
                    <li
                      key={item.key}
                      className="flex items-center justify-between gap-2 px-4 py-2 text-xs hover:bg-ivory/70"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(item.studentId);
                          setConfirmRemoveId(null);
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate font-bold text-ink">{item.studentName}</p>
                        <p className="truncate text-[11px] text-ink-muted">
                          <span className="font-mono">{item.rollNumber}</span> ·{" "}
                          {item.type === "checkin" ? `Checked in${item.food ? ` (${foodLabel(item.food)})` : ""}` : "Removed"} ·{" "}
                          {formatShortTime(item.at)}
                        </p>
                      </button>
                      {liveStudent && item.type === "checkin" && liveStudent.checkedIn && (
                        <button
                          type="button"
                          disabled={busyIds.has(liveStudent.id)}
                          onClick={() => performRemoveCheckIn(liveStudent)}
                          className="shrink-0 rounded border border-line bg-ivory px-2 py-1 text-[11px] font-semibold text-ink-soft hover:border-red-300 hover:bg-red-50 hover:text-red-700"
                          title="Undo check-in"
                        >
                          Undo
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* Floating Action Toast with 1-Click Undo */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 flex max-w-md items-center gap-3 rounded-card border px-4 py-3 text-sm font-semibold shadow-lg ${
            toast.tone === "error"
              ? "border-red-300 bg-red-900 text-white"
              : "border-brand-highlight/40 bg-brand-dark text-white"
          }`}
        >
          <span className="flex-1">{toast.message}</span>
          {toast.undoAction && toast.studentId && (
            <button
              type="button"
              onClick={() => {
                const target = rosterRef.current.find((s) => s.id === toast.studentId);
                if (!target) return;
                setToast(null);
                if (toast.undoAction === "remove") {
                  performRemoveCheckIn(target);
                } else {
                  performCheckIn(target, { fromUndoToast: true, foodPreference: toast.foodPreference });
                }
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-control bg-brand-highlight px-2.5 py-1 text-xs font-extrabold text-ink hover:bg-[#e8b80f]"
            >
              <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{toast.undoAction === "remove" ? "Undo" : "Re-check in"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="shrink-0 rounded p-1 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}

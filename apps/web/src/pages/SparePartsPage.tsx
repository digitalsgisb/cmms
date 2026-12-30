import { PageSkeleton } from "../components/Skeleton";
import {
  Activity,
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ChevronDown,
  Cable,
  Cog,
  Droplet,
  Droplets,
  Fan,
  Wind,
  Wrench,
  Zap,
  ClipboardCopy,
  Download,
  ExternalLink,
  ArrowLeft,
  ClipboardList,
  Pencil,
  History,
  Minus,
  Package,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  Settings2,
  Warehouse,
  X
} from "lucide-react";
import type { IScannerControls } from "@zxing/browser";
import QRCode from "qrcode";
import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { SparePart, SparePartDetail, StockMovementDetail, StockMovementType, WorkOrder } from "@sugi-cmms/shared";
import { api } from "../api/client";
import { useCurrentUser } from "../state/UserContext";
import { formatDateTime } from "../utils/format";
import { LABEL_HELP_URL, LABEL_MAX_QTY, LabelServiceUnreachable, labelCodeProblem, labelToken, printLabels, setLabelToken } from "../utils/labelPrinter";
import { useLiveRefresh } from "../hooks/useLiveRefresh";
import {
  compareParts,
  type DataGap,
  gapLabel,
  gaugeGeometry,
  hasGap,
  movingLabel,
  partName,
  reorderCsv,
  type SpareSort,
  type StockTier,
  stockTier,
  suggestedOrder,
  tierLabel
} from "../utils/spareTriage";
import { type PartFormRequest, type PartFormValues, SparePartForm } from "./SparePartForm";
import "./spare-parts.css";

type SpareView = "dashboard" | "inventory" | "scanner" | "detail";
type TierFilter = "active" | StockTier;
type AdjustmentType = Exclude<StockMovementType, "issue">;
type IssueFeedback = {
  state: "loading" | "success" | "error";
  title: string;
  detail: string;
  helpUrl?: string;
};
const spareStaticRoutes = new Set(["scanner", "inventory", "setup"]);

const money = new Intl.NumberFormat("en-MY", {
  style: "currency",
  currency: "MYR",
  maximumFractionDigits: 0
});

function numberText(value: number) {
  return new Intl.NumberFormat("en-MY", { maximumFractionDigits: 2 }).format(value || 0);
}

const tierFilters: TierFilter[] = ["active", "out", "low", "nomin", "ok", "inactive"];
const sortLabels: Record<SpareSort, string> = {
  priority: "Most urgent first",
  stock: "Lowest stock first",
  name: "Name A–Z",
  itemNo: "Item number"
};
const groupPageSize = 20;

/**
 * Runs a layout change as a view transition, so cards glide to their new grid
 * places instead of jumping. Falls back to an instant change where unsupported
 * or when the person prefers reduced motion.
 */
function withLayoutTransition(update: () => void) {
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (reduceMotion || document.hidden || typeof document.startViewTransition !== "function") {
    update();
    return;
  }
  const transition = document.startViewTransition(() => flushSync(update));
  // A skipped animation (tab hidden mid-way, another transition starting) still applies the update.
  transition.ready.catch(() => undefined);
  transition.finished.catch(() => undefined);
}

/** A recognisable icon per category, matched on the masterlist's category name. */
function categoryIcon(name: string) {
  const key = name.toUpperCase();
  if (key.includes("WATERJET")) return Droplets;
  if (key.includes("LUBRIC")) return Droplet;
  if (key.includes("ELECTRIC")) return Zap;
  if (key.includes("WIRE") || key.includes("CABLE")) return Cable;
  if (key.includes("MOTOR")) return Fan;
  if (key.includes("PNEUMATIC")) return Wind;
  if (key.includes("BEARING") || key.includes("GEAR") || key.includes("BELT")) return Cog;
  if (key.includes("MECH")) return Wrench;
  return Package;
}

function plural(count: number, one: string, many: string) {
  return `${numberText(count)} ${count === 1 ? one : many}`;
}

/** Stock on a rail from zero to max, with the minimum marked as a tick. */
function StockGauge({ part }: { part: SparePart }) {
  const { fill, min } = gaugeGeometry(part);
  return (
    <span className={`stock-gauge tier-${stockTier(part)}`} aria-hidden="true">
      <i style={{ width: `${fill}%` }} />
      {min !== null ? <b style={{ left: `${min}%` }} /> : null}
    </span>
  );
}

function stockFigure(part: SparePart) {
  const unit = part.uom || "unit";
  return part.minStock > 0
    ? `${numberText(part.currentStock)} ${unit}, min ${numberText(part.minStock)}`
    : `${numberText(part.currentStock)} ${unit}`;
}

function PartRow({ part, onIssue, showCategory = true, pending = false, isNew = false, selected, onToggleSelect }: { part: SparePart; onIssue?: () => void; showCategory?: boolean; pending?: boolean; isNew?: boolean; selected?: boolean; onToggleSelect?: () => void }) {
  const tier = stockTier(part);
  const rank = (part.partRank || "").trim().toUpperCase();
  return (
    <article className={`part-row tier-${tier} ${pending ? "is-pending" : ""} ${isNew ? "is-new" : ""} ${onToggleSelect ? "is-selectable" : ""} ${selected ? "is-selected" : ""}`} aria-busy={pending || undefined}>
      {onToggleSelect ? (
        <label className="part-row-select">
          <input type="checkbox" checked={Boolean(selected)} onChange={onToggleSelect} />
          <span className="sr-only">Select {part.itemNo} for label printing</span>
        </label>
      ) : null}
      <Link to={`/spare-parts/${encodeURIComponent(part.itemNo)}`} aria-label={`${partName(part)}, ${part.itemNo}. ${tierLabel[tier]}, ${stockFigure(part)}`}>
        <span className="part-row-name">
          <strong>{partName(part)}{isNew ? <em className="new-tag">New</em> : null}</strong>
          <small>{part.itemNo}{showCategory ? ` · ${part.category || "Uncategorised"}` : ""}{movingLabel(part) ? ` · ${movingLabel(part)}` : ""}</small>
        </span>
        <span className="part-row-stock">
          <strong>{numberText(part.currentStock)}<small> {part.uom || "unit"}</small></strong>
          <small>{pending ? "Saving…" : part.minStock > 0 ? `min ${numberText(part.minStock)}` : "no min"}</small>
        </span>
        {rank ? <span className={`rank-badge rank-${rank.toLowerCase()}`} title={`Part rank ${rank}`}>{rank}</span> : <span className="rank-badge rank-none" aria-hidden="true" />}
        <StockGauge part={part} />
      </Link>
      {onIssue ? (
        // Only parts with stock can be issued; an empty slot keeps the rows aligned.
        part.currentStock > 0 && part.active ? (
          <button type="button" className="part-row-issue" onClick={onIssue} title="Issue this part to a work order">
            <QrCode size={16} aria-hidden="true" />
            <span>Issue</span>
          </button>
        ) : <span className="part-row-issue-slot" aria-hidden="true" />
      ) : null}
    </article>
  );
}

function downloadText(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function canIssueAgainst(workOrder: WorkOrder) {
  return !["resolved", "closed", "cancelled"].includes(workOrder.status);
}

function normalizeQrLookupValue(value: string) {
  const query = value.trim();
  if (!query) {
    return query;
  }

  try {
    const url = new URL(query, window.location.origin);
    const segments = url.pathname.split("/").filter(Boolean);
    const spareIndex = segments.findIndex((segment) => segment.toLowerCase() === "spare-parts");
    if (spareIndex === -1) {
      return query;
    }

    if (segments[spareIndex + 1]?.toLowerCase() === "issue" && segments[spareIndex + 2]) {
      return decodeURIComponent(segments[spareIndex + 2]);
    }

    const maybeItemNo = segments[spareIndex + 1];
    if (maybeItemNo && !spareStaticRoutes.has(maybeItemNo)) {
      return decodeURIComponent(maybeItemNo);
    }
  } catch {
    return query;
  }

  return query;
}

export function SparePartsPage() {
  const { currentUser } = useCurrentUser();
  const params = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const routeItemNo = params.itemNo || "";
  const issueRoute = location.pathname.startsWith("/spare-parts/issue/");
  const canManage = currentUser ? ["executive", "admin", "developer"].includes(currentUser.role) : false;
  const canIssue = currentUser ? currentUser.role !== "requester" : false;
  const technicianMode = currentUser?.role === "technician";
  const view: SpareView =
    technicianMode || issueRoute || location.pathname.startsWith("/spare-parts/scanner")
      ? "scanner"
      : location.pathname.startsWith("/spare-parts/inventory")
        ? "inventory"
        : routeItemNo
          ? "detail"
          : "dashboard";

  const [parts, setParts] = useState<SparePart[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [detail, setDetail] = useState<SparePartDetail | null>(null);
  // True while the full record (suppliers, history) loads behind a part shown from the list.
  const [detailSyncing, setDetailSyncing] = useState(false);
  const routeItemRef = useRef(routeItemNo);
  routeItemRef.current = routeItemNo;
  const [summary, setSummary] = useState({
    totalParts: 0,
    lowStock: 0,
    outOfStock: 0,
    totalValue: 0,
    unsyncedMovements: 0
  });
  const [recentMovements, setRecentMovements] = useState<SparePartDetail["movements"]>([]);
  const [myMovements, setMyMovements] = useState<StockMovementDetail[]>([]);
  const [technicianPartView, setTechnicianPartView] = useState<"issue" | "history">("issue");
  // Inventory filters live in the URL so they survive opening a part and coming back.
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get("q") || "";
  const category = searchParams.get("cat") || "all";
  const tierParam = searchParams.get("show") as TierFilter | null;
  const tierFilter: TierFilter = tierParam && tierFilters.includes(tierParam) ? tierParam : "active";
  const sortParam = searchParams.get("sort") as SpareSort | null;
  const sort: SpareSort = sortParam && sortParam in sortLabels ? sortParam : "priority";
  const gapParam = searchParams.get("gap") as DataGap | null;
  const gapFilter: DataGap | null = gapParam && gapParam in gapLabel ? gapParam : null;
  // Category cards: explicit open/closed choices and how many rows each card shows.
  const [groupOpen, setGroupOpen] = useState<Record<string, boolean>>({});
  // Cards whose parts list is folding away; they stay open until the fold finishes.
  const [closingGroups, setClosingGroups] = useState<Set<string>>(() => new Set());
  const closingRef = useRef(new Set<string>());

  function toggleGroup(name: string, open: boolean) {
    if (!open) {
      withLayoutTransition(() => setGroupOpen((current) => ({ ...current, [name]: true })));
      return;
    }
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) {
      setGroupOpen((current) => ({ ...current, [name]: false }));
      return;
    }
    closingRef.current.add(name);
    setClosingGroups((current) => new Set(current).add(name));
    // Safety net in case the fold's animationend never fires.
    window.setTimeout(() => finishClosing(name), 700);
  }

  // Step two of closing: once the list has folded, shrink the card back into the grid.
  function finishClosing(name: string) {
    if (!closingRef.current.delete(name)) return;
    withLayoutTransition(() => {
      setGroupOpen((current) => ({ ...current, [name]: false }));
      setClosingGroups((current) => {
        const next = new Set(current);
        next.delete(name);
        return next;
      });
    });
  }
  const [groupShown, setGroupShown] = useState<Record<string, number>>({});

  function setFilter(key: string, value: string, fallback = "") {
    const next = new URLSearchParams(searchParams);
    if (!value || value === fallback) next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
  }
  const [qrText, setQrText] = useState("");
  const [qrMatches, setQrMatches] = useState<SparePart[]>([]);
  const [issuePart, setIssuePart] = useState<SparePart | null>(null);
  const [manualPartSearch, setManualPartSearch] = useState("");
  const [issueWorkOrderId, setIssueWorkOrderId] = useState("");
  const [issueQuantity, setIssueQuantity] = useState("1");
  const [issueNote, setIssueNote] = useState("");
  const [adjustType, setAdjustType] = useState<AdjustmentType>("restock");
  const [adjustQuantity, setAdjustQuantity] = useState("1");
  const [adjustNote, setAdjustNote] = useState("");
  const [qrSvg, setQrSvg] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  // Parts whose stock was changed optimistically and is still waiting on the server.
  const [pendingItems, setPendingItems] = useState<Set<string>>(() => new Set());
  const pendingRef = useRef(new Map<string, number>());
  const [partForm, setPartForm] = useState<PartFormRequest | null>(null);
  // Parts added in this visit: shown first in their card so the new row is visible at once.
  const [recentlyAdded, setRecentlyAdded] = useState<string[]>([]);
  const [issueFeedback, setIssueFeedback] = useState<IssueFeedback | null>(null);
  const [labelQty, setLabelQty] = useState("1");
  const [labelSelecting, setLabelSelecting] = useState(false);
  const [labelSelection, setLabelSelection] = useState<string[]>([]);
  const [labelBusy, setLabelBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [scanDetected, setScanDetected] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scannerControlsRef = useRef<IScannerControls | null>(null);
  const scanCloseTimerRef = useRef<number | null>(null);
  const issueFeedbackTimerRef = useRef<number | null>(null);

  function clearIssueFeedbackTimer() {
    if (issueFeedbackTimerRef.current) {
      window.clearTimeout(issueFeedbackTimerRef.current);
      issueFeedbackTimerRef.current = null;
    }
  }

  function showIssueFeedback(feedback: IssueFeedback, timeoutMs = 2800) {
    clearIssueFeedbackTimer();
    setIssueFeedback(feedback);

    if (feedback.state !== "loading") {
      issueFeedbackTimerRef.current = window.setTimeout(() => {
        setIssueFeedback(null);
        issueFeedbackTimerRef.current = null;
      }, timeoutMs);
    }
  }

  function toggleLabelSelection(itemNo: string) {
    setLabelSelection((current) => current.includes(itemNo) ? current.filter((code) => code !== itemNo) : [...current, itemNo]);
  }

  function labelQuantity() {
    const qty = Math.floor(Number(labelQty));
    return Number.isFinite(qty) && qty >= 1 && qty <= LABEL_MAX_QTY ? qty : 0;
  }

  async function printPartLabels(codes: string[]) {
    const qty = labelQuantity();
    if (!qty) {
      showIssueFeedback({ state: "error", title: "Check the quantity", detail: `Labels per part must be 1-${LABEL_MAX_QTY}.` }, 4000);
      return false;
    }
    const problem = codes.map(labelCodeProblem).find(Boolean);
    if (problem) {
      showIssueFeedback({ state: "error", title: "Can't print this code", detail: problem }, 6000);
      return false;
    }
    const total = qty * codes.length;
    setLabelBusy(true);
    showIssueFeedback({ state: "loading", title: "Printing labels", detail: `Sending ${plural(total, "label", "labels")} to the label printer.` });
    try {
      const printed = await printLabels(codes.map((part_code) => {
        const part = detail?.itemNo === part_code ? detail : parts.find((item) => item.itemNo === part_code);
        const name = part ? partName(part) : "";
        // partName falls back to the item number, which is already on the label.
        return { part_code, part_name: name === part_code ? "" : name.slice(0, 200), qty };
      }));
      showIssueFeedback({ state: "success", title: "Sent to printer", detail: codes.length === 1 ? `${plural(printed, "label", "labels")} for ${codes[0]}.` : `${plural(printed, "label", "labels")} for ${plural(codes.length, "part", "parts")}.` });
      return true;
    } catch (printError) {
      if (printError instanceof LabelServiceUnreachable) {
        showIssueFeedback({ state: "error", title: "Label printer service not running on this PC", detail: "Start the CMMS label service on the PC with the label printer, then try again.", helpUrl: LABEL_HELP_URL }, 9000);
      } else {
        showIssueFeedback({ state: "error", title: "Label not printed", detail: printError instanceof Error ? printError.message : "The printer service returned an error." }, 7000);
      }
      return false;
    } finally {
      setLabelBusy(false);
    }
  }

  function editLabelToken() {
    const value = window.prompt("Print token for the label service on this PC (leave empty if none). It is saved in this browser only.", labelToken());
    if (value === null) return;
    setLabelToken(value);
    setMessage(value.trim() ? "Print token saved for this browser." : "Print token cleared.");
  }

  function renderLabelQuantity() {
    return (
      <label className="label-qty-field">
        <span>Labels</span>
        <input type="number" min="1" max={LABEL_MAX_QTY} step="1" value={labelQty} onChange={(event) => setLabelQty(event.target.value)} aria-label="Number of labels per part" />
      </label>
    );
  }

  function vibratePhone(pattern: number | number[]) {
    const vibratingNavigator = navigator as Navigator & {
      vibrate?: (pattern: number | number[]) => boolean;
    };

    vibratingNavigator.vibrate?.(pattern);
  }

  const [inventoryLoading, setInventoryLoading] = useState(true);

  async function loadInventory() {
    const inventory = await api.spareInventory();
    setParts((current) => {
      const fresh = inventory.parts.map((part) => keepPendingPart(part, current.find((item) => item.itemNo === part.itemNo)));
      const freshIds = new Set(fresh.map((part) => part.itemNo));
      // A part added a moment ago may not be in this response yet; keep it while it saves.
      const stillSaving = current.filter((part) => pendingRef.current.has(part.itemNo) && !freshIds.has(part.itemNo));
      return [...stillSaving, ...fresh];
    });
    setSummary(inventory.summary);
    setRecentMovements(inventory.recentMovements);
  }

  async function loadDetail(itemNo: string) {
    const nextDetail = await api.sparePart(itemNo);
    // Opening another part while this one loads: drop the late answer.
    if (routeItemRef.current !== itemNo) return;
    setDetail((current) => keepPendingPart(nextDetail, current));
    if (issueRoute) {
      setIssuePart((current) => keepPendingPart(nextDetail, current));
    }
  }

  async function loadMyMovements() {
    if (!currentUser || currentUser.role === "requester") return;
    setMyMovements(await api.spareMovementsForActor(currentUser.id));
  }

  useLiveRefresh(["spare-parts"], async () => {
    await loadInventory();
    if (routeItemNo && !["setup", "scanner", "inventory"].includes(routeItemNo)) await loadDetail(routeItemNo);
    if (technicianMode) await loadMyMovements();
  });
  useLiveRefresh(["work-orders"], async () => setWorkOrders(await api.workOrders()));

  useEffect(() => {
    loadInventory().catch((error) => setError(error instanceof Error ? error.message : "Couldn’t load inventory. Please reload this page.")).finally(() => setInventoryLoading(false));
    api.workOrders().then(setWorkOrders).catch(console.error);
  }, []);

  useEffect(() => {
    if (technicianMode) loadMyMovements().catch(console.error);
  }, [currentUser?.id, technicianMode]);

  useEffect(() => {
    return () => clearIssueFeedbackTimer();
  }, []);

  useEffect(() => {
    if (!routeItemNo || ["setup", "scanner", "inventory"].includes(routeItemNo)) {
      setDetail(null);
      return;
    }

    // Show what the list already knows straight away; suppliers and history fill in after.
    const known = parts.find((part) => part.itemNo === routeItemNo);
    setDetail((current) => (current?.itemNo === routeItemNo ? current : known ? { ...known, suppliers: [], movements: [] } : null));
    setDetailSyncing(true);
    loadDetail(routeItemNo)
      .catch((loadError) => {
        setError(loadError instanceof Error ? loadError.message : "Unable to load spare part.");
      })
      .finally(() => {
        if (routeItemRef.current === routeItemNo) setDetailSyncing(false);
      });
  }, [routeItemNo, issueRoute]);

  useEffect(() => {
    if (!detail) {
      setQrSvg("");
      return;
    }

    const targetUrl = `${window.location.origin}/spare-parts/issue/${encodeURIComponent(detail.itemNo)}`;
    QRCode.toString(targetUrl, { type: "svg", margin: 1, width: 220 })
      .then(setQrSvg)
      .catch(console.error);
  }, [detail?.itemNo]);

  useEffect(() => {
    if (!cameraOpen || !videoRef.current) {
      return;
    }

    let disposed = false;
    let handled = false;
    setBusy("camera");

    import("@zxing/browser")
      .then(({ BrowserQRCodeReader }) => {
        if (disposed || !videoRef.current) {
          return null;
        }

        const codeReader = new BrowserQRCodeReader();
        return codeReader.decodeFromConstraints(
          {
            audio: false,
            video: {
              facingMode: { ideal: "environment" },
              // The default is often 640x480, too coarse for a small label.
              width: { ideal: 1920 },
              height: { ideal: 1080 }
            }
          },
          videoRef.current,
          (result, _error, controls) => {
          scannerControlsRef.current = controls;
            const value = normalizeQrLookupValue(result?.getText() || "");
            if (disposed || handled || !value) {
              return;
            }

            handled = true;
            setScanDetected(true);
            setQrText(value);
            void lookupQr(value);
            scanCloseTimerRef.current = window.setTimeout(() => {
              controls.stop();
              scannerControlsRef.current = null;
              setCameraOpen(false);
              setScanDetected(false);
            }, 650);
          }
        );
      })
      .then((controls) => {
        if (!controls) {
          return;
        }

        if (disposed) {
          controls.stop();
          return;
        }

        scannerControlsRef.current = controls;
        setBusy("");
      })
      .catch((cameraError) => {
        if (disposed) {
          return;
        }

        setBusy("");
        setCameraOpen(false);
        setError(cameraError instanceof Error ? cameraError.message : "Unable to open camera.");
      });

    return () => {
      disposed = true;
      if (scanCloseTimerRef.current) {
        window.clearTimeout(scanCloseTimerRef.current);
        scanCloseTimerRef.current = null;
      }
      scannerControlsRef.current?.stop();
      scannerControlsRef.current = null;
    };
  }, [cameraOpen]);

  const categories = useMemo(() => [...new Set(parts.map((part) => part.category).filter(Boolean))].sort(), [parts]);
  const supplierNames = useMemo(
    () => [...new Set(parts.flatMap((part) => [part.supplier, part.supplier1, part.supplier2, part.supplier3]).map((name) => name.trim()).filter(Boolean))].sort(),
    [parts]
  );
  const existingItemNos = useMemo(() => new Set(parts.map((part) => part.itemNo.toUpperCase())), [parts]);
  const activeWorkOrders = useMemo(() => workOrders.filter(canIssueAgainst), [workOrders]);
  const tierCounts = useMemo(() => {
    const counts: Record<StockTier, number> = { out: 0, low: 0, nomin: 0, ok: 0, inactive: 0 };
    parts.forEach((part) => { counts[stockTier(part)] += 1; });
    return counts;
  }, [parts]);
  const activeCount = parts.length - tierCounts.inactive;
  const prioritised = useMemo(() => [...parts].sort(compareParts("priority")), [parts]);
  const reorderParts = useMemo(() => prioritised.filter((part) => ["out", "low"].includes(stockTier(part))), [prioritised]);
  const gapCounts = useMemo(() => {
    const active = parts.filter((part) => part.active);
    return (Object.keys(gapLabel) as DataGap[]).map((gap) => ({ gap, count: active.filter((part) => hasGap(part, gap)).length }));
  }, [parts]);
  const categoryStats = useMemo(() => {
    return categories.map((name) => {
      const counts: Record<StockTier, number> = { out: 0, low: 0, nomin: 0, ok: 0, inactive: 0 };
      parts.filter((part) => part.category === name).forEach((part) => { counts[stockTier(part)] += 1; });
      return { name, counts, active: counts.out + counts.low + counts.nomin + counts.ok };
    })
      .filter((item) => item.active > 0)
      .sort((first, second) => (second.counts.out + second.counts.low) - (first.counts.out + first.counts.low) || second.active - first.active);
  }, [categories, parts]);
  const categoryChartMax = useMemo(() => Math.max(1, ...categoryStats.map((item) => item.active)), [categoryStats]);

  // Parts matching search, category and data-gap filters, before the stock-state chip.
  const scopedParts = useMemo(() => {
    const tokens = search.toLowerCase().split(/\s+/).filter(Boolean);
    return parts.filter((part) => {
      const matchesCategory = category === "all" || part.category === category;
      const matchesGap = !gapFilter || (part.active && hasGap(part, gapFilter));
      const searchable = [
        part.itemNo,
        part.searchName,
        part.description,
        part.category,
        part.supplier,
        part.supplier1,
        part.supplier2,
        part.supplier3,
        part.partRank,
        part.stockRank,
        part.status
      ].join(" ").toLowerCase();
      return matchesCategory && matchesGap && tokens.every((token) => searchable.includes(token));
    });
  }, [parts, search, category, gapFilter]);

  const scopedTierCounts = useMemo(() => {
    const counts: Record<TierFilter, number> = { active: 0, out: 0, low: 0, nomin: 0, ok: 0, inactive: 0 };
    scopedParts.forEach((part) => {
      const tier = stockTier(part);
      counts[tier] += 1;
      if (tier !== "inactive") counts.active += 1;
    });
    return counts;
  }, [scopedParts]);

  const filteredParts = useMemo(() => {
    const matching = scopedParts.filter((part) => {
      const tier = stockTier(part);
      return tierFilter === "active" ? tier !== "inactive" : tier === tierFilter;
    });
    return matching.sort(compareParts(sort));
  }, [scopedParts, tierFilter, sort]);

  const partGroups = useMemo(() => {
    const groups = new Map<string, SparePart[]>();
    filteredParts.forEach((part) => {
      const key = part.category || "Uncategorised";
      groups.set(key, [...(groups.get(key) || []), part]);
    });
    const recentRank = (itemNo: string) => {
      const index = recentlyAdded.indexOf(itemNo);
      return index === -1 ? Number.MAX_SAFE_INTEGER : index;
    };
    return [...groups.entries()].map(([name, unordered]) => {
      const items = recentlyAdded.length
        ? [...unordered].sort((first, second) => recentRank(first.itemNo) - recentRank(second.itemNo))
        : unordered;
      const counts: Record<StockTier, number> = { out: 0, low: 0, nomin: 0, ok: 0, inactive: 0 };
      items.forEach((part) => { counts[stockTier(part)] += 1; });
      return { name, items, counts };
    }).sort((first, second) =>
      sort === "priority"
        ? (second.counts.out + second.counts.low) - (first.counts.out + first.counts.low) || first.name.localeCompare(second.name)
        : first.name.localeCompare(second.name)
    );
  }, [filteredParts, sort, recentlyAdded]);

  // Browsing everything starts collapsed; any narrowing filter opens the cards.
  const groupsOpenByDefault = Boolean(search.trim() || gapFilter || tierFilter !== "active" || category !== "all");

  useEffect(() => {
    setGroupOpen({});
    setClosingGroups(new Set());
    closingRef.current.clear();
    setGroupShown({});
  }, [search, category, tierFilter, sort, gapFilter]);

  const manualPartOptions = useMemo(() => {
    const needle = manualPartSearch.toLowerCase().trim();
    const source = needle
      ? parts.filter((part) => {
          const searchable = [
            part.itemNo,
            part.searchName,
            part.description,
            part.category,
            part.supplier,
            part.supplier1,
            part.supplier2,
            part.supplier3
          ].join(" ").toLowerCase();
          return searchable.includes(needle);
        })
      : parts;

    return [...source]
      .sort((first, second) => {
        // Parts you can actually take come first; empty and inactive ones sink.
        const firstEmpty = first.currentStock <= 0 || !first.active;
        const secondEmpty = second.currentStock <= 0 || !second.active;
        if (firstEmpty !== secondEmpty) {
          return firstEmpty ? 1 : -1;
        }
        return (first.searchName || first.description || first.itemNo).localeCompare(second.searchName || second.description || second.itemNo);
      })
      .slice(0, 12);
  }, [manualPartSearch, parts]);

  function chooseIssuePart(part: SparePart) {
    if (part.currentStock <= 0) {
      setError(`${part.searchName || part.itemNo} is out of stock. Please choose another part or contact the store.`);
      return;
    }
    setError("");
    setIssuePart(part);
    setQrMatches([]);
    setManualPartSearch(`${part.itemNo} ${part.searchName || part.description || part.category || "Spare part"}`);
  }

  async function lookupQr(value = qrText) {
    const query = normalizeQrLookupValue(value);
    setError("");
    setMessage("");
    setQrText(query);
    setBusy("lookup");
    try {
      const result = await api.lookupSpareQr(query);
      setQrMatches(result.matches);
      if (result.matches.length === 1) {
        chooseIssuePart(result.matches[0]);
      }
      if (result.matches.length === 0) {
        setError("No spare part matched that QR value.");
      }
    } catch (lookupError) {
      setError(lookupError instanceof Error ? lookupError.message : "Unable to lookup QR.");
    } finally {
      setBusy("");
    }
  }

  async function startCamera() {
    setError("");
    setMessage("");
    if (!window.isSecureContext) {
      setError("Camera needs HTTPS. Open the Cloudflare https:// URL, not the local IP or http:// URL.");
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera access is not available in this browser. Open the HTTPS app in Safari or Chrome and allow camera permission.");
      return;
    }

    setCameraOpen(true);
  }

  function stopCamera() {
    if (scanCloseTimerRef.current) {
      window.clearTimeout(scanCloseTimerRef.current);
      scanCloseTimerRef.current = null;
    }
    scannerControlsRef.current?.stop();
    scannerControlsRef.current = null;
    const stream = videoRef.current?.srcObject;
    if (stream instanceof MediaStream) {
      stream.getTracks().forEach((track) => track.stop());
      videoRef.current!.srcObject = null;
    }
    setCameraOpen(false);
    setScanDetected(false);
    setBusy((currentBusy) => (currentBusy === "camera" ? "" : currentBusy));
  }

  /**
   * Optimistic stock change: every view of the part (cards, rows, detail,
   * issue form) moves at once, before the server answers. The returned undo
   * reverses it on failure; the caller then reloads to get the server's truth.
   */
  function applyOptimisticStock(itemNo: string, delta: number) {
    const shift = (amount: number) => {
      const move = <T extends SparePart>(part: T): T => part.itemNo === itemNo ? { ...part, currentStock: part.currentStock + amount } : part;
      setParts((current) => current.map(move));
      setDetail((current) => (current ? move(current) : current));
      setIssuePart((current) => (current ? move(current) : current));
    };
    shift(delta);
    const settle = markPending(itemNo);
    return { settle, undo: () => { shift(-delta); settle(); } };
  }

  /** Flags a part as waiting on the server; the returned function clears it (once). */
  function markPending(itemNo: string) {
    pendingRef.current.set(itemNo, (pendingRef.current.get(itemNo) || 0) + 1);
    setPendingItems(new Set(pendingRef.current.keys()));
    let settled = false;
    return () => {
      if (settled) return;
      settled = true;
      const left = (pendingRef.current.get(itemNo) || 1) - 1;
      if (left > 0) pendingRef.current.set(itemNo, left);
      else pendingRef.current.delete(itemNo);
      setPendingItems(new Set(pendingRef.current.keys()));
    };
  }

  /** Background refreshes must not overwrite a part that is still being saved. */
  function keepPendingPart<T extends SparePart>(fresh: T, local: SparePart | null | undefined): T {
    if (!local || !pendingRef.current.has(fresh.itemNo)) return fresh;
    const { suppliers: _suppliers, movements: _movements, ...fields } = local as SparePart & Partial<SparePartDetail>;
    return { ...fresh, ...fields };
  }

  function partFieldsFromForm(values: PartFormValues, original?: SparePart) {
    const name = values.description.trim();
    return {
      category: values.category.trim().toUpperCase(),
      // Editing renames the short name people search by; the masterlist's long description stays.
      description: original?.description || name,
      searchName: name,
      uom: values.uom.trim() || "Pcs",
      price: Number(values.price || 0),
      partRank: values.partRank,
      stockRank: values.stockRank,
      minStock: Number(values.minStock || 0),
      maxStock: Number(values.maxStock || 0),
      supplier: values.supplier.trim(),
      leadTime: values.leadTime.trim(),
      active: values.active
    };
  }

  function openPartForm(request: PartFormRequest) {
    setError("");
    setPartForm(request);
  }

  async function savePartForm(values: PartFormValues) {
    const request = partForm;
    if (!currentUser || !request) return;
    setPartForm(null);
    setError("");
    setMessage("");

    if (request.mode === "create") {
      const fields = partFieldsFromForm(values);
      const openingStock = Number(values.openingStock || 0);
      const timestamp = new Date().toISOString();
      const draft: SparePart = {
        ...fields,
        itemNo: values.itemNo,
        no: null,
        status: "ACTIVE",
        openingStock,
        currentStock: openingStock,
        source: "app",
        supplier1: fields.supplier,
        supplier2: "",
        supplier3: "",
        active: true,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      // Optimistic: the part shows in its category card at once, marked "Saving…".
      setParts((current) => [draft, ...current]);
      setRecentlyAdded((current) => [draft.itemNo, ...current.filter((itemNo) => itemNo !== draft.itemNo)]);
      setGroupOpen((current) => ({ ...current, [draft.category]: true }));
      const settle = markPending(draft.itemNo);
      try {
        const saved = await api.createSparePart({ ...fields, actorId: currentUser.id, itemNo: draft.itemNo, openingStock });
        settle();
        setParts((current) => current.map((part) => (part.itemNo === draft.itemNo ? saved : part)));
        setMessage(`Added ${saved.itemNo} to ${saved.category}.`);
      } catch (saveError) {
        settle();
        setParts((current) => current.filter((part) => part.itemNo !== draft.itemNo));
        setRecentlyAdded((current) => current.filter((itemNo) => itemNo !== draft.itemNo));
        setPartForm({ ...request, values, error: `Not added. ${saveError instanceof Error ? saveError.message : "Unable to add the part."}` });
      }
      return;
    }

    const original = parts.find((part) => part.itemNo === request.part.itemNo) || request.part;
    const fields = partFieldsFromForm(values, original);
    const status = fields.active === original.active ? original.status : fields.active ? "ACTIVE" : "NON ACTIVE";
    const changes = { ...fields, status, supplier1: original.supplier1 && original.supplier1 !== original.supplier ? original.supplier1 : fields.supplier };
    const restore = {
      category: original.category, description: original.description, searchName: original.searchName, uom: original.uom,
      price: original.price, partRank: original.partRank, stockRank: original.stockRank, minStock: original.minStock,
      maxStock: original.maxStock, supplier: original.supplier, supplier1: original.supplier1, leadTime: original.leadTime,
      status: original.status, active: original.active
    };
    const patch = (values: Partial<SparePart>) => {
      setParts((current) => current.map((part) => (part.itemNo === original.itemNo ? { ...part, ...values } : part)));
      setDetail((current) => (current?.itemNo === original.itemNo ? { ...current, ...values } : current));
    };
    // Optimistic: every view shows the new details while the save runs.
    patch(changes);
    const settle = markPending(original.itemNo);
    try {
      const saved = await api.updateSparePart(original.itemNo, { ...fields, actorId: currentUser.id });
      settle();
      const { suppliers: _suppliers, movements: _movements, ...savedFields } = saved;
      patch(savedFields);
      setDetail((current) => (current?.itemNo === saved.itemNo ? saved : current));
      setMessage(`Saved ${saved.itemNo}.`);
    } catch (saveError) {
      settle();
      patch(restore);
      setPartForm({ ...request, values, error: `Not saved, details restored. ${saveError instanceof Error ? saveError.message : "Unable to save the part."}` });
    }
  }

  async function refreshAfterFailure(itemNo: string) {
    await loadInventory().catch(console.error);
    if (detail?.itemNo === itemNo) await loadDetail(itemNo).catch(console.error);
  }

  async function submitIssue(event: FormEvent) {
    event.preventDefault();
    if (!currentUser || !issuePart) {
      return;
    }

    const selectedPart = issuePart;
    const quantity = Number(issueQuantity);
    const unit = selectedPart.uom || "unit";

    setBusy("issue");
    setError("");
    setMessage("");
    showIssueFeedback({
      state: "loading",
      title: "Issuing spare",
      detail: `Deducting ${numberText(quantity)} ${unit} from ${selectedPart.itemNo}.`
    });
    const optimistic = applyOptimisticStock(selectedPart.itemNo, -quantity);

    try {
      const movement = await api.issueSparePart(selectedPart.itemNo, {
        actorId: currentUser.id,
        workOrderId: issueWorkOrderId,
        quantity,
        note: issueNote
      });
      optimistic.settle();
      setIssueQuantity("1");
      setIssueNote("");
      setIssuePart((selectedPart) => selectedPart?.itemNo === movement.itemNo ? { ...selectedPart, currentStock: movement.afterStock } : selectedPart);
      setMessage(`Stock updated: ${movement.itemNo} is now ${numberText(movement.afterStock)}.`);
      vibratePhone([50, 35, 90]);
      showIssueFeedback({
        state: "success",
        title: "Stock deducted",
        detail: `${movement.itemNo} is now ${numberText(movement.afterStock)} ${unit}.`
      });
      await loadInventory();
      if (technicianMode) {
        await loadMyMovements();
        setIssuePart(null);
        setManualPartSearch("");
        setTechnicianPartView("history");
      }
      if (detail?.itemNo === selectedPart.itemNo) {
        await loadDetail(selectedPart.itemNo);
      }
    } catch (issueError) {
      optimistic.undo();
      void refreshAfterFailure(selectedPart.itemNo);
      const issueMessage = issueError instanceof Error ? issueError.message : "Unable to issue spare part.";
      setError(`Not issued, stock restored. ${issueMessage}`);
      vibratePhone(130);
      showIssueFeedback({
        state: "error",
        title: "Issue failed",
        detail: issueMessage
      }, 4200);
    } finally {
      setBusy("");
    }
  }

  async function submitAdjustment(event: FormEvent) {
    event.preventDefault();
    if (!currentUser || !detail) {
      return;
    }

    const itemNo = detail.itemNo;
    const quantity = Number(adjustQuantity);
    setBusy("adjust");
    setError("");
    setMessage("");
    // Same rule as the server: write-offs subtract, everything else adds (corrections may be negative).
    const optimistic = applyOptimisticStock(itemNo, adjustType === "write_off" ? -quantity : quantity);
    try {
      const movement = await api.adjustSparePart(itemNo, {
        actorId: currentUser.id,
        type: adjustType,
        quantity,
        note: adjustNote
      });
      optimistic.settle();
      setAdjustQuantity("1");
      setAdjustNote("");
      setMessage(`Adjustment saved. ${movement.itemNo} is now ${numberText(movement.afterStock)}.`);
      await loadInventory();
      await loadDetail(itemNo);
    } catch (adjustError) {
      optimistic.undo();
      void refreshAfterFailure(itemNo);
      setError(`Not saved, stock restored. ${adjustError instanceof Error ? adjustError.message : "Unable to adjust stock."}`);
    } finally {
      setBusy("");
    }
  }

  async function copyQrUrl() {
    if (!detail) {
      return;
    }

    await navigator.clipboard.writeText(`${window.location.origin}/spare-parts/issue/${encodeURIComponent(detail.itemNo)}`);
    setMessage("QR link copied.");
  }

  function downloadQr() {
    if (!qrSvg || !detail) {
      return;
    }

    const blob = new Blob([qrSvg], { type: "image/svg+xml" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `spare-${detail.itemNo.replace(/[^a-z0-9-]+/gi, "_")}-qr.svg`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function renderTabs() {
    if (technicianMode) {
      return null;
    }

    const tabs = [
      { to: "/spare-parts", label: "Dashboard", tabView: "dashboard" as SpareView, Icon: Warehouse },
      { to: "/spare-parts/inventory", label: "Inventory", tabView: "inventory" as SpareView, Icon: Package },
      { to: "/spare-parts/scanner", label: "QR Scanner", tabView: "scanner" as SpareView, Icon: QrCode },
    ];

    return (
      <div className="spare-module-tabs" role="tablist" aria-label="Spare part sections">
        {tabs.map(({ to, label, tabView, Icon }) => {
          const active = view === tabView || (view === "detail" && tabView === "inventory");
          return (
            <Link key={to} to={to} className={active ? "active" : ""}>
              <Icon size={16} aria-hidden="true" />
              {label}
            </Link>
          );
        })}
      </div>
    );
  }

  function renderIssueFeedback() {
    if (!issueFeedback) {
      return null;
    }

    const FeedbackIcon = issueFeedback.state === "success" ? CheckCircle2 : issueFeedback.state === "error" ? AlertTriangle : RefreshCw;

    return (
      <div className={`issue-feedback-toast ${issueFeedback.state}`} role={issueFeedback.state === "error" ? "alert" : "status"} aria-live="polite">
        <span className="issue-feedback-icon">
          <FeedbackIcon size={20} aria-hidden="true" />
        </span>
        <div>
          <h3>{issueFeedback.title}</h3>
          <p>{issueFeedback.detail}</p>
          {issueFeedback.helpUrl ? <a className="issue-feedback-help" href={issueFeedback.helpUrl} target="_blank" rel="noreferrer">How to set up the label printer</a> : null}
        </div>
        {issueFeedback.state === "loading" ? (
          <span className="issue-feedback-bar" aria-hidden="true">
            <i />
          </span>
        ) : null}
      </div>
    );
  }

  function renderTechnicianTabs() {
    const issueCount = myMovements.filter((movement) => movement.type === "issue").length;
    return (
      <div className="tech-parts-tabs" role="tablist" aria-label="Parts sections">
        <button type="button" role="tab" aria-selected={technicianPartView === "issue"} className={technicianPartView === "issue" ? "active" : ""} onClick={() => setTechnicianPartView("issue")}>
          <ScanLine size={21} aria-hidden="true" />
          <span><strong>Use a part</strong><small>Scan or search</small></span>
        </button>
        <button type="button" role="tab" aria-selected={technicianPartView === "history"} className={technicianPartView === "history" ? "active" : ""} onClick={() => setTechnicianPartView("history")}>
          <History size={21} aria-hidden="true" />
          <span><strong>My history</strong><small>{issueCount} recorded</small></span>
        </button>
      </div>
    );
  }

  function renderTechnicianIssuePanel() {
    const quantity = Math.max(1, Number(issueQuantity) || 1);
    const maxQuantity = Math.max(1, Math.floor(issuePart?.currentStock || 1));
    const showResults = manualPartSearch.trim().length >= 2 && !issuePart;
    return (
      <section className="tech-parts-workflow" aria-label="Use a spare part">
        <header className="tech-parts-guide">
          <div><Package size={24} aria-hidden="true" /><span><strong>Taking a part from the store?</strong><small>Follow these three simple steps. Your history updates automatically.</small></span></div>
          <ol><li><b>1</b>Find part</li><li><b>2</b>Add job</li><li><b>3</b>Confirm</li></ol>
        </header>

        <section className={`tech-parts-step ${issuePart ? "complete" : "current"}`}>
          <div className="tech-parts-step-heading"><b>{issuePart ? <CheckCircle2 size={20} /> : "1"}</b><span><strong>Find the part</strong><small>Scan the QR label or type the part name.</small></span></div>
          {issuePart ? (
            <div className="tech-selected-part">
              <span className="tech-selected-icon"><Package size={25} /></span>
              <div><small>Selected part</small><strong>{issuePart.searchName || issuePart.description || issuePart.itemNo}</strong><span>{issuePart.itemNo}</span></div>
              <em><b>{numberText(issuePart.currentStock)}</b>{issuePart.uom || "unit"} available</em>
              <button type="button" onClick={() => { setIssuePart(null); setManualPartSearch(""); }}>Change part</button>
            </div>
          ) : (
            <div className="tech-parts-find-options">
              <button className="tech-scan-button" type="button" onClick={cameraOpen ? stopCamera : startCamera}>
                <QrCode size={25} aria-hidden="true" />
                <span><strong>{cameraOpen ? "Close camera" : "Scan QR code"}</strong><small>Point the camera at the part label</small></span>
              </button>
              <div className="tech-parts-or"><span>or</span></div>
              <label className="tech-part-search">
                <span>Search manually</span>
                <div><Search size={21} aria-hidden="true" /><input value={manualPartSearch} onChange={(event) => setManualPartSearch(event.target.value)} placeholder="Type part name or item number" /></div>
              </label>
            </div>
          )}
          {cameraOpen ? <div className={`spare-camera-box tech-camera-box ${scanDetected ? "detected" : ""}`}><video ref={videoRef} muted playsInline /><span className="camera-scan-overlay" aria-hidden="true" /></div> : null}
          {!issuePart && manualPartSearch.trim().length > 0 && manualPartSearch.trim().length < 2 ? <p className="tech-search-help">Type at least 2 characters to search.</p> : null}
          {showResults ? (
            <div className="tech-part-results" aria-label="Matching spare parts">
              <p><strong>{manualPartOptions.length} matches</strong><span>Tap the correct part</span></p>
              {manualPartOptions.slice(0, 8).map((part) => (
                <button key={part.itemNo} type="button" disabled={part.currentStock <= 0} onClick={() => chooseIssuePart(part)}>
                  <span><strong>{part.searchName || part.description || part.itemNo}</strong><small>{part.itemNo} · {part.category || "Spare part"}</small></span>
                  <em className={part.currentStock <= 0 ? "out" : ""}><b>{numberText(part.currentStock)}</b>{part.currentStock <= 0 ? "Out" : part.uom || "unit"}</em>
                </button>
              ))}
              {manualPartOptions.length === 0 ? <div className="tech-no-parts"><Search size={24} /><strong>No matching part</strong><span>Try the item number or a shorter name.</span></div> : null}
            </div>
          ) : null}
        </section>

        <form className={`tech-parts-step tech-parts-job-step ${issuePart ? "current" : "waiting"}`} onSubmit={submitIssue}>
          <div className="tech-parts-step-heading"><b>2</b><span><strong>Add job details</strong><small>{issuePart ? "Choose the job and how many you are taking." : "Select a part first to continue."}</small></span></div>
          {issuePart ? (
            <div className="tech-parts-fields">
              <label><span>Work order <em>Required</em></span><select value={issueWorkOrderId} onChange={(event) => setIssueWorkOrderId(event.target.value)}><option value="">Choose the work order</option>{activeWorkOrders.map((workOrder) => <option key={workOrder.id} value={workOrder.id}>{workOrder.number} - {workOrder.machineName || workOrder.title}</option>)}</select></label>
              <label className="tech-quantity-field"><span>Quantity <em>Required</em></span><div><button type="button" aria-label="Decrease quantity" disabled={quantity <= 1} onClick={() => setIssueQuantity(String(Math.max(1, quantity - 1)))}><Minus size={21} /></button><input type="number" min="1" max={maxQuantity} step="1" value={issueQuantity} onChange={(event) => setIssueQuantity(event.target.value)} aria-label="Issue quantity" /><button type="button" aria-label="Increase quantity" disabled={quantity >= maxQuantity} onClick={() => setIssueQuantity(String(Math.min(maxQuantity, quantity + 1)))}><Plus size={21} /></button></div><small>Maximum available: {numberText(issuePart.currentStock)} {issuePart.uom}</small></label>
              <label><span>Note <small>Optional</small></span><input value={issueNote} onChange={(event) => setIssueNote(event.target.value)} placeholder="Example: Used for bearing replacement" /></label>
            </div>
          ) : <div className="tech-step-waiting"><Package size={23} /><span>Your job details will appear here after you select a part.</span></div>}

          {issuePart ? (
            <section className="tech-parts-confirm">
              <div className="tech-parts-step-heading"><b>3</b><span><strong>Check and confirm</strong><small>This records the part in your personal history.</small></span></div>
              <div className="tech-confirm-summary"><span>You are taking</span><strong>{quantity} {issuePart.uom || "unit"} · {issuePart.searchName || issuePart.itemNo}</strong><small>{issueWorkOrderId ? activeWorkOrders.find((workOrder) => workOrder.id === issueWorkOrderId)?.number : "Choose a work order above"}</small></div>
              <button className={busy === "issue" ? "tech-confirm-button loading" : "tech-confirm-button"} type="submit" disabled={!issueWorkOrderId || quantity > issuePart.currentStock || busy === "issue"}>{busy === "issue" ? <span className="spare-button-spinner" aria-hidden="true" /> : <CheckCircle2 size={22} aria-hidden="true" />}{busy === "issue" ? "Recording part..." : "Confirm and record part"}</button>
            </section>
          ) : null}
        </form>
      </section>
    );
  }

  function renderTechnicianHistoryPanel() {
    const issues = myMovements.filter((movement) => movement.type === "issue");
    const todayKey = new Date().toDateString();
    const usedToday = issues.filter((movement) => new Date(movement.createdAt).toDateString() === todayKey).length;
    return (
      <section className="tech-parts-history-panel">
        <header><div><span>My parts record</span><h2>Parts I have used</h2><p>Use this list to check what you took, for which job, and when.</p></div><History size={28} /></header>
        <div className="tech-history-summary"><article><span>Used today</span><strong>{usedToday}</strong></article><article><span>Recent records</span><strong>{issues.length}</strong></article></div>
        <div className="tech-history-list">
          {issues.length ? issues.map((movement) => {
            const part = parts.find((item) => item.itemNo === movement.itemNo);
            return <article key={movement.id}><span className="tech-history-icon"><Package size={21} /></span><div><strong>{movement.itemSearchName || movement.itemNo}</strong><span>{movement.itemNo}</span><small>{movement.workOrderNumber ? `For ${movement.workOrderNumber}` : "No work order"}{movement.note ? ` · ${movement.note}` : ""}</small></div><em><b>-{numberText(movement.quantity)}</b>{part?.uom || "unit"}</em><time>{formatDateTime(movement.createdAt)}</time></article>;
          }) : <div className="tech-history-empty"><History size={34} /><h3>No parts recorded yet</h3><p>After you confirm a part, it will appear here automatically.</p><button type="button" onClick={() => setTechnicianPartView("issue")}>Use my first part</button></div>}
        </div>
      </section>
    );
  }

  function renderScannerPanel() {
    return (
      <section className="section-panel spare-issue-panel">
        <div className="section-header">
          <div>
            <h2>QR / Manual Issue</h2>
            <span>{canIssue ? "Issue spare parts to active work orders" : "Read only"}</span>
          </div>
          <QrCode size={20} aria-hidden="true" />
        </div>

        <div className="qr-lookup-row">
          <label className="search-input">
            <Search size={17} aria-hidden="true" />
            <input value={qrText} onChange={(event) => setQrText(event.target.value)} placeholder="Scan value, item no, search name" />
          </label>
          <button type="button" onClick={() => lookupQr()} disabled={busy === "lookup" || !qrText.trim()}>
            <QrCode size={16} aria-hidden="true" />
            {busy === "lookup" ? "Checking" : "Lookup"}
          </button>
          <button type="button" onClick={cameraOpen ? stopCamera : startCamera}>
            <ExternalLink size={16} aria-hidden="true" />
            {cameraOpen ? "Stop Camera" : "Camera"}
          </button>
        </div>

        {cameraOpen ? (
          <div className={`spare-camera-box ${scanDetected ? "detected" : ""}`}>
            <video ref={videoRef} muted playsInline />
            <span className="camera-scan-overlay" aria-hidden="true" />
          </div>
        ) : null}

        {qrMatches.length > 1 ? (
          <div className="qr-match-list">
            {qrMatches.map((part) => (
              <button key={part.itemNo} type="button" onClick={() => chooseIssuePart(part)}>
                <strong>{part.itemNo}</strong>
                <span>{part.searchName || part.description}</span>
                <em>{numberText(part.currentStock)} {part.uom}</em>
              </button>
            ))}
          </div>
        ) : null}

        <div className="manual-part-picker">
          <div className="manual-picker-header">
            <strong>Manual spare selection</strong>
            <span>{manualPartOptions.length} quick matches</span>
          </div>
          <label className="search-input">
            <Package size={17} aria-hidden="true" />
            <input
              value={manualPartSearch}
              onChange={(event) => setManualPartSearch(event.target.value)}
              placeholder="Choose by item no, name, category, supplier"
            />
          </label>
          <div className="manual-part-results">
            {manualPartOptions.length === 0 ? (
              <p>No spare parts found.</p>
            ) : (
              manualPartOptions.map((part) => (
                <button
                  key={part.itemNo}
                  type="button"
                  className={issuePart?.itemNo === part.itemNo ? "active" : ""}
                  onClick={() => chooseIssuePart(part)}
                >
                  <span>
                    <strong>{part.itemNo}</strong>
                    <em>{part.searchName || part.description}</em>
                  </span>
                  <small>{part.category || "Uncategorised"}</small>
                  <b>{numberText(part.currentStock)} {part.uom}</b>
                </button>
              ))
            )}
          </div>
        </div>

        <form className="spare-issue-form" onSubmit={submitIssue}>
          <div className="selected-spare">
            {issuePart ? (
              <>
                <strong>{issuePart.itemNo}</strong>
                <span>{issuePart.searchName || issuePart.description}</span>
                <em>{numberText(issuePart.currentStock)} {issuePart.uom} available</em>
              </>
            ) : (
              <span>No spare selected</span>
            )}
          </div>

          <select value={issueWorkOrderId} onChange={(event) => setIssueWorkOrderId(event.target.value)} disabled={!canIssue}>
            <option value="">Select active work order</option>
            {activeWorkOrders.map((workOrder) => (
              <option key={workOrder.id} value={workOrder.id}>
                {workOrder.number} - {workOrder.machineName || workOrder.title}
              </option>
            ))}
          </select>
          <input
            type="number"
            min="1"
            step="1"
            value={issueQuantity}
            onChange={(event) => setIssueQuantity(event.target.value)}
            disabled={!canIssue}
            aria-label="Issue quantity"
          />
          <input value={issueNote} onChange={(event) => setIssueNote(event.target.value)} placeholder="Note" disabled={!canIssue} />
          <button className={busy === "issue" ? "loading" : ""} type="submit" disabled={!canIssue || !issuePart || !issueWorkOrderId || busy === "issue"}>
            {busy === "issue" ? <span className="spare-button-spinner" aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />}
            {busy === "issue" ? "Issuing" : "Deduct Stock"}
          </button>
        </form>

        {busy === "issue" ? (
          <div className="issue-inline-progress" role="status" aria-live="polite">
            <span className="issue-progress-ring" aria-hidden="true" />
            <div>
              <strong>Updating stock movement</strong>
              <span>Recording the deduction and linking it to the work order.</span>
              <em aria-hidden="true"><i /></em>
            </div>
          </div>
        ) : null}
      </section>
    );
  }

  function renderInventoryPanel() {
    const allOpen = partGroups.every((group) => groupOpen[group.name] ?? (groupsOpenByDefault || partGroups.length === 1));
    const hasFilters = Boolean(search || category !== "all" || gapFilter || tierFilter !== "active");
    return (
      <section className="section-panel spare-inventory-panel">
        <div className="inventory-toolbar">
          <label className="search-input">
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setFilter("q", event.target.value)}
              placeholder="Search name, item no, supplier"
              aria-label="Search spare parts"
            />
          </label>
          <div className="inventory-selects">
            <select value={category} onChange={(event) => setFilter("cat", event.target.value, "all")} aria-label="Category">
              <option value="all">All categories</option>
              {categories.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
            <select value={sort} onChange={(event) => setFilter("sort", event.target.value, "priority")} aria-label="Sort">
              {(Object.keys(sortLabels) as SpareSort[]).map((key) => (
                <option key={key} value={key}>{sortLabels[key]}</option>
              ))}
            </select>
          </div>
          <div className="tier-chips" role="radiogroup" aria-label="Stock state">
            {tierFilters.map((key) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={tierFilter === key}
                className={`tier-chip chip-${key} ${tierFilter === key ? "active" : ""}`}
                onClick={() => setFilter("show", key, "active")}
              >
                {key === "active" ? "All active" : tierLabel[key]}
                <b>{numberText(scopedTierCounts[key])}</b>
              </button>
            ))}
          </div>
        </div>

        <div className="inventory-result-line">
          <span>
            {plural(filteredParts.length, "part", "parts")} in {plural(partGroups.length, "category", "categories")}
            {gapFilter ? (
              <button type="button" className="gap-tag" onClick={() => setFilter("gap", "")}>
                {gapLabel[gapFilter]}
                <X size={13} aria-hidden="true" />
                <span className="sr-only">Remove filter</span>
              </button>
            ) : null}
          </span>
          <span className="inventory-result-actions">
            {!technicianMode ? (
              <button type="button" className="text-button" aria-pressed={labelSelecting} onClick={() => { setLabelSelecting(!labelSelecting); if (labelSelecting) setLabelSelection([]); }}>
                {labelSelecting ? "Done selecting" : "Select for labels"}
              </button>
            ) : null}
            {partGroups.length > 1 ? (
              <button type="button" className="text-button" onClick={() => withLayoutTransition(() => setGroupOpen(Object.fromEntries(partGroups.map((group) => [group.name, !allOpen]))))}>
                {allOpen ? "Collapse all" : "Expand all"}
              </button>
            ) : null}
            {hasFilters ? (
              <button type="button" className="text-button" onClick={() => setSearchParams(new URLSearchParams(), { replace: true })}>Clear filters</button>
            ) : null}
          </span>
        </div>

        {filteredParts.length === 0 ? (
          <div className="inventory-empty">
            <Search size={22} aria-hidden="true" />
            <strong>No parts match</strong>
            <span>{tierFilter !== "active" ? `Nothing is "${tierLabel[tierFilter as StockTier]}" with these filters. Try All active.` : "Try the item number or fewer words."}</span>
          </div>
        ) : (
          <div className="category-cards ds-stagger">
            {partGroups.map((group) => {
              const open = groupOpen[group.name] ?? (groupsOpenByDefault || partGroups.length === 1);
              const shown = groupShown[group.name] ?? groupPageSize;
              const reorder = group.items.filter((part) => ["out", "low"].includes(stockTier(part))).sort(compareParts("priority"));
              const urgent = reorder[0];
              const bodyId = `category-${group.name.replace(/[^a-z0-9]+/gi, "-")}`;
              const closing = closingGroups.has(group.name);
              const CategoryIcon = categoryIcon(group.name);
              return (
                <section
                  key={group.name}
                  className={`category-card ${open ? "open" : ""} ${closing ? "closing" : ""}`}
                  style={{ viewTransitionName: `spare-${bodyId}` }}
                >
                  <button
                    type="button"
                    className="category-card-header"
                    aria-expanded={open}
                    aria-controls={bodyId}
                    onClick={() => { if (!closing) toggleGroup(group.name, open); }}
                  >
                    <span className={`category-icon ${reorder.length ? "has-shortage" : ""}`}><CategoryIcon size={22} aria-hidden="true" /></span>
                    <span className="category-card-title">
                      <strong>{group.name}</strong>
                      <small>
                        {plural(group.items.length, "part", "parts")}
                        {group.counts.out ? <> · <em className="text-out">{numberText(group.counts.out)} out</em></> : null}
                        {group.counts.low ? <> · <em className="text-low">{numberText(group.counts.low)} below min</em></> : null}
                      </small>
                    </span>
                    <ChevronDown className="category-card-chevron" size={20} aria-hidden="true" />
                  </button>

                  <span className="category-stack-track" aria-hidden="true">
                    {(["out", "low", "nomin", "ok", "inactive"] as StockTier[]).map((tier) => group.counts[tier] > 0 ? (
                      <i key={tier} className={`tier-${tier}`} style={{ flexGrow: group.counts[tier] }} />
                    ) : null)}
                  </span>

                  <div className="category-card-footer">
                    {urgent ? (
                      <Link to={`/spare-parts/${encodeURIComponent(urgent.itemNo)}`} className="category-urgent">
                        <small>Most urgent</small>
                        <strong>{partName(urgent)}</strong>
                        <span className={`tier-${stockTier(urgent)}`}>{pendingItems.has(urgent.itemNo) ? "Saving…" : stockFigure(urgent)}</span>
                      </Link>
                    ) : (
                      <span className="category-urgent">
                        <small>Most urgent</small>
                        <strong className="all-good">Nothing to reorder</strong>
                      </span>
                    )}
                    <div className="category-card-actions">
                    {canManage ? (
                      <button type="button" className="ghost-button" onClick={() => openPartForm({ mode: "create", category: group.name })}>
                        <Plus size={16} aria-hidden="true" />
                        Add item
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="ghost-button"
                      title="Download this category's reorder list as CSV"
                      disabled={!reorder.length}
                      onClick={() => downloadText(`reorder-${group.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.csv`, `\ufeff${reorderCsv(reorder)}`, "text/csv;charset=utf-8")}
                    >
                      <Download size={16} aria-hidden="true" />
                      Export list
                    </button>
                    </div>
                  </div>

                  {open ? (
                    <div
                      className="category-card-body"
                      id={bodyId}
                      onAnimationEnd={(event) => {
                        if (closing && event.target === event.currentTarget) finishClosing(group.name);
                      }}
                    >
                      <div className="category-card-body-inner">
                      <div className="part-list">
                        {group.items.slice(0, shown).map((part) => (
                          <PartRow
                            key={part.itemNo}
                            part={part}
                            showCategory={false}
                            pending={pendingItems.has(part.itemNo)}
                            isNew={recentlyAdded.includes(part.itemNo)}
                            selected={labelSelection.includes(part.itemNo)}
                            onToggleSelect={labelSelecting ? () => toggleLabelSelection(part.itemNo) : undefined}
                            onIssue={canIssue ? () => { chooseIssuePart(part); navigate("/spare-parts/scanner"); } : undefined}
                          />
                        ))}
                      </div>
                      {group.items.length > shown ? (
                        <button type="button" className="show-more-button" onClick={() => setGroupShown((current) => ({ ...current, [group.name]: shown + groupPageSize }))}>
                          Show {Math.min(groupPageSize, group.items.length - shown)} more in {group.name}
                          <small>{numberText(group.items.length - shown)} left</small>
                        </button>
                      ) : null}
                      </div>
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        )}

        {labelSelecting ? (
          <div className="label-bulk-bar" role="region" aria-label="Print labels for selected parts">
            <strong>{plural(labelSelection.length, "part", "parts")} selected</strong>
            {labelSelection.length ? <button type="button" className="text-button" onClick={() => setLabelSelection([])}>Clear</button> : null}
            {renderLabelQuantity()}
            <button type="button" className="label-print-button" disabled={!labelSelection.length || labelBusy} onClick={() => void printPartLabels(labelSelection).then((ok) => { if (ok) setLabelSelection([]); })}>
              <Printer size={16} aria-hidden="true" />
              {labelBusy ? "Printing…" : "Print selected"}
            </button>
          </div>
        ) : null}
      </section>
    );
  }

  // history.state.idx is set by react-router; 0 means this page was opened directly (QR link, new tab).
  const canGoBack = Number(window.history.state?.idx) > 0;
  function goBackFromDetail() {
    if (canGoBack) navigate(-1);
    else navigate("/spare-parts/inventory", { replace: true });
  }

  function renderDetailPanel() {
    if (!detail) {
      return inventoryLoading || detailSyncing ? <PageSkeleton label="Loading spare part" compact /> : <p className="quiet-panel">Select a spare part from the inventory register.</p>;
    }

    return (
      <section className="section-panel spare-detail-panel ds-stagger">
        <button type="button" className="spare-back-button" onClick={goBackFromDetail}>
          <ArrowLeft size={18} aria-hidden="true" />
          {canGoBack ? "Back" : "Back to inventory"}
        </button>
        <div className="section-header">
          <div>
            <h2>{detail.itemNo}</h2>
            <span>{detail.searchName || detail.description}</span>
          </div>
          {canManage ? (
            <button type="button" className="ghost-button" onClick={() => openPartForm({ mode: "edit", part: detail })} disabled={pendingItems.has(detail.itemNo)}>
              <Pencil size={16} aria-hidden="true" />
              Edit details
            </button>
          ) : <Package size={20} aria-hidden="true" />}
        </div>

        <div className={`detail-stock tier-${stockTier(detail)} ${pendingItems.has(detail.itemNo) ? "is-pending" : ""}`} aria-busy={pendingItems.has(detail.itemNo) || undefined}>
          <div>
            <span className="tier-label">{tierLabel[stockTier(detail)]}{pendingItems.has(detail.itemNo) ? " · Saving…" : ""}</span>
            <strong>{numberText(detail.currentStock)} <small>{detail.uom || "unit"} on the shelf</small></strong>
            {["out", "low"].includes(stockTier(detail)) ? <small>Suggested order: {numberText(suggestedOrder(detail))} {detail.uom || "unit"}{detail.maxStock > 0 ? ` to reach max ${numberText(detail.maxStock)}` : ""}</small> : null}
          </div>
          <StockGauge part={detail} />
        </div>

        <dl className="spare-detail-grid">
          <div>
            <dt>Min / Max</dt>
            <dd>{numberText(detail.minStock)} / {numberText(detail.maxStock)}</dd>
          </div>
          <div>
            <dt>Price</dt>
            <dd>{money.format(detail.price)}</dd>
          </div>
          <div>
            <dt>Lead time</dt>
            <dd>{detail.leadTime || "-"}</dd>
          </div>
          <div>
            <dt>Rank</dt>
            <dd>{detail.partRank || "-"} / {detail.stockRank || "-"}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{detail.status || "Active"}</dd>
          </div>
        </dl>

        <div className="spare-qr-card">
          <div className="spare-qr-code" dangerouslySetInnerHTML={{ __html: qrSvg }} />
          <div className="spare-qr-actions">
            <button type="button" onClick={copyQrUrl}>
              <ClipboardCopy size={15} aria-hidden="true" />
              Copy
            </button>
            <button type="button" onClick={downloadQr} disabled={!qrSvg}>
              <Download size={15} aria-hidden="true" />
              Download
            </button>
            <Link to={`/spare-parts/issue/${encodeURIComponent(detail.itemNo)}`}>
              <ExternalLink size={15} aria-hidden="true" />
              Open Issue
            </Link>
          </div>
        </div>

        {!technicianMode ? (
          <div className="label-print-card">
            {renderLabelQuantity()}
            <button type="button" className="label-print-button" onClick={() => void printPartLabels([detail.itemNo])} disabled={labelBusy}>
              <Printer size={16} aria-hidden="true" />
              {labelBusy ? "Printing…" : "Print label"}
            </button>
            <button type="button" className="text-button" onClick={editLabelToken} title="Print token for this PC's label service">
              <Settings2 size={14} aria-hidden="true" />
              Printer settings
            </button>
          </div>
        ) : null}

        {canManage ? (
          <form className="spare-adjust-form" onSubmit={submitAdjustment}>
            <h3>Adjustment</h3>
            <select value={adjustType} onChange={(event) => setAdjustType(event.target.value as AdjustmentType)}>
              <option value="restock">Restock</option>
              <option value="return">Return to store</option>
              <option value="write_off">Write-off</option>
              <option value="correction">Correction delta</option>
            </select>
            <input type="number" step="1" value={adjustQuantity} onChange={(event) => setAdjustQuantity(event.target.value)} />
            <input value={adjustNote} onChange={(event) => setAdjustNote(event.target.value)} placeholder="Reason" />
            <button type="submit" disabled={!adjustNote.trim() || busy === "adjust"}>
              <CheckCircle2 size={15} aria-hidden="true" />
              {busy === "adjust" ? "Saving" : "Save"}
            </button>
          </form>
        ) : null}

        <div className="supplier-list">
          <h3>Suppliers</h3>
          {detail.suppliers.length === 0 && detailSyncing ? (
            <span className="spare-line-skeleton" aria-label="Loading suppliers"><i /><i /></span>
          ) : detail.suppliers.length === 0 ? (
            <p>No supplier rows matched.</p>
          ) : (
            detail.suppliers.slice(0, 5).map((supplier) => (
              <article key={supplier.id}>
                <strong>{supplier.supplier}</strong>
                <span>{supplier.pic || supplier.contactNo || supplier.email || supplier.address}</span>
              </article>
            ))
          )}
        </div>

        <div className="movement-list">
          <h3>
            <History size={16} aria-hidden="true" />
            Movement History
          </h3>
          {detail.movements.length === 0 && detailSyncing ? (
            <span className="spare-line-skeleton" aria-label="Loading movement history"><i /><i /><i /></span>
          ) : detail.movements.length === 0 ? (
            <p>No movements yet.</p>
          ) : (
            detail.movements.slice(0, 20).map((movement) => (
              <article key={movement.id} className={`movement-row sync-${movement.syncStatus}`}>
                <div>
                  <strong>{movement.type.replace("_", " ")}</strong>
                  <span>{movement.workOrderNumber || "Manual"} - {movement.actorName}</span>
                </div>
                <em>{numberText(movement.beforeStock)} to {numberText(movement.afterStock)}</em>
                <time>{formatDateTime(movement.createdAt)}</time>
              </article>
            ))
          )}
        </div>
      </section>
    );
  }

  function renderRecentMovementPanel() {
    return (
      <section className="section-panel spare-detail-panel spare-side-panel">
        <div className="section-header">
          <div>
            <h2>Recent Movement</h2>
            <span>{recentMovements.length} latest transactions</span>
          </div>
          <Activity size={20} aria-hidden="true" />
        </div>
        <div className="movement-list">
          {recentMovements.length === 0 ? (
            <p>No stock movements yet.</p>
          ) : (
            recentMovements.map((movement) => (
              <article key={movement.id} className={`movement-row sync-${movement.syncStatus}`}>
                <div>
                  <strong>{movement.itemNo}</strong>
                  <span>{movement.type.replace("_", " ")} - {movement.actorName}</span>
                </div>
                <em>{numberText(movement.beforeStock)} to {numberText(movement.afterStock)}</em>
              </article>
            ))
          )}
        </div>
      </section>
    );
  }

  function exportReorderList() {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadText(`reorder-list-${stamp}.csv`, `\ufeff${reorderCsv(reorderParts)}`, "text/csv;charset=utf-8");
  }

  function renderDashboard() {
    if (inventoryLoading) return <PageSkeleton label="Loading spare parts" compact />;
    const shortTiers: StockTier[] = ["out", "low", "nomin", "ok"];
    const preview = reorderParts.slice(0, 10);

    return (
      <>
        <section className="section-panel store-health" aria-labelledby="store-health-title">
          <h2 id="store-health-title" className="sr-only">Stock status</h2>
          <ul className="health-figures ds-stagger">
            {shortTiers.map((tier) => (
              <li key={tier}>
                <Link to={`/spare-parts/inventory?show=${tier}`} className={`health-figure tier-${tier}`}>
                  <strong>{numberText(tierCounts[tier])}</strong>
                  <span><i className="legend-swatch" aria-hidden="true" />{tierLabel[tier]}</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="health-bar" aria-hidden="true">
            {shortTiers.map((tier) => tierCounts[tier] > 0 ? (
              <i key={tier} className={`tier-${tier}`} style={{ flexGrow: tierCounts[tier] }} />
            ) : null)}
          </div>
          <dl className="health-totals">
            <div><dt>Active parts</dt><dd>{numberText(activeCount)}</dd></div>
            <div><dt>Stock value</dt><dd>{money.format(summary.totalValue)}</dd></div>
            {tierCounts.inactive > 0 ? (
              <div><dt>Inactive, not counted</dt><dd><Link to="/spare-parts/inventory?show=inactive">{numberText(tierCounts.inactive)}</Link></dd></div>
            ) : null}
          </dl>
        </section>

        <div className="spare-dashboard-grid">
          <section className="section-panel reorder-panel">
            <div className="section-header">
              <div>
                <h2>Reorder list</h2>
                <span>Out of stock or below minimum, most urgent first: rank A and fast-moving parts lead.</span>
              </div>
              {reorderParts.length > 0 ? (
                <button type="button" className="ghost-button" onClick={exportReorderList}>
                  <Download size={16} aria-hidden="true" />
                  Export CSV
                </button>
              ) : null}
            </div>
            {preview.length === 0 ? (
              <div className="inventory-empty">
                <CheckCircle2 size={22} aria-hidden="true" />
                <strong>Every active part is above its minimum</strong>
              </div>
            ) : (
              <div className="part-list">
                {preview.map((part) => <PartRow key={part.itemNo} part={part} pending={pendingItems.has(part.itemNo)} />)}
              </div>
            )}
            {reorderParts.length > preview.length ? (
              <Link className="show-more-button" to="/spare-parts/inventory">
                See all {numberText(reorderParts.length)} in inventory
              </Link>
            ) : null}
          </section>

          <div className="spare-side-stack">
            <section className="section-panel spare-category-panel">
              <div className="section-header">
                <div>
                  <h2>By category</h2>
                  <span>Active parts, categories with most shortages first</span>
                </div>
                <Boxes size={20} aria-hidden="true" />
              </div>
              <div className="category-stack-list">
                {categoryStats.length === 0 ? <p>No category data yet.</p> : categoryStats.map((item) => (
                  <Link key={item.name} to={`/spare-parts/inventory?cat=${encodeURIComponent(item.name)}`} className="category-stack-row">
                    <strong>{item.name}</strong>
                    <em>{item.counts.out + item.counts.low > 0 ? `${item.counts.out + item.counts.low} to reorder` : "All stocked"} · {item.active}</em>
                    <span className="category-stack-track" style={{ width: `${Math.max(6, (item.active / categoryChartMax) * 100)}%` }} aria-hidden="true">
                      {shortTiers.map((tier) => item.counts[tier] > 0 ? <i key={tier} className={`tier-${tier}`} style={{ flexGrow: item.counts[tier] }} /> : null)}
                    </span>
                  </Link>
                ))}
              </div>
            </section>

            {canManage ? (
              <section className="section-panel data-gap-panel">
                <div className="section-header">
                  <div>
                    <h2>Missing details</h2>
                    <span>Active parts with gaps. Open a part and choose Edit details to fill them in.</span>
                  </div>
                  <ClipboardList size={20} aria-hidden="true" />
                </div>
                <div className="data-gap-list">
                  <Link to="/spare-parts/inventory?show=nomin">
                    <span><strong>Out, no minimum</strong><small>Set a minimum, or mark the part inactive</small></span>
                    <b>{numberText(tierCounts.nomin)}</b>
                  </Link>
                  {gapCounts.map(({ gap, count }) => (
                    <Link key={gap} to={`/spare-parts/inventory?gap=${gap}`}>
                      <span><strong>{gapLabel[gap]}</strong><small>{gap === "price" ? "Stock value is understated" : gap === "supplier" ? "Nobody to order from" : "Shortages can't be detected"}</small></span>
                      <b>{numberText(count)}</b>
                    </Link>
                  ))}
                </div>
              </section>
            ) : null}

            {renderRecentMovementPanel()}
          </div>
        </div>
      </>
    );
  }

  const title = technicianMode ? "Parts" : view === "scanner" ? "Spare Part Issue" : view === "inventory" || view === "detail" ? "Spare Inventory" : "Spare Parts";

  return (
    <section className={`page-stack spare-page spare-view-${view} ${technicianMode ? "technician-spare-page" : ""}`}>
      <div className="page-title-row page-title-clean">
        <div>
          <p className="eyebrow">{technicianMode ? "Store helper" : "Store inventory"}</p>
          <h1>{title}</h1>
          {technicianMode ? <p className="tech-parts-page-intro">Find a part, link it to your job, and keep a clear record.</p> : null}
        </div>
        {canManage && !technicianMode && view !== "scanner" ? (
          <button type="button" className="add-part-button" onClick={() => openPartForm({ mode: "create", category: category !== "all" ? category : "" })}>
            <Plus size={18} aria-hidden="true" />
            Add part
          </button>
        ) : null}
      </div>

      {renderTabs()}
      {technicianMode ? renderTechnicianTabs() : null}
      {partForm ? (
        <SparePartForm
          key={partForm.mode === "edit" ? `edit-${partForm.part.itemNo}-${partForm.error || ""}` : `create-${partForm.error || ""}`}
          request={partForm}
          categories={categories}
          suppliers={supplierNames}
          existingItemNos={existingItemNos}
          onSubmit={(values) => void savePartForm(values)}
          onClose={() => setPartForm(null)}
        />
      ) : null}
      {renderIssueFeedback()}
      {message ? <p className="success-line">{message}</p> : null}
      {error ? <p className="error-line" role="alert">{error}</p> : null}

      {view === "dashboard" ? renderDashboard() : null}
      {view === "inventory" ? (
        <div className="spare-inventory-shell">{renderInventoryPanel()}</div>
      ) : null}
      {view === "detail" ? (
        <div className="spare-layout">
          <div className="spare-main">{renderDetailPanel()}</div>
          <aside className="spare-side">{renderRecentMovementPanel()}</aside>
        </div>
      ) : null}
      {view === "scanner" ? (
        <div className="spare-scanner-shell">
          <div className="spare-scanner-only">{technicianMode ? <div className={`tech-parts-view tech-parts-view-${technicianPartView}`} role="tabpanel" key={technicianPartView}>{technicianPartView === "issue" ? renderTechnicianIssuePanel() : renderTechnicianHistoryPanel()}</div> : renderScannerPanel()}</div>
          {!technicianMode ? <div className="spare-scanner-recent">{renderRecentMovementPanel()}</div> : null}
        </div>
      ) : null}
    </section>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderPlus,
  Image as ImageIcon,
  List,
  Loader2,
  Map as MapIcon,
  MapPin,
  Plus,
  Settings2,
  LineChart,
  X,
  Sparkles,
  Pentagon,
  Trash2,
} from "lucide-react";
import * as api from "./api";
import type { InterpSet, Item, ItemStatus } from "./types";
import AnswerPanel, { type ConflictState } from "./AnswerPanel";
import AiPanel from "./AiPanel";
import EvidencePanel from "./EvidencePanel";
import GeoMap from "./GeoMap";
import PhotoViewer, { type PhotoViewerHandle } from "./PhotoViewer";
import SetDialog from "./SetDialog";
import AddItemsDialog from "./AddItemsDialog";
import ExportDialog from "./ExportDialog";
import { rememberCrop } from "./CropPicker";
import { draftFromItem, emptyDraft, isDirty, nextItemId, toPatch, type Draft } from "./logic/answerFlow";
import { classLabel } from "./logic/classSearch";
import { fmtYear, useIT, type IKey } from "./strings";
import { useInterp } from "./context";
import { btn, cx, Dialog, Notice, Segmented, Skeleton, useMedia } from "./ui";

const PAGE = 200;
type Filter = "all" | ItemStatus;

const isTyping = (el: Element | null) => !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT");

function PolicyChip({ policy }: { policy: InterpSet["ai_policy"] }) {
  const { t } = useIT();
  const cls =
    policy === "off"
      ? "bg-[var(--ip-warn-bg)] text-[var(--ip-warn-ink)] border-[var(--ip-warn-line)]"
      : policy === "open"
        ? "bg-[var(--ip-ai-tint)] text-[var(--ip-info-ink)] border-[var(--ip-ai-line)]"
        : "bg-white text-[var(--ip-muted)] border-[var(--ip-line-strong)]";
  return <span className={cx("inline-flex items-center rounded-full border px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap", cls)} data-testid="policy-chip">{t(`policy_${policy}` as IKey)}</span>;
}

function StatusDot({ status }: { status: ItemStatus }) {
  const { t } = useIT();
  const cls = status === "checked" ? "bg-[var(--ip-primary)] text-white" : status === "answered" ? "bg-[var(--ip-primary-tint)] text-[var(--ip-primary-press)]" : "bg-[var(--ip-press)] text-[var(--ip-muted)]";
  return <span className={cx("inline-flex rounded-full px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap", cls)}>{t(`status_${status}` as IKey)}</span>;
}

function KindIcon({ kind }: { kind: Item["kind"] }) {
  return kind === "photo" ? <ImageIcon size={16} aria-hidden /> : kind === "point" ? <MapPin size={16} aria-hidden /> : <Pentagon size={15} aria-hidden />;
}

export default function WorkTab({ registerGuard }: { registerGuard: (g: (() => boolean) | null) => void }) {
  const { t, lang } = useIT();
  const { classes, errText, toast, status, refreshStatus } = useInterp();
  const [params, setParams] = useSearchParams();
  const setId = params.get("set");
  const itemId = params.get("item");
  const desktop = useMedia("(min-width: 1024px)");
  const wide = useMedia("(min-width: 768px)");

  const [sets, setSets] = useState<InterpSet[] | null>(null);
  const [setsErr, setSetsErr] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemsErr, setItemsErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [item, setItem] = useState<Item | null>(null);
  const [itemErr, setItemErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft());
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [view, setView] = useState<"photo" | "map">("photo");
  const [guard, setGuard] = useState<{ go: () => void } | null>(null);
  const [dialog, setDialog] = useState<null | "newSet" | "editSet" | "add" | "export" | "deleteItem">(null);
  const [addMode, setAddMode] = useState<"photos" | "map" | "import">("photos");
  const [listOpen, setListOpen] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const photo = useRef<PhotoViewerHandle | null>(null);

  const set = useMemo(() => sets?.find((s) => s.id === setId) ?? null, [sets, setId]);
  const dirty = item ? isDirty(draft, item) : false;

  // -------------------------------------------------------------- loading
  const loadSets = useCallback(() => {
    setSetsErr(null);
    api.listSets().then(setSets).catch((e) => setSetsErr(errText(e)));
  }, [errText]);
  useEffect(loadSets, [loadSets]);

  const refreshSet = useCallback((id: string) => {
    api.getSet(id).then((s) => setSets((list) => (list ? list.map((x) => (x.id === s.id ? s : x)) : list))).catch(() => undefined);
  }, []);

  const loadItems = useCallback(
    async (offset = 0) => {
      if (!setId) return;
      setItemsLoading(true);
      setItemsErr(null);
      try {
        const r = await api.listItems(setId, { offset, limit: PAGE, ...(filter !== "all" ? { status: filter } : {}) });
        setItems((cur) => (offset ? [...cur, ...r.items] : r.items));
        setTotal(r.total);
        setSets((list) => (list ? list.map((x) => (x.id === r.set.id ? r.set : x)) : list));
      } catch (e) {
        setItemsErr(errText(e));
      } finally {
        setItemsLoading(false);
      }
    },
    [setId, filter, errText],
  );
  useEffect(() => {
    setItems([]);
    setTotal(0);
    loadItems(0);
  }, [loadItems]);

  const openedFresh = useRef<string | null>(null);
  useEffect(() => {
    let alive = true;
    setConflict(null);
    setItemErr(null);
    if (!itemId) {
      setItem(null);
      setDraft(emptyDraft());
      return;
    }
    if (openedFresh.current === itemId && item?.id === itemId) return;
    openedFresh.current = itemId;
    const cached = items.find((x) => x.id === itemId) ?? null;
    if (cached) {
      setItem(cached);
      setDraft(draftFromItem(cached));
      setView(cached.kind === "photo" ? "photo" : "map");
    } else setItem(null);
    api
      .getItem(itemId)
      .then((it) => {
        if (!alive) return;
        setItem(it);
        setDraft(draftFromItem(it));
        setView(it.kind === "photo" ? "photo" : "map");
      })
      .catch((e) => alive && setItemErr(errText(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  // Open jobs: follow them until they finish.
  const openJobs = item?.jobs.some((j) => j.status === "queued" || j.status === "running");
  useEffect(() => {
    if (!item || !openJobs) return;
    const id = window.setInterval(() => {
      api.getItem(item.id).then((it) => {
        setItem((cur) => (cur && cur.id === it.id ? it : cur));
        setItems((list) => list.map((x) => (x.id === it.id ? it : x)));
      }).catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(id);
  }, [item, openJobs]);

  // -------------------------------------------------------------- navigation with the unsaved-answer guard
  const go = useCallback(
    (next: { set?: string | null; item?: string | null }) => {
      const p = new URLSearchParams(params);
      if (next.set !== undefined) {
        if (next.set) p.set("set", next.set);
        else p.delete("set");
      }
      if (next.item !== undefined) {
        if (next.item) p.set("item", next.item);
        else p.delete("item");
      }
      setParams(p);
      setListOpen(false);
    },
    [params, setParams],
  );
  const guarded = useCallback(
    (fn: () => void) => {
      if (dirty) setGuard({ go: fn });
      else fn();
    },
    [dirty],
  );
  useEffect(() => {
    registerGuard(dirty ? () => true : null);
  }, [dirty, registerGuard]);
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const idx = item ? items.findIndex((x) => x.id === item.id) : -1;
  const prevId = idx > 0 ? items[idx - 1].id : null;
  const nextId = idx >= 0 && idx < items.length - 1 ? items[idx + 1].id : null;

  // -------------------------------------------------------------- save
  const applyItem = (it: Item) => {
    setItem(it);
    setItems((list) => list.map((x) => (x.id === it.id ? it : x)));
  };
  const save = async (goNext: boolean, st?: "checked", base?: Item) => {
    if (!item) return;
    setSaving(true);
    try {
      const saved = await api.patchItem(item.id, toPatch(draft, (base ?? item).updated_at, st));
      if (draft.crop_key) rememberCrop(draft.crop_key);
      applyItem(saved);
      setDraft(draftFromItem(saved));
      setConflict(null);
      toast(t("saved"));
      if (setId) refreshSet(setId);
      if (goNext) {
        const n = nextItemId(items.map((x) => (x.id === saved.id ? saved : x)), saved.id);
        if (n) go({ item: n });
      }
    } catch (e) {
      const err = e as api.InterpError;
      if (err.status === 409 && err.item) setConflict({ server: err.item });
      else toast(errText(e), "error");
    } finally {
      setSaving(false);
    }
  };
  const onConflict = (keepMine: boolean) => {
    if (!conflict) return;
    if (keepMine) save(false, undefined, conflict.server);
    else {
      applyItem(conflict.server);
      setDraft(draftFromItem(conflict.server));
      setConflict(null);
    }
  };

  // -------------------------------------------------------------- keys: J/K items, R rotate, +/- zoom
  useEffect(() => {
    if (dialog || guard) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(document.activeElement)) return;
      const k = e.key.toLowerCase();
      if (k === "j" && nextId) guarded(() => go({ item: nextId }));
      else if (k === "k" && prevId) guarded(() => go({ item: prevId }));
      else if (k === "r") photo.current?.rotate();
      else if (k === "+" || k === "=") photo.current?.zoom(1.4);
      else if (k === "-") photo.current?.zoom(1 / 1.4);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, guard, nextId, prevId, guarded, go]);

  const analyzeSet = async () => {
    if (!set) return;
    setAnalyzing(true);
    try {
      const r = await api.analyzeSet(set.id, { types: set.ai_policy === "off" ? ["satellite"] : ["photo", "satellite"] });
      const skipped = Object.values(r.skipped ?? {}).reduce((a, b) => a + b, 0) + r.skipped_limit;
      const why = [
        ...Object.entries(r.skipped ?? {}).map(([k, n]) => (k === "no_year" || k === "no_position" ? t(`skip_${k}` as IKey, { n }) : t("skip_other", { k, n }))),
        ...(r.skipped_limit ? [t("skip_limit", { n: r.skipped_limit })] : []),
      ].join(", ");
      toast(t("analyzeSetDone", { q: r.queued }) + (skipped ? ` · ${t("analyzeSetSkipped", { s: skipped, why })}` : ""));
      refreshStatus();
      loadItems(0);
    } catch (e) {
      toast(errText(e), "error");
    } finally {
      setAnalyzing(false);
    }
  };

  const deleteItem = async () => {
    if (!item) return;
    try {
      await api.deleteItem(item.id);
      const n = nextId ?? prevId;
      setItems((l) => l.filter((x) => x.id !== item.id));
      setTotal((x) => x - 1);
      setDialog(null);
      setDraft(emptyDraft());
      go({ item: n });
      if (setId) refreshSet(setId);
    } catch (e) {
      toast(errText(e), "error");
    }
  };

  // ============================================================== render pieces
  const setsList = (
    <div className="space-y-3" data-testid="sets-list">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-[17px] font-bold">{t("sets")}</h2>
        <button type="button" className={btn.primary} onClick={() => setDialog("newSet")} data-testid="new-set">
          <FolderPlus size={18} aria-hidden /> {t("newSet")}
        </button>
      </div>
      <Notice tone="warn" testId="standing-note">{t("setStandingNote")}</Notice>
      {setsErr ? (
        <Notice tone="error" action={<button type="button" className={btn.secondary} onClick={loadSets}>{t("retry")}</button>}>{setsErr}</Notice>
      ) : sets === null ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[72px] w-full rounded-2xl" />)}</div>
      ) : sets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--ip-line-strong)] bg-white px-4 py-8 text-center space-y-3" data-testid="sets-empty">
          <p className="text-[15px] text-[var(--ip-muted)] max-w-sm mx-auto">{t("setsEmpty")}</p>
          <button type="button" className={btn.primary} onClick={() => setDialog("newSet")}><FolderPlus size={18} aria-hidden /> {t("newSet")}</button>
        </div>
      ) : (
        <ul className="space-y-2">
          {sets.map((s) => {
            const done = s.counts.answered + s.counts.checked;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => guarded(() => go({ set: s.id, item: null }))}
                  className={cx(
                    "w-full text-left rounded-2xl border bg-white px-3.5 py-3 space-y-1.5 transition-colors duration-150 hover:border-[var(--ip-line-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]",
                    s.id === setId ? "border-[var(--ip-primary)]" : "border-[var(--ip-line)]",
                  )}
                  data-testid="set-row"
                >
                  <div className="flex items-start gap-2">
                    <span className="flex-1 text-[15px] font-bold leading-snug break-words">{s.name}</span>
                    <PolicyChip policy={s.ai_policy} />
                  </div>
                  <div className="flex items-center gap-3 text-[13px] text-[var(--ip-muted)]">
                    <span>{t("counts", { a: done, n: s.counts.items })}</span>
                    {s.counts.checked > 0 && <span>{t("countsChecked", { c: s.counts.checked })}</span>}
                  </div>
                  <span className="block h-1.5 rounded-full bg-[var(--ip-press)] overflow-hidden" aria-hidden>
                    <span className="block h-full bg-[var(--ip-primary)]" style={{ width: s.counts.items ? `${(done / s.counts.items) * 100}%` : "0%" }} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  const setHeader = set && (
    <div className="space-y-2.5" data-testid="set-header">
      <button type="button" className={cx(btn.ghost, "-ml-2 px-2 min-h-10 text-[14px]")} onClick={() => guarded(() => go({ set: null, item: null }))} data-testid="back-to-sets">
        <ArrowLeft size={18} aria-hidden /> {t("allSets")}
      </button>
      <div className="flex items-start gap-2">
        <h2 className="flex-1 text-[17px] font-bold leading-snug break-words" data-testid="set-name">{set.name}</h2>
        <button type="button" className={btn.icon} onClick={() => setDialog("editSet")} aria-label={t("setSettings")} title={t("setSettings")} data-testid="edit-set">
          <Settings2 size={20} aria-hidden />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--ip-muted)]">
        <PolicyChip policy={set.ai_policy} />
        <span>{t("counts", { a: set.counts.answered + set.counts.checked, n: set.counts.items })}</span>
      </div>
      {set.note && <p className="text-[13px] text-[var(--ip-muted)] whitespace-pre-line line-clamp-3">{set.note}</p>}
      <div className="grid grid-cols-1 gap-2">
        <button type="button" className={btn.primary} onClick={() => openAdd("photos")} data-testid="add-items">
          <Plus size={18} aria-hidden /> {t("addItems")}
        </button>
        <button type="button" className={cx(btn.secondary, "text-[14px] px-3")} onClick={analyzeSet} disabled={analyzing || !set.counts.items} data-testid="analyze-set">
          {analyzing ? <Loader2 size={16} className="animate-spin" aria-hidden /> : set.ai_policy === "off" ? <LineChart size={16} aria-hidden /> : <Sparkles size={16} aria-hidden />}
          <span className="truncate">{set.ai_policy === "off" ? t("fetchEvidenceSet") : t("analyzeSet")}</span>
        </button>
        <button type="button" className={cx(btn.secondary, "text-[14px] px-3")} onClick={() => setDialog("export")} data-testid="export-open">
          <Download size={16} aria-hidden /> {t("export")}
        </button>
      </div>
      {status && !status.worker_online && status.queue.queued > 0 && <Notice tone="warn" testId="engine-offline">{t("engineOffLong")}</Notice>}
    </div>
  );

  const filterOpts: { value: Filter; label: string }[] = [
    { value: "all", label: t("filterAll") },
    { value: "new", label: t("filterNew") },
    { value: "answered", label: t("status_answered") },
    { value: "checked", label: t("status_checked") },
  ];
  const itemList = (
    <div className="space-y-2">
      <Segmented size="sm" fill label={t("items")} value={filter} onChange={(f) => guarded(() => setFilter(f))} options={filterOpts} />
      {itemsErr ? (
        <Notice tone="error" action={<button type="button" className={btn.secondary} onClick={() => loadItems(0)}>{t("retry")}</button>}>{itemsErr}</Notice>
      ) : itemsLoading && !items.length ? (
        <div className="space-y-1.5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-14 w-full rounded-xl" />)}</div>
      ) : !items.length ? (
        <div className="rounded-2xl border border-dashed border-[var(--ip-line-strong)] bg-white px-4 py-6 text-center space-y-3" data-testid="items-empty">
          <p className="text-[14px] text-[var(--ip-muted)]">{filter === "all" ? t("itemsEmpty") : t("itemsFilterEmpty")}</p>
          {filter === "all" && <button type="button" className={btn.primary} onClick={() => setDialog("add")}><Plus size={18} aria-hidden /> {t("addItems")}</button>}
        </div>
      ) : (
        <ul className="space-y-1" data-testid="item-list">
          {items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                onClick={() => it.id !== itemId && guarded(() => go({ item: it.id }))}
                aria-current={it.id === itemId ? "true" : undefined}
                className={cx(
                  "w-full flex items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]",
                  it.id === itemId ? "bg-white shadow-[0_1px_3px_rgba(15,30,45,0.12)] ring-1 ring-[var(--ip-primary)]" : "hover:bg-white",
                )}
                data-testid="item-row"
              >
                <span className="w-11 h-11 shrink-0 rounded-lg overflow-hidden bg-[var(--ip-press)] flex items-center justify-center text-[var(--ip-muted)]">
                  {it.photo ? <img src={it.photo.url} alt="" loading="lazy" className="w-full h-full object-cover" /> : <KindIcon kind={it.kind} />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[14px] font-semibold truncate">
                    <span className="tabular-nums">#{it.seq}</span> {it.client_ref ? <span className="font-normal text-[var(--ip-muted)]">{it.client_ref}</span> : <span className="font-normal text-[var(--ip-muted)]">{t(`kind_${it.kind}` as IKey)}</span>}
                  </span>
                  <span className="block text-[13px] text-[var(--ip-muted)] truncate">{it.answer?.crop_key ? classLabel(classes, it.answer.crop_key, lang) : "–"}</span>
                </span>
                <StatusDot status={it.status} />
              </button>
            </li>
          ))}
          {items.length < total && (
            <li>
              <button type="button" className={cx(btn.ghost, "w-full")} onClick={() => loadItems(items.length)} disabled={itemsLoading}>
                {itemsLoading && <Loader2 size={16} className="animate-spin" aria-hidden />} {t("loadMore")} ({items.length}/{total})
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );

  const left = <div className="space-y-4">{set ? <>{setHeader}{itemList}</> : setsList}</div>;

  const hasMap = item && (item.lon !== null || item.geometry);
  const stage = item && (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5 flex-wrap">
        {!desktop && (
          <button type="button" className={cx(btn.secondary, "px-3")} onClick={() => setListOpen(true)} aria-label={t("openList", { i: idx + 1, n: total })} data-testid="open-list">
            <List size={18} aria-hidden /> <span className="tabular-nums">{wide ? t("openList", { i: idx + 1, n: total }) : `${idx + 1}/${total}`}</span>
          </button>
        )}
        <h2 className="flex-1 min-w-0 text-[16px] font-bold truncate" data-testid="item-title">
          <span className="tabular-nums">#{item.seq}</span> <span className="font-semibold text-[var(--ip-muted)]">{t(`kind_${item.kind}` as IKey)}{item.client_ref ? ` · ${item.client_ref}` : ""}{item.year ? ` · ${t("year")} ${fmtYear(item.year, lang)}` : ""}</span>
        </h2>
        <button type="button" className={btn.icon} disabled={!prevId} onClick={() => prevId && guarded(() => go({ item: prevId }))} aria-label={t("prevItem")} title={`${t("prevItem")} (K)`} data-testid="prev-item">
          <ChevronLeft size={22} aria-hidden />
        </button>
        <button type="button" className={btn.icon} disabled={!nextId} onClick={() => nextId && guarded(() => go({ item: nextId }))} aria-label={t("nextItem")} title={`${t("nextItem")} (J)`} data-testid="next-item">
          <ChevronRight size={22} aria-hidden />
        </button>
        <button type="button" className={btn.icon} onClick={() => setDialog("deleteItem")} aria-label={t("deleteItem")} title={t("deleteItem")}>
          <Trash2 size={18} aria-hidden />
        </button>
      </div>
      {item.photo && hasMap && (
        <Segmented
          size="sm"
          label={t("viewPhoto")}
          value={view}
          onChange={setView}
          options={[
            { value: "photo", label: t("viewPhoto") },
            { value: "map", label: t("viewMap") },
          ]}
        />
      )}
      {item.photo && view === "photo" ? (
        <PhotoViewer itemId={item.id} url={item.photo.url} handleRef={photo} onRetry={() => api.getItem(item.id).then(applyItem).catch((e) => toast(errText(e), "error"))} className={cx("rounded-2xl", desktop ? "h-[min(62vh,680px)]" : wide ? "h-[44vh]" : "h-[38vh]")} />
      ) : hasMap ? (
        <GeoMap
          className={cx("rounded-2xl", desktop ? "h-[min(62vh,680px)]" : wide ? "h-[44vh]" : "h-[38vh]")}
          ariaLabel={t("viewMap")}
          outline={item.geometry}
          point={item.geometry ? null : item.lon !== null && item.lat !== null ? [item.lon, item.lat] : null}
          fitKey={item.id}
          testId="item-map"
        />
      ) : (
        <div className="ip-stage rounded-2xl h-48 flex items-center justify-center text-white/80 text-[14px]">{t("noPosition")}</div>
      )}
      {item.position_source === "exif" && <p className="text-[12px] text-[var(--ip-muted)]">{t("posExif")}</p>}
    </div>
  );

  const answer = item && classes && set && (
    <div className="space-y-3">
      <AnswerPanel
        item={item}
        classes={classes}
        draft={draft}
        setDraft={setDraft}
        saving={saving}
        onSave={(n, st) => save(n, st)}
        conflict={conflict}
        onConflict={onConflict}
        desktop={desktop}
        keysActive={!dialog && !guard}
      />
      <AiPanel item={item} policy={set.ai_policy} classes={classes} draftDirty={dirty} onItem={(it) => { applyItem(it); if (!dirty) setDraft(draftFromItem(it)); }} />
    </div>
  );

  const itemLoading = itemId && !item && !itemErr && (
    <div className="space-y-3"><Skeleton className="h-8 w-1/2" /><Skeleton className="h-[40vh] w-full rounded-2xl" /></div>
  );

  const openAdd = (m: "photos" | "map" | "import") => {
    setAddMode(m);
    setDialog("add");
  };
  const placeholder = set && !itemId && (
    <div className="h-full min-h-60 flex items-center justify-center text-center px-6" data-testid="pick-item">
      {items.length || itemsLoading || filter !== "all" ? (
        <p className="text-[15px] text-[var(--ip-muted)] max-w-xs">{t("pickItem")}</p>
      ) : (
        <div className="max-w-lg space-y-4" data-testid="empty-start">
          <h2 className="text-[18px] font-bold">{t("startTitle")}</h2>
          <p className="text-[15px] text-[var(--ip-muted)]">{t("itemsEmpty")}</p>
          <div className="grid gap-2 sm:grid-cols-3 text-left">
            {([
              ["photos", ImageIcon, "addPhotos", "startPhotos"],
              ["map", MapIcon, "addOnMap", "startMap"],
              ["import", List, "addImport", "startImport"],
            ] as const).map(([m, Icon, label, hint]) => (
              <button key={m} type="button" onClick={() => openAdd(m)} className="rounded-2xl border border-[var(--ip-line)] bg-white p-3 space-y-1 text-left hover:border-[var(--ip-line-strong)] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ip-focus)]">
                <Icon size={20} className="text-[var(--ip-primary)]" aria-hidden />
                <span className="block text-[15px] font-bold">{t(label)}</span>
                <span className="block text-[13px] leading-snug text-[var(--ip-muted)]">{t(hint)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  const dialogs = (
    <>
      {dialog === "newSet" && <SetDialog set={null} onClose={() => setDialog(null)} onSaved={(s) => { setSets((l) => [s, ...(l ?? [])]); setDialog(null); go({ set: s.id, item: null }); }} />}
      {dialog === "editSet" && set && (
        <SetDialog
          set={set}
          onClose={() => setDialog(null)}
          onSaved={(s) => {
            setSets((l) => (l ?? []).map((x) => (x.id === s.id ? s : x)));
            setDialog(null);
            if (item) api.getItem(item.id).then(applyItem).catch(() => undefined);
          }}
          onDeleted={(id) => {
            setSets((l) => (l ?? []).filter((x) => x.id !== id));
            setDialog(null);
            setDraft(emptyDraft());
            go({ set: null, item: null });
          }}
        />
      )}
      {dialog === "add" && set && <AddItemsDialog setId={set.id} initialMode={addMode} near={(() => { const p = (item && item.lon !== null ? item : items.find((x) => x.lon !== null)); return p && p.lon !== null && p.lat !== null ? [p.lon, p.lat] as [number, number] : null; })()} onClose={() => setDialog(null)} onAdded={() => { loadItems(0); refreshSet(set.id); }} />}
      {dialog === "export" && set && <ExportDialog set={set} onClose={() => setDialog(null)} />}
      {dialog === "deleteItem" && item && (
        <Dialog
          title={t("deleteItem")}
          onClose={() => setDialog(null)}
          footer={
            <>
              <button type="button" className={btn.secondary} onClick={() => setDialog(null)}>{t("cancel")}</button>
              <button type="button" className={cx(btn.primary, "bg-[var(--ip-danger)] hover:bg-[#8f1c13]")} onClick={deleteItem}>{t("delete")}</button>
            </>
          }
        >
          <p className="text-[15px]">{t("deleteItemConfirm", { n: item.seq })}</p>
        </Dialog>
      )}
      {guard && (
        <Dialog
          title={t("unsavedTitle")}
          onClose={() => setGuard(null)}
          testId="unsaved-guard"
          footer={
            <>
              <button type="button" className={btn.ghost} onClick={() => setGuard(null)} data-testid="guard-stay">{t("unsavedStay")}</button>
              <button type="button" className={btn.danger} onClick={() => { const g = guard; setGuard(null); if (item) setDraft(draftFromItem(item)); g.go(); }} data-testid="guard-discard">{t("unsavedDiscard")}</button>
            </>
          }
        >
          <p className="text-[15px]">{t("unsavedBody")}</p>
        </Dialog>
      )}
    </>
  );

  // ============================================================== layouts
  if (desktop) {
    return (
      <div className={cx("h-full grid", itemId ? "grid-cols-[300px_minmax(0,1fr)_400px] xl:grid-cols-[320px_minmax(0,1fr)_420px]" : "grid-cols-[320px_minmax(0,1fr)]")}>
        <aside className="ip-scroll overflow-y-auto border-r border-[var(--ip-line)] px-4 py-4" aria-label={t("sets")}>{left}</aside>
        <main className="ip-scroll overflow-y-auto px-5 py-4 space-y-4 min-w-0">
          {itemErr && <Notice tone="error">{itemErr}</Notice>}
          {!set && sets !== null && (
            <div className="h-full min-h-60 flex items-center justify-center text-center"><p className="text-[15px] text-[var(--ip-muted)] max-w-sm">{sets.length ? t("pickSet") : t("setsEmpty")}</p></div>
          )}
          {itemLoading}
          {stage}
          {item && <EvidencePanel item={item} />}
          {placeholder}
        </main>
        {itemId && (
          <aside className="ip-scroll overflow-y-auto border-l border-[var(--ip-line)] bg-[#f7f9fa] px-4 py-4" aria-label={t("q1")}>
            {answer}
          </aside>
        )}
        {dialogs}
      </div>
    );
  }

  // Tablet and phone: one column for the item; the list is a sheet.
  return (
    <div className="h-full ip-scroll overflow-y-auto">
      <div className="px-3 sm:px-5 py-3 space-y-4 max-w-3xl mx-auto">
        {!itemId ? (
          left
        ) : (
          <>
            {itemErr && <Notice tone="error">{itemErr}</Notice>}
            {itemLoading}
            {stage}
            <div className={cx(wide && "grid grid-cols-[minmax(0,1fr)] gap-4")}>{answer}</div>
            {item && <EvidencePanel item={item} />}
          </>
        )}
      </div>
      {listOpen && (
        <div className="fixed inset-0 z-[70] flex" role="dialog" aria-modal="true" aria-label={t("items")}>
          <button type="button" className="flex-1 bg-[rgba(11,19,38,0.45)]" aria-label={t("close")} onClick={() => setListOpen(false)} />
          <div className="w-[min(88vw,380px)] h-full bg-[var(--ip-ground)] ip-scroll overflow-y-auto px-3 py-3 shadow-[0_0_32px_rgba(11,19,38,0.3)]" data-testid="list-sheet">
            <div className="flex items-center justify-between -mt-1 mb-1">
              <span className="text-[15px] font-bold">{t("items")}</span>
              <button type="button" className={btn.icon} onClick={() => setListOpen(false)} aria-label={t("close")} data-testid="list-close">
                <X size={20} aria-hidden />
              </button>
            </div>
            {left}
          </div>
        </div>
      )}
      {dialogs}
    </div>
  );
}

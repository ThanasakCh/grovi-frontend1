/** Header pills + sheets for background work: the offline queue and file uploads (both app-level). */
import { useState } from "react";
import { AlertTriangle, CheckCircle2, CloudUpload, Loader2, Pencil, RotateCcw, Trash2, Upload, X } from "lucide-react";
import { useT } from "../strings";
import { fmtBytes, fmtDateTime, fmtTime } from "../format";
import type { QueuedPoint } from "../offlineStore";
import { useProjectsApp, type UploadJob } from "../appState";
import { btn, cx, ErrorBox, ProgressBar, Sheet, Spinner, useFeedback, useOnline } from "./ui";

export function QueuePill({ items, syncing, onOpen }: { items: QueuedPoint[]; syncing: boolean; onOpen: () => void }) {
  const { t } = useT();
  const n = items.length;
  if (!n) return null;
  const hasError = items.some((i) => i.status === "error");
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cx(
        "min-h-11 inline-flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 text-sm font-bold shadow-sm border shrink-0",
        hasError ? "bg-rose-600 text-white border-rose-700" : "bg-amber-400 text-amber-950 border-amber-500",
      )}
      aria-live="polite"
      aria-label={t("pendingN", { n })}
    >
      {syncing ? <Spinner size={16} /> : hasError ? <AlertTriangle size={18} aria-hidden /> : <CloudUpload size={18} aria-hidden />}
      <span className="whitespace-nowrap sm:hidden">{t("pendingShort", { n })}</span>
      <span className="whitespace-nowrap max-sm:hidden">{t("pendingN", { n })}</span>
    </button>
  );
}

export function QueueSheet({
  open, onClose, items, otherCount = 0, projectName, onEdit,
}: {
  open: boolean;
  onClose: () => void;
  items: QueuedPoint[];
  otherCount?: number;
  /** Shown per item on the list page (items of several projects). */
  projectName?: (projectId: string) => string | undefined;
  /** Edit a point that the server rejected (4xx). */
  onEdit?: (item: QueuedPoint) => void;
}) {
  const { queue } = useProjectsApp();
  const { t, lang } = useT();
  const { confirm } = useFeedback();
  const online = useOnline();
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t("queueTitle")}
      subtitle={t("queueHint")}
      footer={
        <button type="button" className={cx(btn.primary, "w-full")} onClick={() => queue.syncNow({ force: true })} disabled={queue.syncing || !items.length || queue.paused}>
          {queue.syncing ? <Spinner size={18} /> : <CloudUpload size={18} />}
          {queue.syncing ? t("sending") : t("sendNow")}
        </button>
      }
    >
      {queue.paused && <div className="mb-2" data-testid="queue-paused"><ErrorBox tone="warn" message={t("queuePausedPreview")} /></div>}
      {!online && <ErrorBox tone="warn" message={t("offlineBanner")} />}
      {!queue.storageOk && <div className="mt-2"><ErrorBox tone="warn" message={t("storageOff")} /></div>}
      {!items.length && <p className="text-sm text-slate-500 py-6 text-center">{t("queueEmpty")}</p>}
      <ul className="space-y-2 mt-3" aria-live="polite">
        {items.map((item) => {
          const needsUser = item.status === "error";
          const retryAt = item.status === "pending" && item.next_attempt_at && item.next_attempt_at > Date.now() ? item.next_attempt_at : null;
          return (
            <li key={item.client_id} className={cx("rounded-2xl border p-3 space-y-1.5", needsUser ? "border-rose-300 bg-rose-50/40" : "border-slate-200")}>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-slate-900">{item.point_code ?? t("newPoint")}</span>
                <span
                  className={cx(
                    "text-xs font-semibold rounded-full px-2 py-0.5",
                    needsUser ? "bg-rose-100 text-rose-800" : item.status === "syncing" ? "bg-sky-100 text-sky-800" : "bg-amber-100 text-amber-900",
                  )}
                >
                  {t(`queueStatus_${item.status}` as "queueStatus_pending")}
                </span>
                <span className="ml-auto text-xs text-slate-500">{fmtDateTime(item.created_at, lang)}</span>
              </div>
              {projectName?.(item.project_id) && <p className="text-xs font-semibold text-slate-700 break-words">{projectName(item.project_id)}</p>}
              <p className="text-xs text-slate-600">
                {item.payload.lat.toFixed(5)}, {item.payload.lng.toFixed(5)}
                {item.photos.length > 0 && ` · ${t("queuePhotosLeft", { n: item.photos.length })}`}
              </p>
              {needsUser && <p className="text-xs font-semibold text-rose-800">{t("queueNeedsAction")}</p>}
              {item.error && (
                <p className={cx("text-xs break-words", needsUser ? "text-rose-700" : "text-slate-600")}>
                  {item.last_status ? `HTTP ${item.last_status}: ` : ""}
                  {item.error}
                </p>
              )}
              {retryAt && <p className="text-xs text-slate-500">{t("queueRetryAt", { t: fmtTime(new Date(retryAt), lang) })}</p>}
              {needsUser && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {onEdit && !item.point_id && (
                    <button type="button" className={cx(btn.small, "min-h-11")} onClick={() => onEdit(item)} disabled={queue.paused}>
                      <Pencil size={14} /> {t("edit")}
                    </button>
                  )}
                  <button type="button" className={cx(btn.small, "min-h-11")} onClick={() => queue.retry(item.client_id)} disabled={queue.syncing || queue.paused}>
                    <RotateCcw size={14} /> {t("queueRetry")}
                  </button>
                  <button
                    type="button"
                    className={cx(btn.small, "min-h-11 text-rose-700 border-rose-300")}
                    disabled={queue.paused}
                    onClick={async () => {
                      if (await confirm(t("queueDiscardConfirm"), { danger: true, confirmLabel: t("delete") })) queue.discard(item.client_id);
                    }}
                  >
                    <Trash2 size={14} /> {t("delete")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {otherCount > 0 && <p className="text-xs text-slate-500 mt-3">{t("queueOtherProjects", { n: otherCount })}</p>}
    </Sheet>
  );
}

// ------------------------------------------------------------------ uploads

export function UploadsPill({ projectId }: { projectId?: string }) {
  const { uploads } = useProjectsApp();
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const relevant = projectId ? uploads.jobs.filter((j) => j.projectId === projectId) : uploads.jobs;
  const active = uploads.active;
  const failed = relevant.filter((j) => j.stage === "error");
  if (!active.length && !failed.length) return null;
  const running = active.find((j) => j.stage === "uploading" || j.stage === "processing");
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cx(
          "min-h-11 inline-flex items-center gap-1.5 rounded-full px-2.5 sm:px-3 text-sm font-bold shadow-sm border shrink-0",
          active.length ? "bg-sky-600 text-white border-sky-700" : "bg-rose-600 text-white border-rose-700",
        )}
        aria-label={`${t("uploadsTitle")}: ${active.length}`}
      >
        {active.length ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <AlertTriangle size={16} aria-hidden />}
        <span className="whitespace-nowrap tabular-nums">
          {active.length ? `${running ? `${running.progress}%` : t("uploadQueuedState")}${active.length > 1 ? ` · ${active.length}` : ""}` : failed.length}
        </span>
      </button>
      <UploadsSheet open={open} onClose={() => setOpen(false)} projectId={projectId} />
    </>
  );
}

export function UploadsSheet({ open, onClose, projectId }: { open: boolean; onClose: () => void; projectId?: string }) {
  const { uploads } = useProjectsApp();
  const { t } = useT();
  const list = projectId ? uploads.jobs.filter((j) => j.projectId === projectId || j.stage === "uploading" || j.stage === "queued") : uploads.jobs;
  return (
    <Sheet open={open} onClose={onClose} title={t("uploadsTitle")} subtitle={t("uploadsHint")}>
      {!list.length && <p className="text-sm text-slate-500 py-6 text-center">—</p>}
      <ul className="space-y-2" aria-live="polite">
        {list.map((j) => (
          <JobRow key={j.id} job={j} onCancel={() => uploads.cancel(j.id)} onDismiss={() => uploads.dismiss(j.id)} onRetry={() => uploads.retry(j.id)} />
        ))}
      </ul>
    </Sheet>
  );
}

export function JobRow({
  job, onCancel, onDismiss, onRetry, extra,
}: { job: UploadJob; onCancel: () => void; onDismiss: () => void; onRetry?: () => void; extra?: React.ReactNode }) {
  const { t } = useT();
  const active = job.stage === "uploading" || job.stage === "processing" || job.stage === "queued";
  return (
    <li className={cx("rounded-xl border p-3 space-y-2", job.stage === "error" ? "border-rose-200 bg-rose-50" : "border-slate-200 bg-white")}>
      <div className="flex items-center gap-2">
        {job.stage === "done" ? (
          <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
        ) : job.stage === "error" ? (
          <AlertTriangle size={18} className="text-rose-600 shrink-0" />
        ) : job.stage === "cancelled" ? (
          <X size={18} className="text-slate-500 shrink-0" />
        ) : job.stage === "queued" ? (
          <Upload size={18} className="text-slate-400 shrink-0" />
        ) : (
          <Loader2 size={18} className="animate-spin text-emerald-600 shrink-0" />
        )}
        <span className="font-medium text-sm text-slate-900 truncate flex-1 min-w-0">{job.name}</span>
        <span className="text-xs text-slate-500 tabular-nums shrink-0">
          {job.stage === "queued" ? t("uploadQueuedState") : active ? `${job.progress}%` : fmtBytes(job.size)}
        </span>
        {active ? (
          <button type="button" className={cx(btn.small, "min-h-11")} onClick={onCancel}>
            {t("cancel")}
          </button>
        ) : (
          <button type="button" className={btn.icon} onClick={onDismiss} aria-label={t("close")}>
            <X size={16} />
          </button>
        )}
      </div>
      {(job.stage === "uploading" || job.stage === "processing") && job.kind === "raster" && (
        <>
          <ProgressBar value={job.phase === "layer" ? 100 : job.progress} label={job.name} tone={job.phase === "uploading" || job.phase === "layer" ? "emerald" : "sky"} />
          <p className="text-xs text-slate-600">
            <span className="font-semibold">{t(`rasterPhase_${job.phase ?? "reading"}` as "rasterPhase_reading")}</span>
            {job.detail && <span className="block break-words text-slate-500">{job.detail}</span>}
          </p>
        </>
      )}
      {(job.stage === "uploading" || job.stage === "processing") && job.kind !== "raster" && (
        <>
          <ProgressBar value={job.stage === "processing" ? 100 : job.progress} label={job.name} tone={job.stage === "processing" ? "sky" : "emerald"} />
          <p className="text-xs text-slate-600">
            {job.stage === "processing" ? t("processing") : job.kind === "import" ? t("importing") : t("uploading")}
          </p>
        </>
      )}
      {job.message && !active && <p className={cx("text-xs break-words", job.stage === "error" ? "text-rose-800" : "text-slate-700")}>{job.message}</p>}
      {job.stage === "error" && job.retryable && onRetry && (
        <button type="button" className={cx(btn.small, "min-h-11")} onClick={onRetry}>
          <RotateCcw size={14} /> {t("rasterRetry")}
        </button>
      )}
      {extra}
      {job.warnings && job.warnings.length > 0 && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-2 text-xs text-amber-900">
          <div className="font-semibold mb-1">{t("warnings")}</div>
          <ul className="list-disc pl-4 space-y-0.5">
            {job.warnings.map((w, i) => (
              <li key={i} className="break-words">{w}</li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

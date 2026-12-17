import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import * as api from "./api";
import type { InterpSet } from "./types";
import { canExportAi } from "./logic/policy";
import { useIT } from "./strings";
import { useInterp } from "./context";
import { btn, Dialog, downloadBlob, Notice } from "./ui";

/** Export a set as CSV or GeoJSON; the AI columns only when the set's policy allows AI. */
export default function ExportDialog({ set, onClose }: { set: InterpSet; onClose: () => void }) {
  const { t } = useIT();
  const { errText, toast } = useInterp();
  const [includeAi, setIncludeAi] = useState(false);
  const [busy, setBusy] = useState<"csv" | "geojson" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const aiAllowed = canExportAi(set.ai_policy);

  const run = async (format: "csv" | "geojson") => {
    setBusy(format);
    setErr(null);
    try {
      const { blob, filename } = await api.exportSet(set.id, format, aiAllowed && includeAi);
      downloadBlob(blob, filename);
      toast(t("exportDone", { f: filename }));
      onClose();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog title={`${t("export")} · ${set.name}`} onClose={onClose} testId="export-dialog">
      <div className="space-y-4">
        <p className="text-[14px] text-[var(--ip-muted)]">{t("exportHumanNote")}</p>
        <label className={`flex items-start gap-3 rounded-xl border border-[var(--ip-line-strong)] px-3 py-2.5 ${aiAllowed ? "cursor-pointer" : "opacity-60"}`}>
          <input
            type="checkbox"
            className="mt-1 w-5 h-5 accent-[var(--ip-ai)]"
            checked={aiAllowed && includeAi}
            disabled={!aiAllowed}
            onChange={(e) => setIncludeAi(e.target.checked)}
            data-testid="export-include-ai"
          />
          <span>
            <span className="block text-[15px] font-semibold">{t("includeAi")}</span>
            <span className="block text-[13px] text-[var(--ip-muted)]">{aiAllowed ? t("includeAiNote") : t("includeAiOff")}</span>
          </span>
        </label>
        {err && <Notice tone="error">{err}</Notice>}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={btn.primary} onClick={() => run("csv")} disabled={busy !== null} data-testid="export-csv">
            {busy === "csv" ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Download size={16} aria-hidden />} {t("exportCsv")}
          </button>
          <button type="button" className={btn.secondary} onClick={() => run("geojson")} disabled={busy !== null} data-testid="export-geojson">
            {busy === "geojson" ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Download size={16} aria-hidden />} {t("exportGeojson")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

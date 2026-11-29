import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../contexts/AuthContext";
import { useField } from "../../contexts/FieldContext";
import { useLanguage } from "../../contexts/LanguageContext";
import type { Coordinate, MeasuredBoundary } from "./captureTypes";
import { captureText } from "./captureStrings";
import SurveyBoundaryCapture, { type BoundaryMode } from "./SurveyBoundaryCapture";
import { captureButton, primaryCaptureButton } from "./SurveyGpsMeter";
import { useSurveyGps } from "./useSurveyGps";
import { clearWalkDraft } from "./walkDraftStorage";

export default function SurveyNewField({ center, onCancel }: { center: Coordinate; onCancel: () => void }) {
  const { user } = useAuth();
  const { createField } = useField();
  const { language, t } = useLanguage();
  const navigate = useNavigate();
  const text = captureText(language);
  const draftKey = `${user?.id}:new-field`;
  const [mode, setMode] = useState<BoundaryMode>(null);
  const [boundary, setBoundary] = useState<MeasuredBoundary | null>(null);
  const [name, setName] = useState("");
  const [crop, setCrop] = useState("");
  const [createFailed, setCreateFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const createdField = useRef<string | null>(null);
  const busy = useRef(false);
  const gps = useSurveyGps(mode === "walk");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!boundary || !name.trim() || !crop.trim() || busy.current) return;
    busy.current = true;
    setSaving(true);
    setCreateFailed(false);
    try {
      if (!createdField.current) {
        const field = await createField({
          name: name.trim(), crop_type: crop.trim(), variety: crop.trim(), geometry: boundary.geometry,
        });
        createdField.current = field.id;
      }
      const draftCleanupFailed = await clearWalkDraft(draftKey).then(() => false, () => true);
      navigate(`/Grovi-cropmonitoring/survey/${createdField.current}`, {
        state: { from: "/Grovi-cropmonitoring/survey", measuredBoundary: boundary, draftCleanupFailed },
      });
    } catch {
      setCreateFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-2xl space-y-3 px-4 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold">{text("newField")}</h2>
        <button type="button" className={captureButton} disabled={saving} onClick={onCancel}>{text("cancel")}</button>
      </div>
      <SurveyBoundaryCapture gps={gps} draftKey={draftKey} center={center}
        mode={mode} onMode={(next) => { if (next === "walk" && mode !== "walk") gps.retry(); setMode(next); }}
        boundary={boundary} onBoundary={setBoundary} text={text} t={t} disabled={saving || Boolean(createdField.current)} />
      {boundary && (
        <form className="grid gap-3 rounded-xl border border-slate-200 bg-white p-3" onSubmit={submit}>
          <label className="space-y-1 text-xs font-semibold">
            <span>{text("fieldName")}</span>
            <input className="block w-full rounded-lg border border-slate-300 p-2" value={name}
              onChange={(event) => setName(event.target.value)} maxLength={255} required disabled={saving} />
          </label>
          <label className="space-y-1 text-xs font-semibold">
            <span>{text("crop")}</span>
            <input className="block w-full rounded-lg border border-slate-300 p-2" value={crop}
              onChange={(event) => setCrop(event.target.value)} maxLength={100} required disabled={saving} />
          </label>
          {createFailed && <p role="alert" className="text-xs text-rose-900">{text("fieldError")}</p>}
          <button type="submit" className={primaryCaptureButton} disabled={saving || !name.trim() || !crop.trim()}>
            {saving ? t("loading.message") : text("createField")}
          </button>
        </form>
      )}
    </main>
  );
}

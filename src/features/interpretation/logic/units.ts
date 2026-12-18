// Land area in the Thai convention. 1 ไร่ = 4 งาน = 400 ตารางวา = 1,600 m², so 1 hectare = 6.25 ไร่ and
// 1 km² = 625 ไร่. Statistics use plain ไร่ with one decimal (ไร่-งาน-ตารางวา is for land deeds, not summaries).

export const RAI_PER_HA = 6.25;
export const RAI_PER_KM2 = 625;

export const haToRai = (ha: number) => ha * RAI_PER_HA;
export const km2ToHa = (km2: number) => km2 * 100;

const one = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Main and secondary text for an area: Thai shows ไร่ first, hectares second; English shows hectares, then rai. */
export function areaParts(ha: number, lang: "TH" | "EN"): { main: string; sub: string } {
  const rai = haToRai(ha);
  return lang === "TH"
    ? { main: `${one(rai)} ไร่`, sub: `${one(ha)} เฮกตาร์` }
    : { main: `${one(ha)} ha`, sub: `${one(rai)} rai` };
}

/** One line: "12.5 ไร่ (2.0 เฮกตาร์)" / "2.0 ha (12.5 rai)". */
export const areaText = (ha: number, lang: "TH" | "EN") => {
  const p = areaParts(ha, lang);
  return `${p.main} (${p.sub})`;
};

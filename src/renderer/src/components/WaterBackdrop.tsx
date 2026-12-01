/** Hladina: voda `--water-surface` se světlem shora a tečkovým rastrem (úvodní obrazovka). */
export function WaterBackdrop() {
  return (
    <div className="water water--surface" aria-hidden="true">
      <div className="water__dots" />
      <div className="water__light" />
    </div>
  );
}

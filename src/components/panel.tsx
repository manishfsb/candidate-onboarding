/** Shared frame for each phase's section on the candidate profile. */
export function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-stone-200 py-6">
      <h2 className="font-semibold">{title}</h2>
      <div className="mt-2 space-y-2 text-sm">{children}</div>
    </section>
  );
}

export function MockLabel() {
  return <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">Mocked</span>;
}

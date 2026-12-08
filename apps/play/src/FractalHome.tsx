export default function FractalHome() {
  return <main className="min-h-dvh bg-slate-950 px-6 py-16 text-slate-100 sm:px-10 sm:py-24">
    <div className="mx-auto max-w-5xl">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-cyan-300">Explore recursive geometry</p>
      <h1 className="mt-5 text-4xl font-semibold tracking-tight sm:text-6xl">Fractal Twist Puzzle</h1>
      <p className="mt-5 max-w-2xl text-base leading-7 text-slate-300">Explore fractal structures in three dimensions, from the Menger sponge to the Vicsek fractal.</p>
      <div className="mt-12 grid gap-5 md:grid-cols-2">
        <a href="/menger" className="group rounded-3xl border border-slate-700 bg-slate-900 p-7 transition hover:border-cyan-400 sm:p-9">
          <span className="text-sm font-medium text-cyan-300">01 · Play</span>
          <h2 className="mt-4 text-2xl font-semibold">Menger Twist Cube</h2>
          <p className="mt-3 leading-7 text-slate-300">Twist, scramble and explore a puzzle built from the Menger sponge.</p>
          <span className="mt-8 block text-sm font-medium text-cyan-300">Open puzzle →</span>
        </a>
        <a href="/vicsek" className="group rounded-3xl border border-slate-700 bg-slate-900 p-7 transition hover:border-cyan-400 sm:p-9">
          <span className="text-sm font-medium text-cyan-300">02 · Explore</span>
          <h2 className="mt-4 text-2xl font-semibold">Vicsek Twist Fractal</h2>
          <p className="mt-3 leading-7 text-slate-300">Discover a branching 3D fractal and explore its recursive levels.</p>
          <span className="mt-8 block text-sm font-medium text-cyan-300">Explore fractal →</span>
        </a>
      </div>
    </div>
  </main>;
}

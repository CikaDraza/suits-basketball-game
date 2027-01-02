// Start npm run dev, then node scripts/benchmark-animations.mjs.
// Use the same machine, browser and mode on both revisions.
import { chromium } from 'playwright';
const gpu = process.env.PLAYWRIGHT_NATIVE_GPU === '1';
const args = gpu
  ? ['--enable-gpu', '--use-gl=angle', '--use-angle=gl']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  args: [...args, '--enable-precise-memory-info'],
});
try {
  const page = await browser.newPage({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });
  page.on('pageerror', console.error);
  await page.goto(process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:5173/game/');
  await page.waitForFunction(
    () => window.__TEST__?.ready && window.__TEST__.getEntities().length >= 3,
  );
  await page.evaluate(async () => {
    const seam = window.__TEST__;
    seam.setDebugFlag('testMode', true);
    await seam.reset(42, 'live');
  });
  const client = await page.context().newCDPSession(page);
  for (let run = 0; run < 3; run++) {
    await page.evaluate(async () => {
      const seam = window.__TEST__;
      await seam.reset(42, 'live');
      seam.setInput({ moveX: 0.3, moveZ: 0 });
    });
    await page.waitForTimeout(1300);
    await client.send('HeapProfiler.collectGarbage');
    const sample = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const start = performance.now();
          let frames = 0;
          function tick() {
            frames++;
            const elapsed = performance.now() - start;
            if (elapsed < 4000) requestAnimationFrame(tick);
            else
              resolve({
                fps: (frames * 1000) / elapsed,
                heap: performance.memory.usedJSHeapSize,
                info: window.__TEST__.getPerformance(),
              });
          }
          requestAnimationFrame(tick);
        }),
    );
    console.log(JSON.stringify(sample));
  }
  const paths = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((e) => e.name.endsWith('.glb'))
      .map((e) => e.name.split('/').at(-1)),
  );
  console.log({ gpu, paths });
} finally {
  await browser.close();
}

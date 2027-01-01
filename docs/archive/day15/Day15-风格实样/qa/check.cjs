// Run with Node.js. Set CHROME_PATH to override the installed Chromium browser.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

// This function is serialized into the local test harness. Chromium imposes a
// minimum desktop window width, so use fixed-size frames for exact CSS widths.
async function checkPreview(html) {
  const report = { ok: true, viewports: [], failures: [] };
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const publish = () => {
    const target = document.getElementById('report');
    target.textContent = encodeURIComponent(JSON.stringify(report));
  };
  for (const [width, height] of [[1366, 900], [390, 844]]) {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'display:block;border:none;width:' + width + 'px;height:' + height + 'px';
    const result = { width, height, styles: [] };
    report.viewports.push(result);
    const verify = (condition, message) => {
      if (condition) return;
      report.ok = false;
      report.failures.push(width + 'px: ' + message);
    };
    try {
      const ready = new Promise(resolve => { frame.onload = resolve; });
      frame.srcdoc = html;
      document.body.appendChild(frame);
      await ready;
      const doc = frame.contentDocument;
      await doc.fonts.ready;
      await delay(500);
      const root = doc.documentElement;
      result.innerWidth = frame.contentWindow.innerWidth;
      verify(result.innerWidth === width, 'unexpected viewport width');
      const extent = () => Math.max(root.scrollWidth, doc.body.scrollWidth) - root.clientWidth;
      const controls = () => Array.from(doc.querySelectorAll('button[data-style]'));
      verify(controls().length === 6, 'expected six style buttons');
      for (const style of 'ABCDEF') {
        const button = controls().find(item => item.dataset.style === style);
        verify(button && !button.disabled, 'missing or disabled style ' + style);
        if (!button) continue;
        button.click();
        const loaded = () => {
          const img = doc.querySelector('img#scene');
          return img && img.complete && img.naturalWidth > 0 &&
            (img.currentSrc || img.src).includes('assets/' + style + '.png');
        };
        // Leave time for an optional scene transition and a late source swap.
        await delay(500);
        for (let attempt = 0; attempt < 30 && !loaded(); attempt++) await delay(50);
        const img = doc.querySelector('img#scene');
        verify(loaded(), style + ' failed to select or load the expected image');
        if (!img) continue;
        const rect = img.getBoundingClientRect();
        const overflow = extent();
        result.styles.push({
          style, source: img.getAttribute('src'), natural: [img.naturalWidth, img.naturalHeight],
          displayed: [Math.round(rect.width), Math.round(rect.height)], overflow
        });
        verify(img.naturalHeight > 0, style + ' has zero intrinsic height');
        verify(overflow <= 1, style + ' horizontal overflow ' + overflow + 'px');
      }
      const get = name => doc.getElementById(name);
      for (const name of ['0','1','2']) {
        doc.querySelector('[data-mode="'+name+'"]').click();
        const text = get('state').textContent;
        get('bubble').click();
        verify(!get('bubbleText').hidden && !!get('bubbleText').textContent, 'no bubble '+name);
        get('bubbleText').click();
        verify(get('bubbleText').hidden, 'bubble remained '+name);
        get('post').click();
        verify(get('state').textContent !== text,'unchanged state '+name);
        verify(name==='0'?get('state').textContent.includes('回音'):get('receipt').hidden===(name==='2'), 'wrong receipt '+name);
        verify(extent() <= 1,'overflow with receipt '+name);
        get('post').click();
        verify(get('state').textContent===text,'cannot restore state '+name);
        get('theme').click();
        verify(root.classList.contains('dark'), 'dark mode missing');
        get('theme').click();
        verify(!root.classList.contains('dark'), 'light mode missing');
      }
      const toggle = doc.getElementById('toggle');
      verify(toggle && !toggle.disabled, 'missing or disabled toggle');
      if (toggle) {
        // Include ancestors in case only the scene's wrapper collapses.
        const snapshot = () => {
          // Headless virtual timers advance independently from the compositor.
          // Read layout and finish CSS transitions before measuring each end state.
          get('water').getBoundingClientRect();
          get('water').getAnimations().forEach(animation => animation.finish());
          const state = { expanded: toggle.getAttribute('aria-expanded'), heights: [] };
          for (let node = doc.getElementById('scene'); node && node !== doc.body; node = node.parentElement) {
            const css = frame.contentWindow.getComputedStyle(node);
            state.heights.push(css.visibility === 'hidden' || Number(css.opacity) === 0 ?
              0 : Math.round(node.getBoundingClientRect().height));
          }
          return state;
        };
        const before = snapshot();
        toggle.click();
        await delay(900);
        const changed = snapshot();
        verify(extent() <= 1, 'overflow after toggling');
        toggle.click();
        await delay(900);
        const restored = snapshot();
        verify(extent() <= 1, 'overflow after restoring');
        result.toggle = { before, changed, restored };
        const different = (a, b) => a.expanded !== b.expanded ||
          a.heights.length !== b.heights.length ||
          a.heights.some((h, index) => Math.abs(h - b.heights[index]) > 3);
        verify(different(before, changed), 'toggle did not change scene state');
        verify(changed.heights[2]===0 && before.heights[2]>0 && restored.heights[2]>0,'wrong scene height');
        verify(!different(before, restored), 'toggle did not restore scene state');
      }
    } catch (error) {
      verify(false, String(error));
    } finally {
      frame.remove();
      publish();
    }
  }
  report.finished = true;
  publish();
}

function main() {
  const chrome = [
    process.env.CHROME_PATH,
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
  ].find(file => file && fs.existsSync(file));
  if (!chrome) throw Error('Set CHROME_PATH to an installed Chromium executable.');
  const qa = fs.realpathSync(__dirname);
  const folder = path.dirname(qa);
  const html = fs.readFileSync(path.join(folder, 'index.html'), 'utf8');
  const escaped = JSON.stringify(html).replaceAll('<', '\\u003c');
  const test = '<!doctype html><meta charset="utf-8"><body><pre id="report"></pre><script>(' +
    checkPreview.toString() + ')(' + escaped + ');</script></body>';
  const profile = fs.mkdtempSync(path.join(qa, 'preview-profile-'));
  const harness = path.join(folder, '.' + path.basename(profile) + '.html');
  let created = false;
  try {
    fs.writeFileSync(harness, test, { flag: 'wx' });
    created = true;
    const result = spawnSync(chrome, [
      '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', '--disable-extensions', '--disable-sync',
      '--disable-component-update', '--host-resolver-rules=MAP * ~NOTFOUND',
      '--window-size=1440,1000', '--user-data-dir=' + profile,
      '--virtual-time-budget=30000', '--dump-dom', pathToFileURL(harness).href,
    ], { encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
    if (result.error) throw result.error;
    const encoded = result.stdout.match(/<pre id="report">([^<]+)<\/pre>/)?.[1];
    if (!encoded) throw Error('No browser report. ' + result.stderr.slice(-600));
    const report = JSON.parse(decodeURIComponent(encoded));
    if (!report.finished || result.status !== 0) {
      report.ok = false;
      report.failures.push('Chromium did not complete both viewports.');
    }
    return report;
  } finally {
    if (created) fs.unlinkSync(harness);
    const actual = fs.realpathSync(profile);
    if (path.dirname(actual) === qa && actual === profile &&
        path.basename(actual).startsWith('preview-profile-')) {
      fs.rmSync(actual, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
    }
  }
}

try {
  const report = main();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: String(error) }));
  process.exitCode = 1;
}

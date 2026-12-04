import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

/** Print locally with a configured browser runtime and an owned temporary profile. */
export async function renderReportPdf(html: string): Promise<Buffer> {
  const moduleName = process.env.ZXBENCH_PDF_BROWSER_MODULE || 'playwright-core';
  const renderer = await import(path.isAbsolute(moduleName) ? pathToFileURL(moduleName).href : moduleName);
  const root = path.resolve(process.env.ZXBENCH_PDF_TMP_ROOT || fileURLToPath(new URL('../../../logs/report-pdf/',import.meta.url)));
  await fs.mkdir(root, {recursive: true});
  const dir = await fs.mkdtemp(path.join(root, 'report-'));
  let context: any;
  try {
    context = await renderer.chromium.launchPersistentContext(path.join(dir, 'browser-profile'), {
      headless: true, offline: true, javaScriptEnabled: false, serviceWorkers: 'block',
      timeout: 30000, env: {...process.env, TEMP: dir, TMP: dir},
      args: ['--disable-gpu', '--disable-background-networking', '--disable-component-update',
        '--no-first-run', '--disable-sync'],
    });
    const page = await context.newPage();
    const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">`;
    const printStyle = '<style>@page{size:A4;margin:12mm} @media print{pre,code{white-space:pre-wrap;overflow-wrap:anywhere}table{width:100%;table-layout:fixed}th,td{overflow-wrap:anywhere}tr{break-inside:avoid}h1,h2,h3{break-after:avoid}}</style>';
    const content = html.replace('<head>', '<head>' + policy + printStyle)
      .replace(/<p style="margin-top:4px;font-size:0\.8em;">使用 Ctrl\+P[^<]*<\/p>/, '');
    await page.setContent(content, {waitUntil: 'load', timeout: 30000});
    const bytes = Buffer.from(await page.pdf({format: 'A4', printBackground: true, preferCSSPageSize: true}));
    if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw Error('PDF_RENDER_INVALID_OUTPUT');
    return bytes;
  } finally {
    if (context) await context.close();
    if (path.dirname(dir) !== root) throw Error('PDF_TEMP_PATH_INVALID');
    await fs.rm(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
  }
}

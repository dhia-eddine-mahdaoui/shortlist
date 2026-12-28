// Runs the Rust tests. On Windows a Tauri test program needs the manifest that a normal build
// carries (it asks for common controls v6), so one is put next to it before it starts.
// Usage: npm test [-- <test name>]
import { spawnSync } from 'node:child_process';
import { utimesSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../src-tauri', import.meta.url));
const build = spawnSync('cargo', ['test', '--lib', '--no-run', '--message-format=json'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 });
if (build.status !== 0) {
  for (const l of build.stdout.split('\n').filter(Boolean)) {
    const m = JSON.parse(l);
    if (m.message && m.message.rendered) process.stderr.write(m.message.rendered);
  }
  process.exit(build.status ?? 1);
}
const exe = build.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.executable && m.profile?.test).pop().executable;
if (process.platform === 'win32') {
  writeFileSync(exe + '.manifest', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0"><dependency><dependentAssembly>
<assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/>
</dependentAssembly></dependency></assembly>`);
  // Windows remembers that a program had no manifest until the program's date changes.
  utimesSync(exe, new Date(), new Date());
}
process.exit(spawnSync(exe, process.argv.slice(2), { stdio: 'inherit' }).status ?? 1);

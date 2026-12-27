import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = resolve(__dirname, '../../.github/workflows');

interface WorkflowStep {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  env?: Record<string, string>;
}

interface WorkflowJob {
  uses?: string;
  if?: string;
  needs?: string | string[];
  with?: Record<string, unknown>;
  secrets?: string | Record<string, string>;
  permissions?: Record<string, string>;
  env?: Record<string, string>;
  steps?: WorkflowStep[];
}

interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  concurrency?: { group: string; 'cancel-in-progress'?: boolean };
  jobs: Record<string, WorkflowJob>;
}

function loadWorkflow(fileName: string): Workflow {
  const raw = readFileSync(resolve(WORKFLOWS_DIR, fileName), 'utf-8');
  return parse(raw) as Workflow;
}

function loadWorkflowRaw(fileName: string): string {
  return readFileSync(resolve(WORKFLOWS_DIR, fileName), 'utf-8');
}

describe('.github/workflows/build.yml - build & publish orchestration', () => {
  const workflow = loadWorkflow('build.yml');

  it('is only triggered manually (workflow_dispatch)', () => {
    assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch']);
  });

  it('grants write access to contents at the workflow level', () => {
    assert.deepEqual(workflow.permissions, { contents: 'write' });
  });

  it('has a single job delegating to the reusable CI workflow', () => {
    const jobs = Object.values(workflow.jobs);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].uses, './.github/workflows/test.yml');
    assert.deepEqual(jobs[0].with, { publish: true });
    assert.deepEqual(jobs[0].permissions, { contents: 'write' });
  });

  // Reusable workflows do not receive the caller's secrets automatically. Without this the
  // release signing key never reaches test.yml and the APK cannot be signed.
  it('passes the repository secrets (signing key) to the reusable workflow', () => {
    const [job] = Object.values(workflow.jobs);
    assert.equal(job.secrets, 'inherit');
  });

  it('does not duplicate Gradle or artifact download steps', () => {
    const raw = loadWorkflowRaw('build.yml');
    assert.doesNotMatch(raw, /download-artifact/);
    assert.doesNotMatch(raw, /gradlew/);
  });

  it('serializes publish runs via concurrency without cancelling in-progress releases', () => {
    assert.ok(workflow.concurrency?.group, 'build.yml must define a concurrency group');
    assert.equal(workflow.concurrency?.['cancel-in-progress'], false);
  });
});

describe('.github/workflows/test.yml - CI, secret scan, and Android APK build', () => {
  const workflow = loadWorkflow('test.yml');
  const validateJob = workflow.jobs['validate-and-test'];
  const buildApkJob = workflow.jobs['build-apk'];
  const publishJob = workflow.jobs['publish-release'];

  it('triggers on push/pull_request for main and dev, plus workflow_dispatch and workflow_call', () => {
    const on = workflow.on as {
      push: { branches: string[] };
      pull_request: { branches: string[] };
      workflow_call: { inputs: { publish: { type: string; default: boolean } } };
    };
    assert.deepEqual(on.push.branches, ['main', 'dev']);
    assert.deepEqual(on.pull_request.branches, ['main', 'dev']);
    assert.equal(on.workflow_call.inputs.publish.type, 'boolean');
    assert.equal(on.workflow_call.inputs.publish.default, false);
  });

  it('runs gitleaks with full git history before typecheck, lint, tests, and build', () => {
    const steps = validateJob.steps ?? [];
    const checkout = steps.find((s) => s.uses?.startsWith('actions/checkout'));
    assert.ok(checkout);

    const names = steps.map((s) => s.name ?? '');
    const gitleaksIdx = names.indexOf('Scan for leaked secrets (gitleaks)');
    const typecheckIdx = names.indexOf('Check Types');
    const lintIdx = names.indexOf('Run Linter');
    const testIdx = names.indexOf('Run Unit Tests');
    const buildIdx = names.indexOf('Build Web Bundle');

    assert.ok(gitleaksIdx > -1);
    assert.ok(typecheckIdx > gitleaksIdx);
    assert.ok(lintIdx > typecheckIdx);
    assert.ok(testIdx > lintIdx);
    assert.ok(buildIdx > testIdx);
  });

  it('builds the Android APK only after validate-and-test passes', () => {
    assert.equal(buildApkJob.needs, 'validate-and-test');
    const stepNames = (buildApkJob.steps ?? []).map((s) => s.name ?? '');
    assert.ok(stepNames.includes('Build Release APK'));
    assert.ok(stepNames.includes('Upload APK artifact'));
  });

  it('publishes the APK release only when requested, after the APK build', () => {
    assert.ok(publishJob);
    assert.equal(publishJob.needs, 'build-apk');
    assert.match(publishJob.if ?? '', /inputs\.publish/);

    const stepNames = (publishJob.steps ?? []).map((s) => s.name ?? '');
    assert.ok(stepNames.includes('Download APK artifact'));
    assert.ok(stepNames.includes('Publish APK Release'));
  });

  // Regression: `gh release create` failed with a read-only GITHUB_TOKEN. The top-level
  // `contents: read` also applies inside a reusable workflow (a called workflow can only
  // restrict the caller's token, never elevate it), so the job that publishes the release
  // must ask for `contents: write` itself. No other job should have write access.
  it('grants contents: write only to the publish job', () => {
    assert.deepEqual(workflow.permissions, { contents: 'read' });
    assert.deepEqual(publishJob.permissions, { contents: 'write' });
    assert.equal(validateJob.permissions, undefined);
    assert.equal(buildApkJob.permissions, undefined);
  });

  // Regression: installing a new APK over the old one failed with "package already exists"
  // because the CI published the DEBUG build, which is signed with a debug keystore that is
  // regenerated on every fresh GitHub runner (so every APK had a different signature).
  describe('release APK signing', () => {
    const raw = loadWorkflowRaw('test.yml');
    const buildSteps = buildApkJob.steps ?? [];
    const SIGNING_SECRETS = [
      'ANDROID_KEYSTORE_BASE64',
      'ANDROID_KEYSTORE_PASSWORD',
      'ANDROID_KEY_ALIAS',
      'ANDROID_KEY_PASSWORD',
    ];

    it('builds the release variant and never the debug one', () => {
      assert.match(raw, /gradlew assembleRelease/);
      assert.doesNotMatch(raw, /assembleDebug/);
      assert.doesNotMatch(raw, /outputs\/apk\/debug/);
    });

    it('publishes the release APK (Anisync.apk), not the debug one', () => {
      const publish = (publishJob.steps ?? []).find((s) => s.name === 'Publish APK Release');
      assert.ok(publish?.run);
      assert.match(publish.run, /gh release (upload|create) .*Anisync\.apk/);
      assert.doesNotMatch(publish.run, /gh release (upload|create)[^\n]*TopAnimes-debug\.apk/);
    });

    it('removes the legacy debug APK from the existing release', () => {
      const publish = (publishJob.steps ?? []).find((s) => s.name === 'Publish APK Release');
      assert.match(publish?.run ?? '', /gh release delete-asset .*TopAnimes-debug\.apk/);
    });

    it('creates a new CalVer release per build computed once and propagated across jobs without minute-based versionCode collisions', () => {
      const validateSteps = validateJob.steps ?? [];
      const resolveStep = validateSteps.find((s) => s.name === 'Resolve release version (CalVer)');
      assert.ok(resolveStep?.run, 'validate-and-test must run Resolve release version (CalVer)');
      assert.match(resolveStep.run, /node scripts\/resolve-calver\.mjs --github-output/);

      const prepare = buildSteps.find((s) => s.name === 'Prepare release signing key');
      assert.ok(prepare?.run);
      assert.doesNotMatch(
        prepare.run,
        /\$\(\s*date \+%s\s*\)\s*\/\s*60/,
        'APP_VERSION_CODE must not use Unix minutes (collides on emergency releases seconds apart)'
      );
      assert.match(prepare.run, /APP_VERSION_CODE=\$\{\{\s*needs\.validate-and-test\.outputs\.version_code\s*\}\}/);
      assert.match(prepare.run, /APP_VERSION_NAME=\$\{\{\s*needs\.validate-and-test\.outputs\.release_version\s*\}\}/);

      const syncStep = buildSteps.find((s) => s.name === 'Build web bundle and sync Capacitor Android');
      assert.equal(
        syncStep?.env?.APP_VERSION_NAME,
        '${{ needs.validate-and-test.outputs.release_version }}'
      );

      const publish = (publishJob.steps ?? []).find((s) => s.name === 'Publish APK Release');
      const script = publish?.run ?? '';
      assert.match(script, /needs\.build-apk\.outputs\.release_tag/);
      assert.doesNotMatch(script, /v1\.0\.\$\{\{\s*github\.run_number\s*\}\}/);
      assert.match(script, /TAG="\$\{BASE_TAG\}\.\$\(date -u \+%Y%m%d%H%M%S\)"/);
      assert.match(script, /gh release create "\$TAG" Anisync\.apk/);
      assert.doesNotMatch(script, /gh release upload\b[^\n]*--clobber/);
    });

    it('requires all four signing secrets before building', () => {
      const prepare = buildSteps.find((s) => s.name === 'Prepare release signing key');
      assert.ok(prepare, 'missing "Prepare release signing key" step');
      for (const name of SIGNING_SECRETS) {
        assert.equal(prepare.env?.[name], `\${{ secrets.${name} }}`);
      }
      const names = buildSteps.map((s) => s.name ?? '');
      assert.ok(names.indexOf('Prepare release signing key') < names.indexOf('Build Release APK'));
    });

    it('passes the key passwords to Gradle through secrets, never as literals', () => {
      const build = buildSteps.find((s) => s.name === 'Build Release APK');
      assert.ok(build);
      assert.equal(build.env?.ANDROID_KEYSTORE_PASSWORD, '${{ secrets.ANDROID_KEYSTORE_PASSWORD }}');
      assert.equal(build.env?.ANDROID_KEY_ALIAS, '${{ secrets.ANDROID_KEY_ALIAS }}');
      assert.equal(build.env?.ANDROID_KEY_PASSWORD, '${{ secrets.ANDROID_KEY_PASSWORD }}');
    });

    it('keeps the signing secrets away from npm install and from job-wide env', () => {
      assert.equal(buildApkJob.env, undefined);
      const install = buildSteps.find((s) => s.name === 'Install npm dependencies');
      assert.ok(install);
      assert.equal(install.env, undefined);
    });

    it('verifies the APK is signed and not debuggable before uploading it', () => {
      const names = buildSteps.map((s) => s.name ?? '');
      const verifyIdx = names.indexOf('Verify release APK (signed, not debuggable)');
      assert.ok(verifyIdx > names.indexOf('Build Release APK'));
      assert.ok(verifyIdx < names.indexOf('Upload APK artifact'));
      assert.match(buildSteps[verifyIdx].run ?? '', /apksigner/);
      assert.match(buildSteps[verifyIdx].run ?? '', /application-debuggable/);
    });

    it('uses Node 24 compatible GitHub Actions without deprecated v4 action tags', () => {
      assert.doesNotMatch(raw, /actions\/checkout@v4\b/);
      assert.doesNotMatch(raw, /actions\/setup-node@v4\b/);
      assert.doesNotMatch(raw, /actions\/setup-java@v4\b/);
      assert.doesNotMatch(raw, /gradle\/actions\/setup-gradle@v4\b/);
      assert.doesNotMatch(raw, /actions\/upload-artifact@v4\b/);
      assert.doesNotMatch(raw, /actions\/download-artifact@v4\b/);
    });

    it('generates an automatic git changelog for every published GitHub Release and updates CHANGELOG.md', () => {
      const publishSteps = publishJob.steps ?? [];
      const checkoutStep = publishSteps.find((s) => s.uses?.startsWith('actions/checkout'));
      assert.ok(checkoutStep, 'publish-release must checkout git history to generate changelog');
      const publish = publishSteps.find((s) => s.name === 'Publish APK Release');
      assert.ok(publish?.run);
      assert.match(publish.run, /git log --no-merges/);
      assert.match(publish.run, /## Changelog/);
      assert.match(publish.run, /--notes-file "\$NOTES_FILE"/);
      assert.match(publish.run, />\s*CHANGELOG\.md/);
      assert.match(publish.run, /commit_affects_app/);
      assert.match(publish.run, /ci:\*\|ci\\\(/);
      assert.match(publish.run, /\.github\/\*\|/);
    });

    it('runs live server health checks manually only (never automatically on push/PR or schedule)', () => {
      assert.equal(workflow.jobs['server-health'], undefined);
      const serverHealthRaw = readFileSync(resolve(WORKFLOWS_DIR, 'server-health.yml'), 'utf8');
      assert.match(serverHealthRaw, /\bworkflow_dispatch:/);
      assert.doesNotMatch(serverHealthRaw, /\bschedule:/);
      assert.doesNotMatch(serverHealthRaw, /\bpush:/);
      assert.doesNotMatch(serverHealthRaw, /\bpull_request:/);
    });
  });
});

describe('.github/workflows/torrent-engine.yml - desktop sidecar build', () => {
  const raw = loadWorkflowRaw('torrent-engine.yml');
  const workflow = loadWorkflow('torrent-engine.yml');
  const buildJob = workflow.jobs['build-engine'];
  const macosJob = workflow.jobs['build-engine-macos'];

  it('runs only Linux and Windows automatically on push and keeps macOS manual-only', () => {
    const matrix = (buildJob as { strategy?: { matrix?: { include?: Array<{ os: string }> } } }).strategy?.matrix;
    const autoOses = (matrix?.include ?? []).map((entry) => entry.os);
    assert.deepEqual(autoOses, ['ubuntu-latest', 'windows-latest']);
    assert.ok(macosJob, 'macOS build must be defined as a separate manual-only job');
    assert.equal(macosJob.if, "github.event_name == 'workflow_dispatch'");
  });

  it('builds Windows sidecar with prebuilt MSYS2 UCRT64 packages and bundles runtime DLLs', () => {
    const steps = buildJob.steps ?? [];
    const msysStep = steps.find((s) => s.uses === 'msys2/setup-msys2@v2');
    assert.ok(msysStep, 'Windows build must use msys2/setup-msys2@v2 instead of from-source vcpkg');
    assert.doesNotMatch(raw, /vcpkg install libtorrent/);
    assert.match(raw, /mingw-w64-ucrt-x86_64-libtorrent-rasterbar/);
    assert.match(raw, /mingw-w64-ucrt-x86_64-boost/);
    assert.match(raw, /MSYS2_ROOT=\$\(cygpath -w \/\)/);
    assert.match(raw, /\.cache\/download-engines\/\*\.dll/);
  });

  it('keeps native/torrent-engine/src/main.cpp compatible with libtorrent 2.0 (Ubuntu) and 2.1+ (Windows/macOS)', () => {
    const cpp = readFileSync(resolve(__dirname, '../../native/torrent-engine/src/main.cpp'), 'utf8');
    assert.match(cpp, /#if LIBTORRENT_VERSION_NUM >= 20100/);
    assert.match(cpp, /ti\.orig_files\(\)/);
    assert.match(cpp, /ti\.files\(\)\.file_path\(/);
    assert.match(cpp, /ti\.files\(\)\.file_absolute_path\(/);

    const layoutLines = cpp
      .split(/\r?\n/)
      .filter((line) => /(?:\.|->)(?:layout|get_renamed_files)\s*\(/.test(line));
    // Only the three version-guarded compatibility helpers should touch libtorrent 2.1-only methods.
    assert.equal(layoutLines.length, 3);
  });
});

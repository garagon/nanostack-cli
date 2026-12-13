'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

const cli = join(__dirname, '..', 'bin', 'nanostack.js');

function write(file, content) {
  fs.mkdirSync(join(file, '..'), { recursive: true });
  fs.writeFileSync(file, content, { mode: 0o755 });
}

function skill(dir, name) {
  write(join(dir, 'SKILL.md'), ['---', 'name: ' + name, 'description: Test skill', '---'].join('\n'));
}

function fixture(t, hosts = ['claude']) {
  const home = fs.mkdtempSync(join(tmpdir(), 'nanostack doctor '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const claude = join(home, '.claude', 'skills');
  const shared = join(home, '.agents', 'skills');
  const root = join(claude, 'nanostack');
  const config = join(home, '.nanostack', 'setup.json');
  for (const dir of [join(root, '.git'), shared]) fs.mkdirSync(dir, { recursive: true });
  for (const file of ['SKILL.md', 'ZEN.md', 'bin/save-artifact.sh']) write(join(root, file), '');
  write(join(root, 'setup'), 'exit 17\n');
  write(config, JSON.stringify({ source: root, agents: hosts }));
  write(join(home, 'bin', 'git'), '#!/bin/sh\ncase "$3" in remote) echo https://github.com/garagon/nanostack.git ;; esac\n');
  const env = { HOME: home, PATH: join(home, 'bin') + ':/usr/bin:/bin' };
  function run(...args) {
    return spawnSync(process.execPath, [cli, ...args], { env, cwd: home, encoding: 'utf8' });
  }
  // Exercise both TTY decisions without needing a terminal in CI.
  function prompt(input, stdin = true, stdout = true) {
    const shim = `process.stdin.isTTY = ${stdin}; process.stdout.isTTY = ${stdout}; require(process.argv[1]);`;
    return spawnSync(process.execPath, ['-e', shim, cli], {
      env, cwd: home, encoding: 'utf8', input, timeout: 5000,
    });
  }
  return { home, root, config, claude, shared, run, prompt };
}

test('reads public names from the checkout, including future additions', t => {
  const { root, claude, shared, run } = fixture(t, ['claude', 'codex']);
  for (const name of ['nano-think', 'nano-review', 'nano-feature', 'nano-doctor', 'next-skill']) {
    const source = join(root, 'skills', name);
    skill(source, name);
    for (const dir of [claude, shared]) fs.symlinkSync(source, join(dir, name));
  }
  const result = run('doctor');
  assert.equal(result.status, 0, result.stdout);
  assert.match(result.stdout, /next-skill/);
  fs.unlinkSync(join(shared, 'nano-feature'));
  const missing = run('doctor');
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /Missing or mismatched: nano-feature/);
});

test('does not accept an unrelated or broken link under a matching name', t => {
  const { root, claude, home, run } = fixture(t);
  skill(join(root, 'skills', 'nano-think'), 'nano-think');
  fs.symlinkSync(join(home, 'other'), join(claude, 'nano-think'));
  assert.equal(run('doctor').status, 1);
  skill(join(home, 'other'), 'nano-think');
  assert.equal(run('doctor').status, 1);
});

test('checks saved aliases only for the matching installation', t => {
  const { root, claude, config, run } = fixture(t);
  const source = join(root, 'skills', 'nano-review');
  const alias = join(claude, 'team-review');
  skill(source, 'nano-review');
  skill(alias, 'team-review');
  write(config, JSON.stringify({ source: root, agents: ['claude'], renames: { 'nano-review': 'team-review' } }));
  assert.equal(run('doctor').status, 1);
  write(join(alias, '.nanostack-source'), source);
  assert.equal(run('doctor').status, 0);
  write(config, JSON.stringify({ source: root, agents: ['claude'], renames: { 'nano-review': '../other' } }));
  assert.equal(run('doctor').status, 1);
});

test('understands older Claude and Codex layouts without executing setup', t => {
  const { root, claude, home, run } = fixture(t, ['claude', 'codex']);
  write(join(root, 'setup'), 'SKILLS=(think nano feature)\ntouch should-not-run\n');
  const codex = join(home, '.codex', 'skills');
  fs.mkdirSync(codex, { recursive: true });
  for (const name of ['think', 'nano', 'feature']) {
    const source = join(root, name === 'nano' ? 'plan' : name);
    skill(source, name);
    fs.symlinkSync(source, join(claude, name));
    fs.symlinkSync(source, join(codex, 'nanostack-' + name));
  }
  const result = run('doctor');
  assert.equal(result.status, 0, result.stdout);
  assert.equal(fs.existsSync(join(home, 'should-not-run')), false);
  assert.equal(fs.existsSync(join(root, 'should-not-run')), false);
});

test('an empty catalog cannot produce a green report', t => {
  const { root, run } = fixture(t);
  fs.mkdirSync(join(root, 'skills'));
  assert.equal(run('doctor').status, 1);
});

test('accepts a quoted name in a closed header but never a name in instructions', t => {
  const { root, claude, run } = fixture(t);
  const source = join(root, 'skills', 'nano-review');
  fs.symlinkSync(source, join(claude, 'nano-review'));
  const file = join(source, 'SKILL.md');
  write(file, '---\r\ndescription: Example\r\nname: "nano-review"\r\n---\r\n');
  assert.equal(run('doctor').status, 0);
  write(file, '---\nname: nano-review\n');
  assert.equal(run('doctor').status, 1);
  write(file, '---\nname: other\n---\nname: nano-review\n');
  assert.equal(run('doctor').status, 1);
});

test('does not run setup on an unrelated checkout', t => {
  const { home, root, run } = fixture(t);
  write(join(root, 'setup'), 'touch should-not-run\n');
  write(join(home, 'bin', 'git'), '#!/bin/sh\necho https://github.com/garagon/nanostack-cli.git\n');
  const result = run('install');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /remote does not point/);
  assert.equal(fs.existsSync(join(root, 'should-not-run')), false);
});

test('lets setup handle Gemini once', t => {
  const { home, root, run } = fixture(t);
  write(join(home, 'bin', 'gemini'), '#!/bin/sh\necho duplicate >> "$HOME/calls"\n');
  write(join(root, 'setup'), 'echo "$@" >> "$HOME/calls"\n');
  const result = run('install');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(join(home, 'calls'), 'utf8'), '--host auto\n');
});

test('piped input or redirected output shows help and never installs', t => {
  const { run, prompt, root } = fixture(t);
  write(join(root, 'setup'), 'touch should-not-run\n');
  for (const result of [run(), run('--help'), prompt('yes\n', false, true), prompt('yes\n', true, false)]) {
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Usage:/);
    assert.doesNotMatch(result.stdout, /\[y\/N\]/);
  }
  assert.equal(fs.existsSync(join(root, 'should-not-run')), false);
});

test('a terminal needs explicit confirmation, with no changes on decline or EOF', t => {
  const { prompt, root } = fixture(t);
  const flag = join(root, 'installed');
  write(join(root, 'setup'), 'touch installed\n');
  for (const input of ['n\n', '\n', 'maybe\n', '']) {
    const result = prompt(input);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /\[y\/N\]/);
    assert.equal(fs.existsSync(flag), false);
  }
  const result = prompt('Yes\n');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(flag), true);
});

test('doctor follows a manually installed checkout but update never executes it', t => {
  const { home, root, config, shared, run } = fixture(t, ['codex']);
  const manual = join(home, 'tools', 'manual checkout');
  fs.mkdirSync(join(home, 'tools'));
  fs.renameSync(root, manual);
  write(join(manual, 'bin', 'upgrade.sh'), 'touch should-not-run\n');
  const source = join(manual, 'skills', 'nano-think');
  skill(source, 'nano-think');
  fs.symlinkSync(source, join(shared, 'nano-think'));
  write(config, JSON.stringify({ source: manual, agents: ['codex'] }));
  const diagnosis = run('doctor');
  assert.equal(diagnosis.status, 0, diagnosis.stdout);
  assert.match(diagnosis.stdout, /manual checkout/);
  assert.equal(run('update').status, 1);
  assert.equal(fs.existsSync(join(manual, 'should-not-run')), false);
  write(config, '{');
  assert.match(run('doctor').stderr, /Cannot read Nanostack setup information/);
});

test('legacy self-links are reported and left untouched', t => {
  const { run, root } = fixture(t);
  const file = join(root, 'SKILL.md');
  fs.unlinkSync(file);
  fs.symlinkSync(file, file);
  const result = run('doctor');
  assert.equal(result.status, 1);
  assert.match(result.stdout, /SKILL\.md links to itself/);
  assert.equal(fs.readlinkSync(file), file);
});

test('a fresh Codex-only install separates the checkout from the skills directory', t => {
  const { home, run } = fixture(t);
  fs.renameSync(join(home, '.claude'), join(home, 'unused'));
  write(join(home, 'bin', 'codex'), '#!/bin/sh\nexit 0\n');
  write(join(home, 'bin', 'git'), `#!/bin/sh
if [ "$1" = clone ]; then
  mkdir -p "$3/.git" "$3/bin"
  touch "$3/SKILL.md" "$3/ZEN.md" "$3/bin/save-artifact.sh"
  echo 'pwd > "$HOME/location"' > "$3/setup"
elif [ "$3" = remote ]; then
  echo https://github.com/garagon/nanostack.git
fi
`);
  const result = run('install');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.realpathSync(fs.readFileSync(join(home, 'location'), 'utf8').trim()),
    fs.realpathSync(join(home, '.nanostack', 'nanostack')));
  assert.equal(fs.existsSync(join(home, '.claude')), false);
});

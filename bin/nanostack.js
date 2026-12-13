#!/usr/bin/env node
'use strict';

// Install from the Nanostack repository. Doctor reads files without running setup.

const { execFileSync } = require('child_process');
const { existsSync, readdirSync, statSync, readFileSync, realpathSync } = require('fs');
const { isAbsolute, join, resolve } = require('path');
const os = require('os');

// ─── Constants ─────────────────────────────────────────────
const REPO_URL = 'https://github.com/garagon/nanostack.git';
const REPO_OWNER = 'garagon';
const REPO_NAME = 'nanostack';
const HOME = os.homedir();
const VERSION = require('../package.json').version;

// Files that must exist in a valid nanostack clone
const EXPECTED_FILES = ['SKILL.md', 'setup', 'ZEN.md', 'bin/save-artifact.sh'];

// ─── Agent registry ────────────────────────────────────────
// Each agent has a detection method and an install path.
// The CLI is agent-agnostic — it detects what's available.
const AGENT_DEFS = [
  {
    name: 'Claude Code',
    host: 'claude',
    detect: () => commandExists('claude') || existsSync(join(HOME, '.claude')),
    installPath: () => join(HOME, '.claude', 'skills', REPO_NAME),
  },
  {
    name: 'OpenAI Codex',
    host: 'codex',
    detect: () => commandExists('codex'),
    installPath: () => join(HOME, '.codex', 'skills', REPO_NAME),
  },
  {
    name: 'Cursor',
    host: 'cursor',
    detect: () => commandExists('cursor') || commandExists('cursor-agent') || existsSync(join(HOME, '.cursor')),
    installPath: () => join(HOME, '.claude', 'skills', REPO_NAME),
  },
  {
    name: 'OpenCode',
    host: 'opencode',
    detect: () => commandExists('opencode'),
    installPath: () => join(HOME, '.agents', 'skills', REPO_NAME),
  },
  {
    name: 'Gemini CLI',
    host: 'gemini',
    detect: () => commandExists('gemini'),
    installPath: () => join(HOME, '.claude', 'skills', REPO_NAME),
  },
];

// ─── Safe execution helpers ────────────────────────────────

function safeExec(cmd, args, opts = {}) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', timeout: 60000, ...opts });
  } catch {
    return null;
  }
}

function commandExists(name) {
  try {
    execFileSync('which', [name], { stdio: 'pipe', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

function isValidPath(p) {
  const resolved = resolve(p);
  if (!resolved.startsWith(HOME)) return false;
  if (p.includes('..')) return false;
  return true;
}

// ─── Agent detection ───────────────────────────────────────

function detectAgents() {
  return AGENT_DEFS
    .filter(a => a.detect())
    .map(a => ({
      name: a.name,
      host: a.host,
      installPath: a.installPath(),
    }));
}

// Find the nanostack installation across all agent paths
function findInstallation() {
  const agents = detectAgents();
  // Older installations left a small link directory where another host
  // would put the full checkout. Prefer the checkout, not that directory.
  const candidates = new Set([...agents.map(a => a.installPath), ...AGENT_DEFS.map(a => a.installPath())]);
  for (const path of candidates) {
    if (existsSync(join(path, '.git'))) return { path };
  }
  return null;
}

// ─── Repo integrity verification ───────────────────────────

function verifyRepo(path) {
  if (!existsSync(path)) return { valid: false, reason: 'path does not exist' };
  if (!existsSync(join(path, '.git'))) return { valid: false, reason: 'not a git repository' };

  for (const file of EXPECTED_FILES) {
    if (!existsSync(join(path, file))) {
      return { valid: false, reason: `missing expected file: ${file}` };
    }
  }

  const remote = safeExec('git', ['-C', path, 'remote', 'get-url', 'origin']);
  if (!remote || !/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)garagon\/nanostack(?:\.git)?\/?$/i.test(remote.trim())) {
    return { valid: false, reason: `remote does not point to ${REPO_OWNER}/${REPO_NAME}` };
  }

  return { valid: true };
}

// ─── install ───────────────────────────────────────────────

function cmdInstall() {
  console.log(`\nnanostack v${VERSION}\n`);

  const agents = detectAgents();

  console.log('Detecting agents...');
  if (agents.length === 0) {
    console.log('  No supported agents found.');
    console.log('  Supported: Claude Code, Cursor, OpenAI Codex, OpenCode, Gemini CLI');
    process.exit(1);
  }
  agents.forEach(a => console.log(`  ${a.name} ✓`));
  console.log();

  // Find agent with a skills directory for primary install
  const primary = agents.find(a => a.installPath);
  if (!primary) {
    console.log('No agent with a skills directory detected.');
    console.log(`Clone manually: git clone ${REPO_URL}`);
    process.exit(1);
  }

  const installPath = findInstallation()?.path ?? primary.installPath;
  if (!isValidPath(installPath)) {
    console.error(`Error: unsafe install path: ${installPath}`);
    process.exit(1);
  }

  // Clone or update
  if (existsSync(installPath)) {
    const check = verifyRepo(installPath);
    if (check.valid) {
      console.log('Already installed. Updating...');
      const result = safeExec('git', ['-C', installPath, 'pull', '--ff-only']);
      if (result === null) {
        console.error('Update failed. Run manually:');
        console.error(`  cd ${installPath} && git stash && git pull && git stash pop`);
        process.exit(1);
      }
      console.log(result.trim());
    } else {
      console.error(`Error: ${installPath} exists but failed integrity check.`);
      console.error(`Reason: ${check.reason}`);
      console.error('Inspect that directory before retrying.');
      process.exit(1);
    }
  } else {
    console.log('Installing...');
    const skillsDir = join(installPath, '..');
    if (!existsSync(skillsDir)) {
      safeExec('mkdir', ['-p', skillsDir]);
    }

    safeExec('git', ['clone', REPO_URL, installPath], { stdio: 'inherit', timeout: 120000 });

    if (!existsSync(installPath)) {
      console.error('Clone failed. Check your network connection.');
      process.exit(1);
    }

    const check = verifyRepo(installPath);
    if (!check.valid) {
      console.error(`Integrity check failed after clone: ${check.reason}`);
      console.error('Report at https://github.com/garagon/nanostack/issues');
      process.exit(1);
    }
  }

  // Run setup
  console.log('\nRunning setup...');
  const setupPath = join(installPath, 'setup');
  if (!existsSync(setupPath)) {
    console.error('Setup script not found.');
    process.exit(1);
  }

  try {
    execFileSync('bash', [setupPath, '--host', 'auto'], {
      cwd: installPath,
      stdio: 'inherit',
      timeout: 30000,
    });
  } catch {
    console.error('Setup failed.');
    process.exit(1);
  }

  // Each version of setup owns its host integrations, including Gemini.
  console.log('\nDone. Run /nano-run in your agent to get started.\n');
}

// ─── update ────────────────────────────────────────────────

function cmdUpdate() {
  console.log(`\nnanostack update v${VERSION}\n`);

  const installation = findInstallation();
  if (!installation) {
    console.log('Not installed. Run: npx create-nanostack install');
    process.exit(1);
  }

  const check = verifyRepo(installation.path);
  if (!check.valid) {
    console.error(`Integrity check failed: ${check.reason}`);
    process.exit(1);
  }

  const upgradePath = join(installation.path, 'bin', 'upgrade.sh');
  if (!existsSync(upgradePath)) {
    console.error('Upgrade script not found.');
    process.exit(1);
  }

  try {
    execFileSync('bash', [upgradePath], {
      cwd: installation.path,
      stdio: 'inherit',
      timeout: 60000,
    });
  } catch {
    console.error('Update failed.');
    process.exit(1);
  }
}

// ─── doctor ────────────────────────────────────────────────

function sameFile(a, b) {
  try {
    return statSync(a).isFile() && realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

// Only inspect the scalar name in the closed declaration, not the body.
function hasName(file, name) {
  try {
    if (!statSync(file).isFile()) return false;
    const header = readFileSync(file, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    if (!header) return false;
    const fields = header[1].split(/\r?\n/).filter(line => line.startsWith('name:'));
    return fields.length === 1 && /^name:[ \t]*(['"]?)([a-z0-9-]+)\1[ \t]*$/.exec(fields[0])?.[2] === name;
  } catch {
    return false;
  }
}

// Inspect declarations as data. Doctor never runs a checkout's setup script.
function inspectSkills(root, agents, config) {
  const hosts = config.agents ?? agents.map(a => a.host);
  if (!Array.isArray(hosts) || !hosts.length || !hosts.every(h => AGENT_DEFS.some(a => a.host === h))) {
    throw new Error('No valid configured agents. Run setup again.');
  }
  const validName = name => typeof name === 'string' && name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
  // Older checkouts used a literal Bash array; their skills/ directory
  // covered plugins only. Read that declaration without evaluating shell.
  const old = readFileSync(join(root, 'setup'), 'utf8').match(/^SKILLS=\(([a-z0-9 -]+)\)$/m);
  const catalog = old ? old[1].trim().split(/ +/) : readdirSync(join(root, 'skills')).filter(name => !name.startsWith('.')).sort();
  if (!catalog.length || !catalog.every(validName) || new Set(catalog).size !== catalog.length) {
    throw new Error('Missing or invalid skill catalog');
  }
  const legacyDirs = { nano: 'plan', 'nano-run': 'start', 'nano-help': 'help' };
  const found = [];
  const missing = [];
  for (const name of catalog) {
    const alias = config.renames?.[name] ?? name;
    if (!validName(alias)) throw new Error('Invalid skill alias');
    const source = old ? join(root, Object.hasOwn(legacyDirs, name) ? legacyDirs[name] : name)
                       : join(root, 'skills', name);
    const file = join(source, 'SKILL.md');
    const targets = [];
    if (hosts.includes('claude')) targets.push(join(HOME, '.claude', 'skills', alias));
    if (old && hosts.includes('codex')) targets.push(join(HOME, '.codex', 'skills', 'nanostack-' + name));
    if (!old && hosts.some(h => h !== 'claude')) targets.push(join(HOME, '.agents', 'skills', alias));
    // For legacy rules/extension installs only the source can be checked.
    const ready = hasName(file, name) && targets.every(dir => {
      const installed = join(dir, 'SKILL.md');
      if (alias === name || (old && dir.startsWith(join(HOME, '.codex', 'skills')))) {
        return sameFile(installed, file);
      }
      if (!hasName(installed, alias)) return false;
      const marker = join(dir, '.nanostack-source');
      if (!old && (!existsSync(marker) ||
          !sameFile(join(readFileSync(marker, 'utf8').trim(), 'SKILL.md'), file))) return false;
      return true;
    });
    (ready ? found : missing).push(alias);
  }
  return { found, missing };
}

// Manual Git installs can live outside the default directories. Only
// doctor reads this path. Never use it to select a script to execute.
function doctorInstallation() {
  const file = join(HOME, '.nanostack', 'setup.json');
  if (existsSync(file)) {
    const config = JSON.parse(readFileSync(file, 'utf8'));
    if (config && !config.local_install && typeof config.source === 'string' && isAbsolute(config.source)) {
      return { path: config.source, config };
    }
    if (!config?.local_install) throw new Error('Invalid installation source');
  }
  return findInstallation();
}

function cmdDoctor() {
  console.log(`\nnanostack doctor v${VERSION}\n`);

  let issues = 0;
  let installation;
  try {
    installation = doctorInstallation();
  } catch {
    console.error('Cannot read Nanostack setup information. Check setup.json or run setup again.');
    process.exit(1);
  }

  // Installation
  console.log('Installation:');
  if (!installation) {
    console.log('  Not installed. Run: npx create-nanostack install');
    process.exit(1);
  }

  const installPath = installation.path;
  const check = verifyRepo(installPath);
  console.log(`  Path: ${installPath}`);
  console.log(`  Integrity: ${check.valid ? '✓' : '✗ ' + check.reason}`);
  if (!check.valid) process.exit(1);

  const ver = safeExec('git', ['-C', installPath, 'describe', '--tags', '--always']);
  if (ver) console.log(`  Version: ${ver.trim()}`);

  const behind = safeExec('git', ['-C', installPath, 'rev-list', '--count', 'HEAD..@{u}']);
  if (behind && parseInt(behind.trim()) > 0) {
    console.log(`  Updates: ${behind.trim()} commits behind. Run: npx create-nanostack update`);
  } else if (behind) {
    console.log('  Updates: current with last fetched revision');
  }

  // Agents
  console.log('\nAgents:');
  const agents = detectAgents();
  if (agents.length === 0) {
    console.log('  None detected.');
    issues++;
  } else {
    agents.forEach(a => console.log(`  ${a.name} ✓`));
  }

  console.log('\nSkills (files only):');
  try {
    const { found, missing } = inspectSkills(installPath, agents, installation.config ?? {});
    console.log('  Found: ' + found.join(', '));
    if (missing.length) {
      console.log('  Missing or mismatched: ' + missing.join(', '));
      issues++;
    }
  } catch (error) {
    console.log('  Cannot verify installed skills: ' + error.message);
    issues++;
  }

  // Scripts
  console.log('\nScripts:');
  const binDir = join(installPath, 'bin');
  if (existsSync(binDir)) {
    const scripts = readdirSync(binDir).filter(f => f.endsWith('.sh'));
    const executable = scripts.filter(f => {
      try { return (statSync(join(binDir, f)).mode & 0o111) !== 0; } catch { return false; }
    });
    console.log(`  ${scripts.length} found, ${executable.length} executable`);
    if (executable.length < scripts.length) {
      console.log(`  Fix: chmod +x ${binDir}/*.sh`);
      issues++;
    }
  }

  console.log(`\n${issues === 0 ? 'All checks passed.' : `${issues} issue${issues > 1 ? 's' : ''} found.`}\n`);
  process.exit(issues > 0 ? 1 : 0);
}

// ─── dispatch ──────────────────────────────────────────────

function printHelp() {
  console.log(`
nanostack v${VERSION}

Usage: npx create-nanostack [command]

With no command, ask before installing in a terminal or show this help in scripts.

Commands:
  install   Install or refresh skills without prompting
  update    Update an existing installation
  doctor    Check the installed files

https://nanostack.sh
`);
}

function offerInstall() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return printHelp();

  const readline = require('node:readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const action = findInstallation() ? 'Update and refresh' : 'Install';
  rl.on('SIGINT', () => rl.close());
  rl.question(`${action} Nanostack skills for detected coding agents? [y/N] `, answer => {
    rl.close();
    if (/^y(?:es)?$/i.test(answer.trim())) cmdInstall();
    else console.log('No changes made.');
  });
}

const cmd = process.argv[2];

switch (cmd) {
  case undefined:  offerInstall(); break;
  case 'install':  cmdInstall(); break;
  case 'update':   cmdUpdate(); break;
  case 'doctor':   cmdDoctor(); break;
  case '-v': case '--version':
    console.log(`nanostack v${VERSION}`);
    break;
  case '-h': case '--help': printHelp(); break;
  default:
    console.error(`Unknown command: ${cmd}`);
    console.error('Run: npx create-nanostack --help');
    process.exit(1);
}

#!/usr/bin/env node
// Sets up a new Editable site the way the manual's Quickstart does by hand:
// clone the `stable` release, keep Editable as the `upstream` remote, rename
// the branch to `main`, write `.env`, install dependencies. Nothing is
// generated or rewritten, so the site upgrades with `git merge upstream/stable`
// like any other checkout.

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, styleText } from 'node:util';
import * as p from '@clack/prompts';

// Node turns styles off when output is piped or NO_COLOR is set
const color = Object.fromEntries(
	['bold', 'cyan', 'dim', 'inverse', 'underline'].map((name) => [
		name,
		(text) => styleText(name, text)
	])
);

const REPO = 'https://github.com/michael/editable.git';
const DOCS = 'https://github.com/michael/editable#readme';

const DEPLOY_TARGETS = [
	{
		value: 'fly',
		label: 'Fly.io',
		hint: 'recommended: scales to zero, a personal site costs next to nothing'
	},
	{
		value: 'vps',
		label: 'Your own server',
		hint: 'experimental: one command sets up Docker and TLS on any Ubuntu VPS'
	},
	{
		value: 'docker',
		label: 'Docker Compose',
		hint: 'any Docker host, behind your own TLS proxy'
	},
	{ value: 'later', label: 'Decide later', hint: 'run it locally for now' }
];

const HELP = `Usage: pnpm create editable [directory] [options]

Options:
  --deploy <target>     fly, vps, docker or later
  --languages <tags>    the site's language, such as "en" or "de,en"
  --fly-app <name>      the Fly.io app name (with --deploy fly)
  --skip-install        don't run pnpm install
  --ref <branch>        the Editable branch or tag to start from (default: stable)
  -h, --help            show this help

Without a terminal, every question that isn't answered by an option takes its
default, and the admin password is generated.`;

const { values: args, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		deploy: { type: 'string' },
		languages: { type: 'string' },
		'fly-app': { type: 'string' },
		'skip-install': { type: 'boolean', default: false },
		ref: { type: 'string', default: 'stable' },
		repo: { type: 'string', default: REPO },
		help: { type: 'boolean', short: 'h', default: false }
	}
});

if (args.help) {
	console.log(HELP);
	process.exit(0);
}

const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);

/** Asks unless the answer was given as an option or there is no terminal to ask in. */
async function ask(given, fallback, prompt) {
	if (given !== undefined) {
		const error = prompt.validate?.(given);
		if (error) fail(error);
		return given;
	}
	if (!interactive) return fallback;
	const answer = await prompt.run();
	if (p.isCancel(answer)) {
		p.cancel('Cancelled. Nothing was created.');
		process.exit(1);
	}
	return answer;
}

function fail(message) {
	p.cancel(message);
	process.exit(1);
}

function has(command) {
	return (
		spawnSync(command, ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' })
			.status === 0
	);
}

/** Runs a command without blocking, so the spinner keeps turning. */
function run(command, commandArgs, cwd) {
	return new Promise((resolve) => {
		const child = spawn(command, commandArgs, {
			cwd,
			shell: process.platform === 'win32',
			env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
		});
		let output = '';
		child.stdout.on('data', (chunk) => (output += chunk));
		child.stderr.on('data', (chunk) => (output += chunk));
		child.on('error', (error) => resolve({ ok: false, output: error.message }));
		child.on('close', (code) => resolve({ ok: code === 0, output }));
	});
}

function validateDirectory(value) {
	if (!value) return 'Enter a folder name';
	const target = path.resolve(value);
	if (fs.existsSync(target) && fs.readdirSync(target).length > 0) {
		return `${value} already exists and is not empty`;
	}
}

function validateLanguages(value) {
	const tags = (value ?? '').split(',').map((tag) => tag.trim());
	try {
		if (tags.some((tag) => !tag)) throw new Error();
		Intl.getCanonicalLocales(tags);
	} catch {
		return 'Enter language tags such as "en", "de-AT" or "en,de"';
	}
}

function validatePassword(value) {
	// .env values are single-quoted below, and shell scripts read the file too
	if (value?.includes("'")) return 'The password cannot contain a single quote';
}

function validateFlyApp(value) {
	if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value ?? '')) {
		return 'Use 3–63 lowercase letters, digits and dashes';
	}
}

/** A Fly.io app name suggested from the folder name. */
function slug(value) {
	const name = path
		.basename(path.resolve(value))
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 58);
	if (!name) return 'my-site';
	return name.length < 3 ? `${name}-site` : name;
}

/** Replaces the first `KEY=…` line, commented out or not. */
function setEnv(contents, key, value) {
	const line = new RegExp(`^#?\\s*${key}=.*$`, 'm');
	const entry = `${key}='${value}'`;
	return line.test(contents) ? contents.replace(line, entry) : `${contents.trimEnd()}\n${entry}\n`;
}

p.intro(color.inverse(' create-editable '));

if (!has('git')) fail('Git is required: https://git-scm.com/downloads');
const hasPnpm = has('pnpm');

const directory = await ask(positionals[0], 'my-site', {
	validate: validateDirectory,
	run: () =>
		p.text({
			message: 'Where should the site go?',
			placeholder: 'my-site',
			defaultValue: 'my-site',
			validate: (value) => validateDirectory(value || 'my-site')
		})
});
// a non-interactive default still has to be an empty folder
if (validateDirectory(directory)) fail(validateDirectory(directory));

const languages = await ask(args.languages, 'en', {
	validate: validateLanguages,
	run: () =>
		p.text({
			message: "What is the site's language?",
			placeholder: 'en',
			defaultValue: 'en',
			validate: (value) => validateLanguages(value || 'en')
		})
});

let password = await ask(undefined, '', {
	run: () =>
		p.password({
			message: 'Pick an admin password for local editing (leave empty to generate one)',
			validate: validatePassword
		})
});
const generatedPassword = !password;
if (generatedPassword) password = randomBytes(12).toString('base64url');

const deploy = await ask(args.deploy, 'later', {
	validate: (value) =>
		DEPLOY_TARGETS.some((target) => target.value === value)
			? undefined
			: `--deploy must be one of: ${DEPLOY_TARGETS.map((target) => target.value).join(', ')}`,
	run: () =>
		p.select({
			message: 'Where will the site run?',
			initialValue: 'fly',
			options: DEPLOY_TARGETS
		})
});

const flyApp =
	deploy === 'fly'
		? await ask(args['fly-app'], slug(directory), {
				validate: validateFlyApp,
				run: () =>
					p.text({
						message: 'Fly.io app name (must be unique across Fly.io)',
						placeholder: slug(directory),
						defaultValue: slug(directory),
						validate: (value) => validateFlyApp(value || slug(directory))
					})
			})
		: undefined;

const cwd = path.resolve(directory);
const spin = p.spinner();

spin.start(`Downloading Editable (${args.ref})`);
const clone = await run('git', [
	'clone',
	'--quiet',
	'--branch',
	args.ref,
	'--origin',
	'upstream',
	args.repo,
	cwd
]);
if (!clone.ok) {
	spin.error('Download failed');
	fail(clone.output.trim());
}
// your site's own history starts on `main`; Editable stays reachable as `upstream`
await run('git', ['branch', '-m', 'main'], cwd);
spin.stop('Downloaded Editable');

const example = path.join(cwd, '.env.example');
let env = fs.readFileSync(example, 'utf-8');
env = setEnv(env, 'ADMIN_PASSWORD', password);
env = setEnv(env, 'LANGUAGES', languages);
fs.writeFileSync(path.join(cwd, '.env'), env);

if (flyApp) {
	const flyToml = path.join(cwd, 'fly.toml');
	let toml = fs.readFileSync(flyToml, 'utf-8');
	toml = toml.replace(/^#\s*app\s*=.*$/m, `app = "${flyApp}"`);
	toml = toml.replace(/^(\s*LANGUAGES\s*=\s*).*$/m, `$1"${languages}"`);
	fs.writeFileSync(flyToml, toml);
}

let installed = false;
if (args['skip-install']) {
	p.log.info('Skipped installing dependencies');
} else if (!hasPnpm) {
	p.log.warn(
		`pnpm is not installed, so dependencies were not installed: ${color.cyan('https://pnpm.io/installation')}`
	);
} else {
	spin.start('Installing dependencies with pnpm (this takes a minute)');
	const install = await run('pnpm', ['install'], cwd);
	if (install.ok) {
		installed = true;
		spin.stop('Installed dependencies');
	} else {
		spin.error('pnpm install failed — run it yourself to see what went wrong');
		p.log.message(color.dim(install.output.trim().split('\n').slice(-8).join('\n')));
	}
}

const cmd = (text) => color.cyan(text);
const steps = [cmd(`cd ${/^[\w./-]+$/.test(directory) ? directory : `"${directory}"`}`)];
if (!installed) steps.push(cmd('pnpm install'));
steps.push(
	`${cmd('pnpm dev')}, open ${color.underline('http://localhost:5173')} and press ${color.bold('⌘/Ctrl + E')} to edit`
);
p.note(
	`${steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}\n\n` +
		(generatedPassword
			? `Your admin password is ${color.bold(password)} (saved in .env)`
			: 'Log in with the admin password you picked (saved in .env)'),
	'Start editing'
);

const deploySteps = {
	fly: [
		cmd('fly auth login'),
		cmd(`fly apps create ${flyApp}`),
		`${cmd(`git commit -am "Deploy target: ${flyApp}"`)} ${color.dim('(fly.toml now names your app)')}`,
		`${cmd(`fly secrets set ORIGIN="https://${flyApp}.fly.dev" BODY_SIZE_LIMIT='100M' ADMIN_PASSWORD='<strong-password>'`)}`,
		`${cmd('fly deploy')}, then ${cmd('fly open')}`
	],
	vps: [
		`Make sure Docker runs on this machine: ${cmd('docker info')}`,
		"Create an Ubuntu server with your ssh key and point your domain's A record at it",
		cmd('pnpm vps:deploy root@<server-ip> <your-domain>'),
		`Add ${cmd('DEPLOY_HOST="root@<server-ip>"')} to .env so later commands need no address`
	],
	docker: [
		'On the server, clone your site and copy .env.example to .env',
		`Set ADMIN_PASSWORD, ORIGIN="https://<your-domain>" and LANGUAGES in that .env`,
		cmd('docker compose up -d --build'),
		'Put a TLS reverse proxy in front of 127.0.0.1:3000'
	]
}[deploy];

if (deploySteps) {
	const label = DEPLOY_TARGETS.find((target) => target.value === deploy).label;
	p.note(
		deploySteps.map((step, index) => `${index + 1}. ${step}`).join('\n'),
		`Deploy to ${label}`
	);
}

p.note(
	[
		`Save your code: create an empty private repo, then`,
		`  ${cmd('git remote add origin <url> && git push -u origin main')}`,
		`Upgrade Editable later: ${cmd('git fetch upstream && git merge upstream/stable')}`
	].join('\n'),
	'Your site is your repo'
);

p.outro(`The manual covers everything else: ${color.underline(DOCS)}`);
